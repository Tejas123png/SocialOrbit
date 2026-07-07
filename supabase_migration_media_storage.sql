-- ============================================================================
-- Migration: Add media_url to posts & create media storage bucket
-- ============================================================================

-- 1. Add media_url column to the posts table if it doesn't already exist
ALTER TABLE posts
ADD COLUMN IF NOT EXISTS media_url TEXT;

-- 2. Create the "media" storage bucket
INSERT INTO storage.buckets (id, name, public)
VALUES ('media', 'media', true)
ON CONFLICT (id) DO NOTHING;

-- 3. Set up Storage Policies for the "media" bucket

-- Allow public read access to uploaded media
CREATE POLICY "Public media access"
ON storage.objects FOR SELECT
USING ( bucket_id = 'media' );

-- Allow authenticated users to upload media
CREATE POLICY "Users can upload media"
ON storage.objects FOR INSERT
WITH CHECK ( bucket_id = 'media' AND auth.role() = 'authenticated' );

-- Allow authenticated users to update their own media
CREATE POLICY "Users can update own media"
ON storage.objects FOR UPDATE
USING ( bucket_id = 'media' AND auth.uid() = owner );

-- Allow authenticated users to delete their own media
CREATE POLICY "Users can delete own media"
ON storage.objects FOR DELETE
USING ( bucket_id = 'media' AND auth.uid() = owner );
