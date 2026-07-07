-- ============================================================================
-- Migration: Add connected_accounts table for Zernio API integration
-- 
-- This table maps SocialOrbit users to Zernio account IDs.
-- The existing user_oauth_tokens table is NOT modified or deleted (rollback safety).
-- ============================================================================

-- Create the connected_accounts table
CREATE TABLE IF NOT EXISTS connected_accounts (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  zernio_account_id TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  
  -- Prevent duplicate connections per user per platform
  UNIQUE(user_id, platform)
);

-- Enable Row Level Security
ALTER TABLE connected_accounts ENABLE ROW LEVEL SECURITY;

-- RLS Policy: Users can only see/modify their own connected accounts
CREATE POLICY "Users can view own connected accounts"
  ON connected_accounts FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own connected accounts"
  ON connected_accounts FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own connected accounts"
  ON connected_accounts FOR UPDATE
  USING (auth.uid() = user_id);

CREATE POLICY "Users can delete own connected accounts"
  ON connected_accounts FOR DELETE
  USING (auth.uid() = user_id);

-- Service role bypass for scheduler (background jobs run with service_role key)
CREATE POLICY "Service role full access to connected accounts"
  ON connected_accounts FOR ALL
  USING (auth.role() = 'service_role');

-- Index for fast lookups by user + platform
CREATE INDEX IF NOT EXISTS idx_connected_accounts_user_platform
  ON connected_accounts(user_id, platform);
