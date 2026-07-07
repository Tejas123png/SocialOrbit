/**
 * Zernio Client — Centralized wrapper for all Zernio (getlate.dev) API calls.
 *
 * All external communication with Zernio goes through this file so that:
 * 1. API key management is in one place
 * 2. Error normalization is consistent
 * 3. Logging is uniform
 *
 * Base URL: https://zernio.com/api/v1
 * Auth: Bearer token via ZERNIO_API_KEY env var
 */

const ZERNIO_BASE_URL = 'https://zernio.com/api/v1';

function getApiKey() {
  const key = process.env.ZERNIO_API_KEY;
  if (!key || key === 'your_zernio_api_key_here') {
    throw new Error('[ZERNIO] ZERNIO_API_KEY is not configured in .env');
  }
  return key;
}

/**
 * Generic fetch wrapper for Zernio API.
 *
 * @param {string} endpoint - e.g. '/posts' or '/connect/twitter'
 * @param {object} options
 * @param {string} [options.method='GET']
 * @param {object} [options.body]
 * @param {object} [options.query] - URL query parameters
 * @returns {Promise<{ ok: boolean, status: number, data: object }>}
 */
async function zernioFetch(endpoint, { method = 'GET', body, query } = {}) {
  const apiKey = getApiKey();

  let url = `${ZERNIO_BASE_URL}${endpoint}`;

  // Append query parameters
  if (query && Object.keys(query).length > 0) {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null) {
        params.append(k, v);
      }
    }
    url += `?${params.toString()}`;
  }

  const headers = {
    'Authorization': `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };

  const fetchOptions = { method, headers };
  if (body && (method === 'POST' || method === 'PUT' || method === 'PATCH')) {
    fetchOptions.body = JSON.stringify(body);
  }

  console.log(`[ZERNIO] ${method} ${url}`);

  const response = await fetch(url, fetchOptions);
  let data;
  try {
    data = await response.json();
  } catch {
    data = {};
  }

  console.log(`[ZERNIO] Response ${response.status}:`, JSON.stringify(data).substring(0, 300));

  return { ok: response.ok, status: response.status, data };
}

// ─── Profiles ────────────────────────────────────────────────────────────────

/**
 * List all profiles under this API key.
 */
async function listProfiles() {
  return zernioFetch('/profiles');
}

/**
 * Create a profile.
 * @param {string} name
 * @param {string} [description]
 */
async function createProfile(name, description) {
  return zernioFetch('/profiles', {
    method: 'POST',
    body: { name, description },
  });
}

// ─── Connect (OAuth) ─────────────────────────────────────────────────────────

/**
 * Get the OAuth authorization URL for a platform.
 *
 * @param {string} platform - e.g. 'twitter', 'instagram', 'linkedin'
 * @param {string} profileId - Zernio profile ID  (e.g. 'prof_abc123')
 * @param {string} redirectUrl - URL to redirect to after OAuth
 * @returns {Promise<{ ok, status, data: { authUrl: string } }>}
 */
async function getConnectUrl(platform, profileId, redirectUrl) {
  return zernioFetch(`/connect/${platform}`, {
    query: { profileId, redirect_url: redirectUrl },
  });
}

// ─── Accounts ────────────────────────────────────────────────────────────────

/**
 * List all connected social accounts under this API key.
 */
async function listAccounts() {
  return zernioFetch('/accounts');
}

// ─── Posts ────────────────────────────────────────────────────────────────────

/**
 * Create (and optionally publish) a post via Zernio.
 *
 * @param {object} params
 * @param {string} params.content - Post text
 * @param {Array<{platform: string, accountId: string}>} params.platforms
 * @param {boolean} [params.publishNow=false]
 * @param {string} [params.scheduledFor] - ISO 8601 datetime
 * @param {string} [params.timezone]
 * @param {string[]} [params.mediaUrls]
 * @returns {Promise<{ ok, status, data }>}
 */
async function createPost({ content, platforms, publishNow, scheduledFor, timezone, mediaItems }) {
  const body = { content, platforms };
  if (publishNow) body.publishNow = true;
  if (scheduledFor) body.scheduledFor = scheduledFor;
  if (timezone) body.timezone = timezone;
  if (mediaItems && mediaItems.length > 0) body.mediaItems = mediaItems;

  return zernioFetch('/posts', { method: 'POST', body });
}

/**
 * Unpublish a published post from specific platforms.
 *
 * @param {string} zernioPostId
 * @param {string[]} platforms
 * @returns {Promise<{ ok, status, data }>}
 */
async function unpublishPost(zernioPostId, platforms) {
  return zernioFetch(`/posts/${zernioPostId}/unpublish`, {
    method: 'POST',
    body: { platforms }
  });
}

module.exports = {
  zernioFetch,
  listProfiles,
  createProfile,
  getConnectUrl,
  listAccounts,
  createPost,
  unpublishPost,
};
