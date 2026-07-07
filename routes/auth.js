const express = require("express");
const router = express.Router();
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const { createSupabaseClient } = require("../config/supabaseClient");
const { requireAuth } = require("../middleware/authMiddleware");

// ═════════════════════════════════════════════════════════════════════════════
// PUBLIC AUTH ROUTES (no session required)
// ═════════════════════════════════════════════════════════════════════════════

// POST /auth/signup
router.post("/signup", async (req, res) => {
  const { name, email, password } = req.body;

  if (!name || !email || !password) {
    return res.status(400).json({ success: false, error: "All fields are required." });
  }

  const supabase = createSupabaseClient(req, res);

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { full_name: name },
    },
  });

  if (error) {
    return res.status(400).json({ success: false, error: error.message });
  }

  return res.json({ success: true, user: data.user });
});

// POST /auth/login
router.post("/login", async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ success: false, error: "Email and password are required." });
  }

  const supabase = createSupabaseClient(req, res);

  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error) {
    return res.status(401).json({ success: false, error: error.message });
  }

  return res.json({ success: true, user: data.user });
});

// POST /auth/logout
router.post("/logout", async (req, res) => {
  const supabase = createSupabaseClient(req, res);
  await supabase.auth.signOut();
  res.clearCookie("sb-access-token");
  res.clearCookie("sb-refresh-token");
  return res.json({ success: true });
});

// GET /auth/me — returns current user (used by frontend JS for re-hydration)
router.get("/me", async (req, res) => {
  const supabase = createSupabaseClient(req, res);
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return res.status(401).json({ user: null });
  }

  // Fetch connected platforms from the primary connected_accounts table
  const { data: accounts } = await supabase
    .from("connected_accounts")
    .select("platform")
    .eq("user_id", user.id);
  
  const connectedPlatforms = accounts ? accounts.map(a => a.platform) : [];

  return res.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.user_metadata?.full_name || "",
      avatar: user.user_metadata?.avatar_url || null,
    },
    connectedPlatforms
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// PROTECTED PROFILE ROUTES (session required)
// ═════════════════════════════════════════════════════════════════════════════

// PUT /auth/profile — update display name
router.put("/profile", requireAuth, async (req, res) => {
  const { name } = req.body;
  if (!name || typeof name !== "string" || name.trim().length === 0) {
    return res.status(400).json({ success: false, error: "Name is required" });
  }
  if (name.trim().length > 100) {
    return res.status(400).json({ success: false, error: "Name must be under 100 characters" });
  }

  const { data, error } = await req.supabase.auth.updateUser({
    data: { full_name: name.trim() },
  });

  if (error) return res.status(400).json({ success: false, error: error.message });
  return res.json({ success: true, user: data.user });
});

// ── Avatar upload setup ───────────────────────────────────────────────────────
const ALLOWED_MIME_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];
const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB

const storage = multer.memoryStorage(); // Store entirely in RAM to push straight to Supabase cloud

const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE },
  fileFilter(req, file, cb) {
    if (ALLOWED_MIME_TYPES.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Only JPEG, PNG, GIF, and WebP images are allowed."));
    }
  },
});

// POST /auth/avatar — upload new avatar directly to Supabase
router.post("/avatar", requireAuth, upload.single("avatar"), async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, error: "No image provided" });

  const ext = path.extname(req.file.originalname).toLowerCase();
  const filename = `avatars/${req.user.id}-${Date.now()}${ext}`;

  // Upload memory buffer to Supabase bucket
  const { data: uploadData, error: uploadError } = await req.supabase.storage
    .from("media")
    .upload(filename, req.file.buffer, {
      contentType: req.file.mimetype,
      upsert: true // Overwrite safely if somehow duplicated
    });

  if (uploadError) {
    console.error("[AVATAR UPLOAD] Failed:", uploadError.message);
    return res.status(500).json({ success: false, error: "Cloud media upload failed." });
  }

  // Retrieve universal public URL
  const { data: publicUrlData } = req.supabase.storage
    .from("media")
    .getPublicUrl(filename);
    
  const avatarUrl = publicUrlData.publicUrl;

  const { data, error } = await req.supabase.auth.updateUser({
    data: { avatar_url: avatarUrl },
  });

  if (error) return res.status(400).json({ success: false, error: error.message });
  return res.json({ success: true, avatarUrl });
});

// DELETE /auth/avatar — remove current avatar
router.delete("/avatar", requireAuth, async (req, res) => {
  const {
    data: { user },
  } = await req.supabase.auth.getUser();

  const currentAvatar = user?.user_metadata?.avatar_url;
  
  // If it's stored in our Supabase bucket, attempt to delete it
  if (currentAvatar && currentAvatar.includes("/storage/v1/object/public/media/avatars/")) {
    const filename = currentAvatar.split("/media/")[1]; 
    if (filename) {
      await req.supabase.storage.from("media").remove([filename]);
    }
  }

  const { error } = await req.supabase.auth.updateUser({
    data: { avatar_url: null },
  });

  if (error) return res.status(400).json({ success: false, error: error.message });
  return res.json({ success: true });
});

module.exports = router;
