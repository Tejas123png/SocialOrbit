/**
 * Post Service — Centralized post operations.
 *
 * All DB queries go through here so that:
 * 1. Business logic stays in one place
 * 2. External API integrations (getlate.dev, direct platform APIs)
 *    have a single hook-in point via publishPost()
 * 3. Logging is consistent
 */

/**
 * Create one DB row per platform.
 *
 * Stores the Supabase Storage path (e.g. "userId/uuid-file.png") in
 * media_path rather than a full public URL.  Public URLs are generated
 * on-demand (at render/publish time) so the system stays provider-agnostic.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} supabase - Auth-aware client
 * @param {string} userId
 * @param {object} params
 * @param {string} params.content
 * @param {string[]} params.platforms
 * @param {string|null} params.scheduledAt
 * @param {string|null} params.mediaPath - Supabase Storage path (not a public URL)
 * @returns {Promise<{ data: object[]|null, error: object|null }>}
 */
async function createPosts(supabase, userId, { content, platforms, scheduledAt, mediaPath }) {
  const status = scheduledAt ? "scheduled" : "draft";

  const rows = platforms
    .filter((p) => p)
    .map((platform) => ({
      user_id: userId,
      content,
      platform: platform.toLowerCase().trim(),
      scheduled_at: scheduledAt ? new Date(scheduledAt).toISOString() : null,
      status,
      engagement: 0,
      media_path: mediaPath || null,
    }));

  const { data, error } = await supabase.from("posts").insert(rows).select();
  return { data, error };
}

/**
 * Fetch all posts for a user, newest first.
 * Defense-in-depth: always filter by user_id even with RLS enabled.
 */
async function getUserPosts(supabase, userId, options = {}) {
  const { orderBy = "created_at", ascending = false } = options;

  const { data, error } = await supabase
    .from("posts")
    .select("*")
    .eq("user_id", userId)
    .order(orderBy, { ascending });

  return { data, error };
}

/**
 * Update a post. Only succeeds if the post belongs to the user (RLS + explicit filter).
 */
async function updatePost(supabase, userId, postId, updates) {
  // Whitelist allowed fields to prevent injection of arbitrary columns.
  // media_path stores the Supabase Storage path; media_url retained for
  // backward-compatibility with any existing callers during the transition.
  const allowed = ["content", "platform", "status", "scheduled_at", "media_path", "media_url"];
  const safeUpdates = {};
  for (const key of allowed) {
    if (updates[key] !== undefined) {
      safeUpdates[key] = updates[key];
    }
  }

  const { data, error } = await supabase
    .from("posts")
    .update(safeUpdates)
    .eq("id", postId)
    .eq("user_id", userId)
    .select();

  return { data, error };
}

const { createPost: zernioCreatePost, unpublishPost } = require('./zernioClient');
const { validatePlatformConnection } = require('./accountHealthService');

/**
 * Delete a post. Only succeeds if the post belongs to the user (RLS + explicit filter).
 */
async function deletePost(supabase, userId, postId) {
  // 1. Fetch the post to inspect status/platform
  const { data: posts, error: fetchError } = await supabase
    .from("posts")
    .select("*")
    .eq("id", postId)
    .eq("user_id", userId);

  if (fetchError || !posts || posts.length === 0) {
    return { error: fetchError || new Error("Post not found") };
  }

  const post = posts[0];
  let warning = null;

  // 2. If published, attempt to unpublish from Zernio
  if (post.status === "published") {
    const lookupPlatform = post.platform === 'x' ? 'twitter' : post.platform;

    if (lookupPlatform === "instagram") {
      warning = "Instagram does not support unpublishing posts via API. The post was removed from SocialOrbit, but will remain on Instagram.";
    } else {
      // Find successful publish log to get the Zernio post ID
      const { data: logs } = await supabase
        .from("publish_logs")
        .select("api_response")
        .eq("post_id", postId)
        .eq("status", "success")
        .order("created_at", { ascending: false });

      let zernioPostId = null;
      if (logs && logs.length > 0) {
        const responseObj = logs[0].api_response;
        // Zernio returns { post: { _id: "..." } } — check both shapes for safety
        zernioPostId = responseObj?.post?._id || responseObj?._id || responseObj?.id;
        console.log(`[DELETE] Extracted Zernio post ID: ${zernioPostId} from api_response:`, JSON.stringify(responseObj).substring(0, 200));
      }

      if (zernioPostId) {
        try {
          console.log(`[DELETE] Requesting unpublish for Zernio post ${zernioPostId} on platform ${lookupPlatform}...`);
          const result = await unpublishPost(zernioPostId, [lookupPlatform]);
          if (!result.ok) {
            const errMsg = result.data?.error || result.data?.message || `Zernio returned status ${result.status}`;
            warning = `Could not remove post from ${post.platform.toUpperCase()}: ${errMsg}. The post was removed from SocialOrbit.`;
            console.error(`[DELETE] Zernio unpublish failed:`, errMsg);
          }
        } catch (unpublishErr) {
          warning = `Error calling social media API: ${unpublishErr.message}. The post was removed from SocialOrbit.`;
          console.error(`[DELETE] Exception during Zernio unpublish:`, unpublishErr);
        }
      } else {
        warning = `Could not find external post ID. The post was removed from SocialOrbit, but may remain on ${post.platform.toUpperCase()}.`;
      }
    }
  }

  const { data, error } = await supabase
    .from("posts")
    .delete()
    .eq("id", postId)
    .eq("user_id", userId)
    .select();

  return { data, error, warning };
}
/**
 * Publish a post to an external platform via Zernio API.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} supabase
 * @param {object} post - The post row from the DB
 * @param {object} [userTokens] - Legacy param — now ignored (kept for backward compat)
 * @returns {Promise<{ published: boolean, error?: string }>}
 */
