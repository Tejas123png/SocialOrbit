-- ============================================================================
-- Migration: Dashboard Scalability Optimizations (Pre-Merge Approved)
-- ============================================================================

-- 1. Create Indexes for Queries
-- These indexes exactly match the real queries executed by the dashboard.
CREATE INDEX IF NOT EXISTS idx_posts_user_created
ON posts(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_posts_user_scheduled
ON posts(user_id, status, scheduled_at);

-- 2. Create Dashboard Metrics RPC
-- Aggregates all necessary counts in a single pass without returning rows.
-- Uses SECURITY INVOKER to strictly preserve Row Level Security (RLS).
CREATE OR REPLACE FUNCTION get_dashboard_metrics(p_user_id uuid)
RETURNS TABLE (
  total_posts bigint,
  published_posts bigint,
  draft_posts bigint,
  scheduled_posts bigint,
  platform_x bigint,
  platform_instagram bigint,
  platform_linkedin bigint,
  platform_facebook bigint
) 
LANGUAGE sql
SECURITY INVOKER
AS $$
  SELECT
    COUNT(*) AS total_posts,
    COUNT(*) FILTER (WHERE status = 'published') AS published_posts,
    COUNT(*) FILTER (WHERE status = 'draft') AS draft_posts,
    COUNT(*) FILTER (WHERE status = 'scheduled') AS scheduled_posts,
    COUNT(*) FILTER (WHERE platform = 'twitter' OR platform = 'x') AS platform_x,
    COUNT(*) FILTER (WHERE platform = 'instagram') AS platform_instagram,
    COUNT(*) FILTER (WHERE platform = 'linkedin') AS platform_linkedin,
    COUNT(*) FILTER (WHERE platform = 'facebook') AS platform_facebook
  FROM posts
  WHERE user_id = p_user_id;
$$;
