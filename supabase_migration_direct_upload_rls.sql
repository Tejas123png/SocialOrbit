-- ============================================================================
-- Migration: Direct Browser-to-Supabase Upload — RLS Hardening + media_path
-- ============================================================================
-- Run this in the Supabase SQL Editor BEFORE deploying the code changes.
-- This migration:
--   1. Drops the overly permissive INSERT policy that allowed any authenticated
--      user to upload to any path within the "media" bucket.
--   2. Replaces it with a path-scoped policy: the first path segment must equal
--      the authenticated user's UUID (auth.uid()::text).
--      This enforces the invariant: users can only upload into {userId}/*.
--   3. Adds a media_path column to posts to store the storage path instead of
--      a full public URL. This keeps the system provider-agnostic.
-- ============================================================================

-- ── Step 1: Drop the old permissive INSERT policy ────────────────────────────
DROP POLICY IF EXISTS "Users can upload media" ON storage.objects;

-- ── Step 2: Add path-scoped INSERT policy ────────────────────────────────────
-- The policy uses storage.foldername(name) which returns an array of path
-- segments. We check that [1] (the first segment) equals the calling user's ID.
-- Example: for path "abc123/uuid-photo.jpg", foldername returns ["abc123", "uuid-photo.jpg"]
-- and [1] = "abc123" must equal auth.uid()::text.
CREATE POLICY "Users can upload into own folder"
ON storage.objects FOR INSERT
WITH CHECK (
  bucket_id = 'media'
  AND auth.role() = 'authenticated'
  AND (storage.foldername(name))[1] = auth.uid()::text
);

-- ── Step 3: Add media_path column to posts table ─────────────────────────────
-- Stores the Supabase Storage object path (e.g. "userId/uuid-file.png")
-- instead of the full public URL.  Public URLs are generated at read-time via
-- supabase.storage.from("media").getPublicUrl(media_path).
ALTER TABLE posts
ADD COLUMN IF NOT EXISTS media_path TEXT;

-- ── Step 4: Backfill media_path from existing media_url (optional, safe) ─────
-- For existing rows that have a full public URL in media_url, we extract the
-- path component so they remain accessible via the new system.
-- Pattern: extract everything after "/object/public/media/"
-- This UPDATE is idempotent and only touches rows that have a media_url but
-- no media_path yet.
UPDATE posts
SET media_path = split_part(media_url, '/object/public/media/', 2)
WHERE media_url IS NOT NULL
  AND media_url LIKE '%/object/public/media/%'
  AND (media_path IS NULL OR media_path = '');

-- ── Notes ─────────────────────────────────────────────────────────────────────
-- media_url is kept for now to support any existing queries referencing it.
-- Once all clients are confirmed to use media_path, media_url can be dropped:
--   ALTER TABLE posts DROP COLUMN media_url;
-- 
-- Future work: implement a daily cleanup job that removes storage objects with
-- paths not referenced by any row in the posts table (abandoned uploads from
-- users who closed the browser after uploading but before saving).
