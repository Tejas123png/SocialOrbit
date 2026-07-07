-- ============================================================================
-- Migration: Scheduler Heartbeat Lock Renewal
-- ============================================================================
-- Companion to: supabase_migration_scheduler_concurrency.sql
--
-- Problem solved:
--   The existing acquire_scheduler_lock() uses a fixed TTL. If a healthy
--   worker processes a large batch that exceeds that TTL, the lock expires
--   while the worker is still alive. The next cron tick acquires the expired
--   lock and begins processing the same posts, reintroducing duplicate
--   publishing.
--
-- Solution:
--   Add a single renew_scheduler_lock() RPC. The scheduler calls it on a
--   short interval (heartbeat) while it is actively processing. As long as
--   renewals arrive faster than the TTL, the lock never expires on a live
--   worker. If the worker crashes, heartbeats stop and the lock expires
--   naturally — allowing the next tick to take over safely.
--
-- What this migration does NOT change:
--   - scheduler_locks table schema
--   - acquire_scheduler_lock()
--   - release_scheduler_lock()
--   - claim_scheduled_posts()
--   - recover_stale_publishing_posts()
--   - Any other table, function, RLS policy, or index
--
-- Run this in the Supabase SQL Editor after deploying the updated scheduler.
-- ============================================================================

-- ── RPC: renew_scheduler_lock ─────────────────────────────────────────────────
-- Extends the lock lifetime by resetting locked_at to NOW() for the worker
-- that currently owns the lock.
--
-- How it works with acquire_scheduler_lock():
--   acquire_scheduler_lock() considers a lock stale when:
--     locked_at < NOW() - (p_timeout_minutes || ' minutes')::interval
--   By setting locked_at = NOW() here, the staleness window is reset, giving
--   the worker another full TTL before any other worker can claim the lock.
--
-- Ownership enforcement:
--   WHERE locked_by = p_worker_id AND is_locked = true
--   Ensures a stale worker that survived past its TTL cannot renew a lock that
--   has already been claimed by a newer worker.
--
-- Parameters:
--   p_worker_id  — The UUID of the worker that currently holds the lock.
--
-- Returns:
--   true  — Lock renewed successfully; worker still owns the lock.
--   false — Worker no longer owns the lock (expired and taken by another
--            worker, or explicitly released). Caller should stop processing.

CREATE OR REPLACE FUNCTION renew_scheduler_lock(
  p_worker_id text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_updated int;
BEGIN
  UPDATE scheduler_locks
  SET locked_at = NOW()
  WHERE lock_id  = 'post_scheduler'
    AND locked_by = p_worker_id
    AND is_locked  = true;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

-- ── Permissions ───────────────────────────────────────────────────────────────
-- Consistent with the existing scheduler RPCs: only the service role (used by
-- the scheduler's admin client) should be able to call this function.
-- Revoke access from PUBLIC to prevent any client-side misuse.

REVOKE EXECUTE ON FUNCTION renew_scheduler_lock(text) FROM PUBLIC;
