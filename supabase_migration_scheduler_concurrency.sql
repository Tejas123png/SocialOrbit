-- ============================================================================
-- Migration: Scheduler Concurrency Fix
-- ============================================================================
-- This migration implements a two-layer concurrency protection strategy:
--   Layer 1: Table-backed global scheduler lock (safe with PgBouncer/pooling)
--   Layer 2: Atomic row-level claiming via `publishing` intermediate status
--
-- Run this in the Supabase SQL Editor before deploying the updated scheduler.
-- ============================================================================

-- ── 1. Add publishing_started_at column to posts ──────────────────────────────
-- Tracks when a post entered the `publishing` state.
-- Required for crash recovery: posts stuck in `publishing` beyond a threshold
-- are reset to `scheduled` by recover_stale_publishing_posts().

ALTER TABLE posts
  ADD COLUMN IF NOT EXISTS publishing_started_at timestamptz DEFAULT NULL;

-- ── 2. Create scheduler_locks table ──────────────────────────────────────────
-- Single-row table acting as a distributed global mutex.
-- Using UPDATE ... WHERE is_locked = false ensures only one worker can
-- acquire the lock at a time — no session-level locks, fully safe with PgBouncer.
-- `locked_by` is the unique worker_id (UUID) generated per Node.js process start.

CREATE TABLE IF NOT EXISTS scheduler_locks (
  lock_id       text        PRIMARY KEY,
  is_locked     boolean     NOT NULL DEFAULT false,
  locked_at     timestamptz DEFAULT NULL,
  locked_by     text        DEFAULT NULL
);

-- Insert the singleton row if it doesn't exist.
INSERT INTO scheduler_locks (lock_id, is_locked)
VALUES ('post_scheduler', false)
ON CONFLICT (lock_id) DO NOTHING;

-- ── 3. RPC: acquire_scheduler_lock ───────────────────────────────────────────
-- Atomically acquires the scheduler lock for a specific worker.
--
-- Strategy:
--   Attempts UPDATE WHERE is_locked = false OR locked_at is stale.
--   Staleness check uses p_timeout_minutes to auto-expire a lock
--   from a crashed process without requiring a separate cleanup job.
--
-- Returns:
--   true  — lock acquired; caller may proceed
--   false — another active scheduler instance holds the lock

CREATE OR REPLACE FUNCTION acquire_scheduler_lock(
  p_worker_id      text,
  p_timeout_minutes int DEFAULT 15
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_updated int;
BEGIN
  UPDATE scheduler_locks
  SET
    is_locked = true,
    locked_at = NOW(),
    locked_by = p_worker_id
  WHERE
    lock_id = 'post_scheduler'
    AND (
      is_locked = false
      OR locked_at < NOW() - (p_timeout_minutes || ' minutes')::interval
    );

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

-- ── 4. RPC: release_scheduler_lock ───────────────────────────────────────────
-- Releases the lock ONLY if the caller is the current lock owner.
--
-- Ownership enforcement:
--   WHERE locked_by = p_worker_id ensures a stale worker that survived
--   the timeout cannot release a lock acquired by a newer worker.
--
-- Behavior when this worker no longer owns the lock:
--   UPDATE matches 0 rows → returns false. No action taken.
--   This is correct: the lock was auto-expired and claimed by another worker,
--   so releasing it here would incorrectly free a live lock.

CREATE OR REPLACE FUNCTION release_scheduler_lock(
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
  SET
    is_locked  = false,
    locked_at  = NULL,
    locked_by  = NULL
  WHERE
    lock_id   = 'post_scheduler'
    AND locked_by = p_worker_id;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

-- ── 5. RPC: claim_scheduled_posts ─────────────────────────────────────────────
-- Atomically transitions eligible posts from `scheduled` → `publishing`.
-- Returns the claimed rows for exclusive processing by the caller.
--
-- Safety guarantees:
--   - ORDER BY scheduled_at ASC:  oldest posts are processed first (FIFO).
--   - LIMIT p_batch_size:         bounds memory and execution time per tick.
--   - FOR UPDATE SKIP LOCKED:     rows locked by another connection are skipped.
--                                 Safe across multiple Node.js instances.
--
-- Note: FOR UPDATE SKIP LOCKED requires a transaction context.
--       PostgREST executes each RPC in an implicit transaction, so this is safe.

CREATE OR REPLACE FUNCTION claim_scheduled_posts(
  p_batch_size int DEFAULT 100
)
RETURNS SETOF posts
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
BEGIN
  RETURN QUERY
    UPDATE posts
    SET
      status                = 'publishing',
      publishing_started_at = NOW()
    WHERE id IN (
      SELECT id FROM posts
      WHERE
        status       = 'scheduled'
        AND scheduled_at <= NOW()
      ORDER BY scheduled_at ASC
      LIMIT p_batch_size
      FOR UPDATE SKIP LOCKED
    )
    RETURNING *;
END;
$$;

-- ── 6. RPC: recover_stale_publishing_posts ────────────────────────────────────
-- Resets posts abandoned in `publishing` state back to `scheduled`.
--
-- When this fires:
--   After a process crash, posts remain in `publishing` indefinitely.
--   The next scheduler run (after the global lock expires) calls this
--   function to requeue them so they are picked up by claim_scheduled_posts().
--
-- Idempotent:
--   Safe to run on every scheduler tick — if no stale rows exist it is a no-op.
--
-- Returns: number of rows recovered.

CREATE OR REPLACE FUNCTION recover_stale_publishing_posts(
  p_stale_minutes int DEFAULT 30
)
RETURNS int
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_updated int;
BEGIN
  UPDATE posts
  SET
    status                = 'scheduled',
    publishing_started_at = NULL
  WHERE
    status               = 'publishing'
    AND publishing_started_at < NOW() - (p_stale_minutes || ' minutes')::interval;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

-- ── 7. Permissions ────────────────────────────────────────────────────────────
-- The scheduler uses the service role key (bypasses RLS), so authenticated-role
-- grants are intentionally NOT added to prevent any abuse from client-side calls.

REVOKE EXECUTE ON FUNCTION acquire_scheduler_lock(text, int)   FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION release_scheduler_lock(text)        FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION claim_scheduled_posts(int)          FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION recover_stale_publishing_posts(int) FROM PUBLIC;
