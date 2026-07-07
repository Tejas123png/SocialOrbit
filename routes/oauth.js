const express = require('express');
const router = express.Router();
const { getConnectUrl, listAccounts } = require('../services/zernioClient');

/**
 * GET /api/auth/connect/:platform
 *
 * Initiates the Zernio-managed OAuth flow for any supported platform.
 * 1. Calls Zernio's /connect/{platform} endpoint to get an authUrl
 * 2. Stores the user_id in the session so the callback can map it
 * 3. Redirects the user to the platform's authorization screen
 */
router.get('/connect/:platform', async (req, res) => {
  const { platform } = req.params;
  const userId = req.user?.id;

  console.log(`[ZERNIO CONNECT] Initiating ${platform} connection for user: ${userId}`);

  if (!process.env.ZERNIO_API_KEY || process.env.ZERNIO_API_KEY === 'your_zernio_api_key_here') {
    console.error('[ZERNIO CONNECT] ZERNIO_API_KEY is missing in .env');
    return res.status(500).send('Server configuration error: Missing Zernio API key.');
  }

  const supportedPlatforms = [
    'twitter', 'instagram', 'facebook', 'linkedin',
    'tiktok', 'youtube', 'pinterest', 'reddit',
    'bluesky', 'threads', 'telegram', 'snapchat'
  ];

  if (!supportedPlatforms.includes(platform)) {
    return res.redirect('/connect-accounts?error=unsupported_platform');
  }

  try {
    const baseUrl = process.env.BASE_URL || `${req.protocol}://${req.get('host')}`;
    const redirectUrl = `${baseUrl}/api/auth/zernio/callback`;

    // Fetch profiles first — use the first one (or create one)
    const { zernioFetch } = require('../services/zernioClient');
    let profileId;

    const profilesResult = await zernioFetch('/profiles');
    if (profilesResult.ok && profilesResult.data?.profiles?.length > 0) {
      profileId = profilesResult.data.profiles[0]._id;
    } else {
      // Auto-create a default profile for this user
      const createResult = await zernioFetch('/profiles', {
        method: 'POST',
        body: { name: `SocialOrbit User ${userId.substring(0, 8)}` },
      });
      if (createResult.ok && createResult.data?.profile?._id) {
        profileId = createResult.data.profile._id;
      } else {
        console.error('[ZERNIO CONNECT] Failed to create profile:', createResult.data);
        return res.redirect('/connect-accounts?error=profile_creation_failed');
      }
    }

    // Store user mapping in session before redirect
    req.session.zernioConnect = { userId, platform };

    // Get the OAuth URL from Zernio
    const result = await getConnectUrl(platform, profileId, redirectUrl);

    if (!result.ok || !result.data?.authUrl) {
      console.error('[ZERNIO CONNECT] Failed to get auth URL:', result.data);
      return res.redirect('/connect-accounts?error=connect_failed');
    }

    // Redirect user to the platform authorization screen
    res.redirect(result.data.authUrl);

  } catch (err) {
    console.error('[ZERNIO CONNECT] Unexpected error:', err.message);
    res.redirect('/connect-accounts?error=server_error');
  }
});

/**
 * GET /api/auth/zernio/callback
 *
 * Zernio redirects here after the user authorizes on the platform.
 * We need to:
 * 1. Look up which internal user started the flow (from session)
 * 2. Fetch the newly connected account from Zernio's /accounts endpoint
 * 3. Store the mapping in our connected_accounts table
 */
