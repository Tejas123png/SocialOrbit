/**
 * Account Health Service — Single source of truth for platform connection status.
 *
 * Validates whether a user's connected social account is still active by:
 *   1. Checking the connected_accounts row exists with status != 'disconnected'
 *   2. Cross-checking with Zernio's /accounts list to confirm the account is still live
 *   3. Updating connected_accounts with the validation result + timestamp
 */

const { listAccounts } = require('./zernioClient');

// ─── Core Validator ──────────────────────────────────────────────────────────

/**
 * Validate a single platform connection for a user.
 * Updates connected_accounts.status in place.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} supabase
 * @param {string} userId
 * @param {string} platform  e.g. 'twitter', 'instagram', 'linkedin', 'facebook'
 * @returns {Promise<{ valid: boolean, status: string, error?: string }>}
 */
async function validatePlatformConnection(supabase, userId, platform) {
const tag = `[HEALTH:${platform.toUpperCase()}]`;

try {
  // 1. Look up DB row
  const { data: rows, error: dbError } = await supabase
    .from('connected_accounts')
    .select('zernio_account_id, status')
    .eq('user_id', userId)
    .eq('platform', platform);

  if (dbError) {
    console.error(`${tag} DB lookup error:`, dbError.message);
    return { valid: false, status: 'unknown', error: 'Database error during validation' };
  }

  if (!rows || rows.length === 0) {
    console.log(`${tag} No connected account found for user ${userId}`);
    return { valid: false, status: 'disconnected', error: `No ${platform} account connected. Please connect via Settings.` };
  }

  const row = rows[0];
  const zernioAccountId = row.zernio_account_id;

  // 2. Cross-check with Zernio live account list
  let zernioValid = false;
  let zernioError = null;

  try {
    const result = await listAccounts();
    if (result.ok) {
      const accounts = result.data?.accounts || [];
      zernioValid = accounts.some(a => a._id === zernioAccountId);
      if (!zernioValid) {
        zernioError = `Account ${zernioAccountId} no longer exists in Zernio. It may have been revoked.`;
        console.warn(`${tag} Zernio account ${zernioAccountId} not found in live list.`);
      }
    } else {
      // Zernio API itself failed — don't mark as disconnected, treat as unknown
      console.warn(`${tag} Zernio /accounts returned ${result.status}. Treating as unknown.`);
      await _updateAccountStatus(supabase, userId, platform, 'unknown', 'Zernio API unavailable during validation');
      return { valid: false, status: 'unknown', error: 'Could not reach Zernio to verify connection.' };
    }
  } catch (zernioErr) {
    console.error(`${tag} Zernio check threw:`, zernioErr.message);
    await _updateAccountStatus(supabase, userId, platform, 'unknown', zernioErr.message);
    return { valid: false, status: 'unknown', error: 'Zernio validation threw an error.' };
  }

  // 3. Update DB with result
  if (zernioValid) {
    await _updateAccountStatus(supabase, userId, platform, 'active', null);
    console.log(`${tag} Connection valid for user ${userId}`);
    return { valid: true, status: 'active' };
  } else {
    await _updateAccountStatus(supabase, userId, platform, 'disconnected', zernioError);
    return { valid: false, status: 'disconnected', error: zernioError };
  }

} catch (err) {
  console.error(`${tag} Unexpected error during validation:`, err.message);
  return { valid: false, status: 'unknown', error: err.message };
}
}

/**
 * Validate all connected platforms for a user in parallel.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} supabase
 * @param {string} userId
 * @returns {Promise<Record<string, { valid: boolean, status: string, error?: string }>>}
 */
async function batchValidateUserConnections(supabase, userId) {
  // Fetch all connected platforms from DB
  const { data: rows, error } = await supabase
    .from('connected_accounts')
    .select('platform')
    .eq('user_id', userId);

  if (error || !rows || rows.length === 0) {
    return {};
  }

  const platforms = rows.map(r => r.platform);

  // Validate all in parallel
  const results = await Promise.all(
    platforms.map(async (platform) => {
      const result = await validatePlatformConnection(supabase, userId, platform);
      return [platform, result];
    })
  );

  return Object.fromEntries(results);
}

/**
 * Get the cached connection status from DB without re-validating against Zernio.
 * Fast lookup for API responses.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} supabase
 * @param {string} userId
 * @returns {Promise<Record<string, string>>}  e.g. { twitter: 'active', instagram: 'disconnected' }
 */
async function getCachedConnectionStatus(supabase, userId) {
  const { data: rows, error } = await supabase
    .from('connected_accounts')
    .select('platform, status, last_validated_at, last_error')
    .eq('user_id', userId);

  if (error || !rows) return {};

  return Object.fromEntries(
    rows.map(r => [r.platform, {
      status: r.status,
      lastValidated: r.last_validated_at,
      lastError: r.last_error,
    }])
  );
}

/**
 * Mark a platform account as disconnected in DB (used externally after publish failure).
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} supabase
 * @param {string} userId
 * @param {string} platform
 * @param {string} errorMsg
 */
async function markAccountDisconnected(supabase, userId, platform, errorMsg) {
  await _updateAccountStatus(supabase, userId, platform, 'disconnected', errorMsg);
  console.warn(`[HEALTH] Marked ${platform} as disconnected for user ${userId}: ${errorMsg}`);
}

// ─── Internal helpers ────────────────────────────────────────────────────────

async function _updateAccountStatus(supabase, userId, platform, status, lastError) {
  const { error } = await supabase
    .from('connected_accounts')
    .update({
      status,
      last_validated_at: new Date().toISOString(),
      last_error: lastError || null,
    })
    .eq('user_id', userId)
    .eq('platform', platform);

  if (error) {
    console.error(`[HEALTH] Failed to update status for ${platform}:`, error.message);
  }
}

module.exports = {
  validatePlatformConnection,
  batchValidateUserConnections,
  getCachedConnectionStatus,
  markAccountDisconnected,
};
