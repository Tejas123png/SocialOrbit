-- ============================================================================
-- Migration: Publish Validation & Platform Health Tracking
--
-- Changes:
--   1. Extend connected_accounts with status + health tracking columns
--   2. Create publish_logs table for per-platform publish audit trail
-- ============================================================================

-- ── 1. Extend connected_accounts ─────────────────────────────────────────────

ALTER TABLE connected_accounts
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'disconnected', 'expired', 'unknown')),
  ADD COLUMN IF NOT EXISTS last_validated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_error TEXT;

-- Index for fast status lookups
CREATE INDEX IF NOT EXISTS idx_connected_accounts_status
  ON connected_accounts(user_id, status);

-- ── 2. Create publish_logs table ─────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS publish_logs (
  id              UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  post_id         UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  platform        TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'success', 'failed', 'disconnected', 'retrying')),
  error_message   TEXT,
  api_response    JSONB,
  attempt_count   INT NOT NULL DEFAULT 1,
  published_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at      TIMESTAMPTZ DEFAULT now() NOT NULL
);

-- Enable Row Level Security
ALTER TABLE publish_logs ENABLE ROW LEVEL SECURITY;

-- RLS: users read their own logs only
CREATE POLICY "Users can view own publish logs"
  ON publish_logs FOR SELECT
  USING (auth.uid() = user_id);

-- Service role bypass for scheduler / background jobs
CREATE POLICY "Service role full access to publish_logs"
  ON publish_logs FOR ALL
  USING (auth.role() = 'service_role');

-- Indexes
CREATE INDEX IF NOT EXISTS idx_publish_logs_post_id
  ON publish_logs(post_id);

CREATE INDEX IF NOT EXISTS idx_publish_logs_user_platform
  ON publish_logs(user_id, platform);

CREATE INDEX IF NOT EXISTS idx_publish_logs_status
  ON publish_logs(status);

-- auto-update updated_at
CREATE OR REPLACE FUNCTION update_publish_logs_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_publish_logs_updated_at
  BEFORE UPDATE ON publish_logs
  FOR EACH ROW EXECUTE FUNCTION update_publish_logs_updated_at();