async function publishPost(supabase, post, userTokens = {}) {
  const lookupPlatform = post.platform === 'x' ? 'twitter' : post.platform;
  let logId = null;

  try {
    // 1. Create pending publish log
    const { data: logData, error: logError } = await supabase
      .from('publish_logs')
      .insert({
        post_id: post.id,
        user_id: post.user_id,
        platform: lookupPlatform,
        status: 'pending'
      })
      .select('id')
      .single();
      
    if (logError) {
      console.error('[PUBLISH] Failed to create publish_log:', logError.message);
    } else {
      logId = logData.id;
    }

    // 2. Validate connection before calling external API
    const health = await validatePlatformConnection(supabase, post.user_id, lookupPlatform);
    if (!health.valid) {
      const status = health.status === 'disconnected' ? 'disconnected' : 'failed';
      if (logId) {
        await supabase.from('publish_logs').update({ status, error_message: health.error }).eq('id', logId);
      }
      return { published: false, status, error: health.error };
    }

    // 3. Look up Zernio account ID
    const { data: connectedRows, error: dbError } = await supabase
      .from('connected_accounts')
      .select('zernio_account_id')
      .eq('user_id', post.user_id)
      .eq('platform', lookupPlatform);

    if (dbError || !connectedRows || connectedRows.length === 0) {
      if (logId) {
        await supabase.from('publish_logs').update({ status: 'failed', error_message: 'No connected account found in DB' }).eq('id', logId);
      }
      return { published: false, status: 'failed', error: 'No connected account found.' };
    }

    const platforms = connectedRows.map(row => ({
      platform: lookupPlatform,
      accountId: row.zernio_account_id,
    }));

    // 4. Call Zernio API
    console.log(`[PUBLISH] Publishing post ${post.id} to ${lookupPlatform} via Zernio...`);
    const zernioParams = {
      content: post.content,
      platforms,
      publishNow: true,
    };

    // Resolve media: prefer the storage path (generate a public URL on demand),
    // fall back to the legacy full URL stored in media_url for existing rows.
    const resolvedMediaUrl = (() => {
      if (post.media_path) {
        const { data } = supabase.storage
          .from("media")
          .getPublicUrl(post.media_path);
        return data?.publicUrl || null;
      }
      return post.media_url || null;
    })();

    if (resolvedMediaUrl) {
      zernioParams.mediaItems = [{ url: resolvedMediaUrl }];
    }
    
    const result = await zernioCreatePost(zernioParams);

    if (!result.ok) {
      const errMsg = result.data?.error || result.data?.message || `Zernio API returned ${result.status}`;
      console.error(`[PUBLISH] Zernio API error for post ${post.id}:`, errMsg);
      
      if (logId) {
        await supabase.from('publish_logs').update({ 
          status: 'failed', 
          error_message: errMsg,
          api_response: result.data || {}
        }).eq('id', logId);
      }
      return { published: false, status: 'failed', error: errMsg };
    }

    // 5. Mark success in logs
    if (logId) {
      await supabase.from('publish_logs').update({ 
        status: 'success', 
        published_at: new Date().toISOString(),
        api_response: result.data || {}
      }).eq('id', logId);
    }
    
    // We let the caller update the post status to 'published' to avoid double-writes.
    console.log(`[PUBLISH] Successfully published post ${post.id} to ${lookupPlatform} via Zernio`);
    return { published: true, status: 'success' };

  } catch (error) {
    console.error('[PUBLISH] Unexpected error publishing post:', error.message);
    if (logId) {
      await supabase.from('publish_logs').update({ 
        status: 'failed', 
        error_message: error.message 
      }).eq('id', logId);
    }
    return { published: false, status: 'failed', error: 'An unexpected error occurred while publishing: ' + error.message };
  }
}

module.exports = {
  createPosts,
  getUserPosts,
  updatePost,
  deletePost,
  publishPost,
};

