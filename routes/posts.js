const express = require("express");
const router = express.Router();
const {
  createPosts,
  getUserPosts,
  updatePost,
  deletePost,
} = require("../services/postService");
const { deductPostCredit, deductScheduleCredit } = require("../services/usageLimitService");

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Validate that a client-supplied mediaPath is owned by the requesting user.
 *
 * Storage paths take the form: {userId}/{uuid}-{filename}
 * We extract the first path segment and compare it to req.user.id.
 * This prevents a user from referencing another user's media.
 *
 * @param {string} mediaPath  - e.g. "abc123/uuid-photo.jpg"
 * @param {string} userId     - authenticated user ID
 * @returns {{ valid: boolean, reason?: string }}
 */
function validateMediaPath(mediaPath, userId) {
  if (!mediaPath) return { valid: true }; // no media is always fine

  if (typeof mediaPath !== "string") {
    return { valid: false, reason: "mediaPath must be a string." };
  }

  const segments = mediaPath.split("/");
  if (segments.length < 2 || !segments[0] || !segments[1]) {
    return { valid: false, reason: "mediaPath must be in the format {userId}/{filename}." };
  }

  const [ownerId] = segments;
  if (ownerId !== userId) {
    return { valid: false, reason: "mediaPath does not belong to the authenticated user." };
  }

  return { valid: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/posts/create
//
// Accepts JSON only. Media files are uploaded directly from the browser to
// Supabase Storage and are never processed by this server. This endpoint
// receives only the resulting storage path (mediaPath) as metadata.
//
// Body:
//   content      string   — post text
//   platforms    array    — target platform identifiers
//   scheduledAt  string   — ISO datetime (optional)
//   action       string   — "publish" | "schedule" | "draft"
//   mediaPath    string   — Supabase Storage path e.g. "userId/uuid-file.png" (optional)
// ─────────────────────────────────────────────────────────────────────────────
router.post("/create", async (req, res) => {
  try {
    const { content, platforms, scheduledAt, action, mediaPath } = req.body;
    const userId = req.user.id;

    if (!content || !platforms) {
      return res.status(400).json({ success: false, error: "Content and platforms are required." });
    }

    // ── Parse platforms ───────────────────────────────────────────────────────
    let platformArray = [];
    if (Array.isArray(platforms)) {
      platformArray = platforms;
    } else {
      try {
        platformArray = JSON.parse(platforms);
      } catch {
        platformArray = platforms.split(",").map((p) => p.trim());
      }
    }

    if (platformArray.length === 0) {
      return res.status(400).json({ success: false, error: "At least one platform is required." });
    }

    // ── Validate mediaPath ownership ──────────────────────────────────────────
    const pathCheck = validateMediaPath(mediaPath, userId);
    if (!pathCheck.valid) {
      return res.status(400).json({ success: false, error: pathCheck.reason });
    }

    // ── Platform Connection Check ─────────────────────────────────────────────
    const { getCachedConnectionStatus } = require("../services/accountHealthService");
    const connectionStatuses = await getCachedConnectionStatus(req.supabase, userId);

    for (const platform of platformArray) {
      const dbPlatform = platform === "x" ? "twitter" : platform;
      const statusObj = connectionStatuses[dbPlatform];
      if (!statusObj || statusObj.status !== "active") {
        return res.status(400).json({
          success: false,
          error: `Cannot post to ${platform} because the account is not actively connected.`,
        });
      }
    }

    // ── Usage Limit Check ─────────────────────────────────────────────────────
    const isPublish  = action === "publish";
    const isSchedule = !!scheduledAt;

    if (isPublish) {
      const { resetCreditsIfNeeded } = require("../services/usageLimitService");
      const { data: usageData, error: usageError } = await resetCreditsIfNeeded(req.supabase, userId);
      if (usageError || !usageData) {
        return res.status(500).json({ success: false, error: "Unable to verify usage limits. Please try again later." });
      }
      if (usageData.post_credits <= 0) {
        return res.status(429).json({ success: false, error: "Daily posting limit reached. Credits will refresh at midnight." });
      }
    }

    if (isSchedule) {
      const { resetCreditsIfNeeded } = require("../services/usageLimitService");
      const { data: usageData, error: usageError } = await resetCreditsIfNeeded(req.supabase, userId);
      if (usageError || !usageData) {
        return res.status(500).json({ success: false, error: "Unable to verify usage limits. Please try again later." });
      }
      if (usageData.schedule_credits <= 0) {
        return res.status(429).json({ success: false, error: "Daily scheduling limit reached. Credits will refresh at midnight." });
      }
    }

    // ── Create DB rows ────────────────────────────────────────────────────────
    const { data: createdPosts, error } = await createPosts(req.supabase, userId, {
      content,
      platforms: platformArray,
      scheduledAt: scheduledAt || null,
      mediaPath: mediaPath || null,
    });

    if (error) {
      console.error("[DB_ERROR] POST /api/posts/create", { error: error.message, userId });
      return res.status(500).json({ success: false, error: "Database operation failed." });
    }

    // ── Deduct credits AFTER successful DB insertion ──────────────────────────
    if (isPublish && createdPosts && createdPosts.length > 0) {
      const deductResult = await deductPostCredit(req.supabase, userId);
      if (!deductResult.success) {
        console.warn("[USAGE] Post credit deduction failed after creation:", deductResult.error);
      }
    }

    if (isSchedule && createdPosts && createdPosts.length > 0) {
      const deductResult = await deductScheduleCredit(req.supabase, userId);
      if (!deductResult.success) {
        console.warn("[USAGE] Schedule credit deduction failed after creation:", deductResult.error);
      }
    }

    // ── Immediate publish ─────────────────────────────────────────────────────
    const results = {};
    if (action === "publish" && createdPosts && createdPosts.length > 0) {
      const { publishPost } = require("../services/postService");

      for (const post of createdPosts) {
        const pubResult = await publishPost(req.supabase, post);
        results[post.platform] = pubResult;

        const newStatus = pubResult.published
          ? "published"
          : pubResult.status === "disconnected"
          ? "disconnected"
          : "failed";
        await req.supabase.from("posts").update({ status: newStatus }).eq("id", post.id);
      }
    }

    res.json({
      success: true,
      status: "success",
      message: mediaPath ? "Post and media saved!" : "Post processing complete!",
      data: { posts: createdPosts, publishResults: results },
    });
  } catch (err) {
    console.error("[ERROR] POST /api/posts/create", { error: err.message });
    res.status(500).json({ success: false, error: "Internal server error." });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/posts
// Returns all posts for the authenticated user, newest first.
// ─────────────────────────────────────────────────────────────────────────────
router.get("/", async (req, res) => {
  try {
    const { data, error } = await getUserPosts(req.supabase, req.user.id);

    if (error) {
      console.error("[DB_ERROR] GET /api/posts", { error: error.message, userId: req.user.id });
      return res.status(500).json({ success: false, error: "Database operation failed." });
    }

    res.json({ success: true, data: { posts: data } });
  } catch (err) {
    console.error("[ERROR] GET /api/posts", { error: err.message });
    res.status(500).json({ success: false, error: "Internal server error." });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PUT /api/posts/:id
// Updates a post only if it belongs to the authenticated user.
// Accepts JSON. Media changes are handled via the same direct-upload flow:
// the client uploads to Supabase Storage and sends the resulting path here.
// ─────────────────────────────────────────────────────────────────────────────
router.put("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const updates = { ...req.body };

    if (!updates || Object.keys(updates).length === 0) {
      return res.status(400).json({ success: false, error: "No update fields provided." });
    }

    // ── Validate mediaPath ownership if provided ──────────────────────────────
    if (updates.mediaPath !== undefined) {
      const pathCheck = validateMediaPath(updates.mediaPath, userId);
      if (!pathCheck.valid) {
        return res.status(400).json({ success: false, error: pathCheck.reason });
      }
      // Map camelCase field to DB column name expected by updatePost
      updates.media_path = updates.mediaPath || null;
      delete updates.mediaPath;
    }

    // ── Handle scheduledAt ────────────────────────────────────────────────────
    if (updates.scheduledAt !== undefined) {
      updates.scheduled_at = updates.scheduledAt ? new Date(updates.scheduledAt).toISOString() : null;
      updates.status = updates.scheduledAt ? "scheduled" : "draft";
      delete updates.scheduledAt;
    }

    const { data, error } = await updatePost(req.supabase, userId, id, updates);

    if (error) {
      console.error("[DB_ERROR] PUT /api/posts/:id", { error: error.message, userId, postId: id });
      return res.status(500).json({ success: false, error: "Database operation failed." });
    }

    if (!data || data.length === 0) {
      return res.status(404).json({ success: false, error: "Post not found or access denied." });
    }

    res.json({ success: true, data: { post: data[0] } });
  } catch (err) {
    console.error("[ERROR] PUT /api/posts/:id", { error: err.message });
    res.status(500).json({ success: false, error: "Internal server error." });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// DELETE /api/posts/:id
// Deletes a post only if it belongs to the authenticated user.
// ─────────────────────────────────────────────────────────────────────────────
router.delete("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    console.log(`[DELETE_ROUTE] Deleting post ${id} for user ${userId}...`);
    const { data, error, warning } = await deletePost(req.supabase, userId, id);
    console.log(`[DELETE_ROUTE] Result:`, { data: data?.length, error: error?.message, warning });

    if (error) {
      console.error("[DB_ERROR] DELETE /api/posts/:id", { error: error.message, userId, postId: id });
      return res.status(500).json({ success: false, error: "Database operation failed." });
    }

    if (!data || data.length === 0) {
      return res.status(404).json({ success: false, error: "Post not found or access denied." });
    }

    res.json({ success: true, warning });
  } catch (err) {
    console.error("[ERROR] DELETE /api/posts/:id", { error: err.message });
    res.status(500).json({ success: false, error: "Internal server error." });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/posts/:id/retry
// Retries publishing a failed or disconnected post.
// ─────────────────────────────────────────────────────────────────────────────
router.post("/:id/retry", async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const { data: posts, error: fetchError } = await req.supabase
      .from("posts")
      .select("*")
      .eq("id", id)
      .eq("user_id", userId);

    if (fetchError || !posts || posts.length === 0) {
      return res.status(404).json({ success: false, error: "Post not found." });
    }

    const post = posts[0];

    if (post.status === "published") {
      return res.status(400).json({ success: false, error: "Post is already published." });
    }

    const { publishPost } = require("../services/postService");
    const pubResult = await publishPost(req.supabase, post);

    const newStatus = pubResult.published
      ? "published"
      : pubResult.status === "disconnected"
      ? "disconnected"
      : "failed";
    await req.supabase.from("posts").update({ status: newStatus }).eq("id", post.id);

    res.json({
      success: true,
      data: { result: pubResult, newStatus },
    });
  } catch (err) {
    console.error("[ERROR] POST /api/posts/:id/retry", { error: err.message });
    res.status(500).json({ success: false, error: "Internal server error." });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/posts/usage-limits
// Returns the current user's usage credit state (with auto-reset).
// ─────────────────────────────────────────────────────────────────────────────
router.get("/usage-limits", async (req, res) => {
  try {
    const { getUsageLimits } = require("../services/usageLimitService");
    const limits = await getUsageLimits(req.supabase, req.user.id);

    if (limits.error) {
      return res.status(500).json({ success: false, error: limits.error });
    }

    res.json({
      success: true,
      data: {
        postCredits: limits.postCredits,
        scheduleCredits: limits.scheduleCredits,
        maxPost: limits.maxPost,
        maxSchedule: limits.maxSchedule,
      },
    });
  } catch (err) {
    console.error("[ERROR] GET /api/posts/usage-limits", { error: err.message });
    res.status(500).json({ success: false, error: "Internal server error." });
  }
});

module.exports = router;