router.get('/zernio/callback', async (req, res) => {
  const sessionData = req.session.zernioConnect;

  if (!sessionData) {
    console.error('[ZERNIO CALLBACK] No session data found — session expired or invalid.');
    return res.redirect('/connect-accounts?error=session_expired');
  }

  const { userId, platform } = sessionData;

  try {
    // Fetch connected accounts from Zernio to find the newly linked one
    const result = await listAccounts();

    if (!result.ok) {
      console.error('[ZERNIO CALLBACK] Failed to list accounts:', result.data);
      return res.redirect('/connect-accounts?error=account_fetch_failed');
    }

    const accounts = result.data?.accounts || [];
    // Find accounts matching the platform we just connected
    const matchingAccounts = accounts.filter(a => a.platform === platform);

    if (matchingAccounts.length === 0) {
      console.error(`[ZERNIO CALLBACK] No ${platform} account found after OAuth`);
      return res.redirect('/connect-accounts?error=no_account_found');
    }

    // Use the most recently connected account
    const connectedAccount = matchingAccounts[matchingAccounts.length - 1];
    const zernioAccountId = connectedAccount._id;

    console.log(`[ZERNIO CALLBACK] Mapping Zernio account ${zernioAccountId} to user ${userId} for ${platform}`);

    // Upsert into our connected_accounts table (prevent duplicates)
    const { error: upsertError } = await req.supabase
      .from('connected_accounts')
      .upsert({
        user_id: userId,
        platform,
        zernio_account_id: zernioAccountId,
      }, { onConflict: 'user_id,platform' });

    if (upsertError) {
      console.error('[ZERNIO CALLBACK] DB upsert error:', upsertError.message);
      return res.redirect('/connect-accounts?error=db_error');
    }

    // Also upsert into legacy user_oauth_tokens so /auth/me keeps returning correct platforms
    const { upsertToken } = require('../services/oauthTokens');
    await upsertToken(req.supabase, userId, platform, {
      access_token: `zernio:${zernioAccountId}`,
      refresh_token: null,
      expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(), // 1 year placeholder
    });

    // Clear session data
    delete req.session.zernioConnect;

    console.log(`[ZERNIO CALLBACK] Successfully connected ${platform} for user ${userId}`);
    res.redirect(`/connect-accounts?status=success&platform=${platform}`);

  } catch (err) {
    console.error('[ZERNIO CALLBACK] Unexpected error:', err.message);
    res.redirect('/connect-accounts?error=server_error');
  }
});

/**
 * GET /api/auth/accounts
 *
 * Returns connected accounts for the authenticated user.
 */
router.get('/accounts', async (req, res) => {
  try {
    const { data, error } = await req.supabase
      .from('connected_accounts')
      .select('*')
      .eq('user_id', req.user.id);

    if (error) {
      return res.status(500).json({ success: false, error: 'Failed to fetch connected accounts.' });
    }

    res.json({ success: true, data: { accounts: data || [] } });
  } catch (err) {
    console.error('[ACCOUNTS] Error:', err.message);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

/**
 * DELETE /api/auth/disconnect/:platform
 *
 * Disconnects a platform for the authenticated user.
 */
router.delete('/disconnect/:platform', async (req, res) => {
  const { platform } = req.params;
  const userId = req.user.id;

  try {
    // Remove from connected_accounts
    const { error } = await req.supabase
      .from('connected_accounts')
      .delete()
      .eq('user_id', userId)
      .eq('platform', platform);

    if (error) throw error;

    console.log(`[DISCONNECT] Disconnected ${platform} for user ${userId}`);
    res.json({ success: true });
  } catch (err) {
    console.error('[DISCONNECT] Error:', err.message);
    res.status(500).json({ success: false, error: 'Failed to disconnect account.' });
  }
});

/**
 * GET /api/auth/connection-status
 * Returns cached connection status for the authenticated user.
 */
router.get('/connection-status', async (req, res) => {
  try {
    const { getCachedConnectionStatus } = require('../services/accountHealthService');
    const statuses = await getCachedConnectionStatus(req.supabase, req.user.id);
    res.json({ success: true, data: { platforms: statuses } });
  } catch (err) {
    console.error('[CONNECTION-STATUS] Error:', err.message);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

/**
 * POST /api/auth/health-check
 * Force revalidates all connections for the user against external APIs.
 */
router.post('/health-check', async (req, res) => {
  try {
    const { batchValidateUserConnections } = require('../services/accountHealthService');
    const statuses = await batchValidateUserConnections(req.supabase, req.user.id);
    res.json({ success: true, data: { platforms: statuses } });
  } catch (err) {
    console.error('[HEALTH-CHECK] Error:', err.message);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

/**
 * POST /api/auth/health-check/:platform
 * Force revalidates a single connection for the user against external APIs.
 */
router.post('/health-check/:platform', async (req, res) => {
  try {
    const { platform } = req.params;
    const { validatePlatformConnection } = require('../services/accountHealthService');
    const status = await validatePlatformConnection(req.supabase, req.user.id, platform);
    res.json({ success: true, data: { status } });
  } catch (err) {
    console.error(`[HEALTH-CHECK] Error for ${req.params.platform}:`, err.message);
    res.status(500).json({ success: false, error: 'Internal server error.' });
  }
});

module.exports = router;
