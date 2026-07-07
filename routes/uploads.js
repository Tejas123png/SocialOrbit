const express = require("express");
const router = express.Router();
const crypto = require("crypto");

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/uploads/sign
// Generates a signed URL for direct browser-to-Supabase Storage uploads.
// Only accessible to authenticated users via SSR HttpOnly cookies.
// ─────────────────────────────────────────────────────────────────────────────
router.post("/sign", async (req, res) => {
  try {
    const { filename, contentType } = req.body;
    const userId = req.user.id;

    if (!filename) {
      return res.status(400).json({ success: false, error: "Filename is required." });
    }

    // ── Generate secure storage path ─────────────────────────────────────────
    // Format: {userId}/{uuid}-{sanitizedFilename}
    const ext = filename.lastIndexOf(".") !== -1 ? filename.slice(filename.lastIndexOf(".")) : "";
    const basename = filename.replace(/[^a-zA-Z0-9._-]/g, "_");
    const uuid = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const storagePath = `${userId}/${uuid}-${basename}`;

    // ── Generate Signed Upload URL ───────────────────────────────────────────
    // req.supabase has the authenticated user's session context via cookies.
    // It will automatically satisfy the RLS INSERT policy.
    const { data, error } = await req.supabase.storage
      .from("media")
      .createSignedUploadUrl(storagePath);

    if (error) {
      console.error("[UPLOAD_SIGN_ERROR] Supabase error:", error.message);
      return res.status(500).json({ success: false, error: "Failed to generate upload URL." });
    }

    // The result from createSignedUploadUrl gives { signedUrl, path, token }
    res.json({
      success: true,
      data: {
        uploadUrl: data.signedUrl,
        storagePath: storagePath,
        token: data.token,
      },
    });
  } catch (err) {
    console.error("[ERROR] POST /api/uploads/sign", { error: err.message });
    res.status(500).json({ success: false, error: "Internal server error." });
  }
});

module.exports = router;
