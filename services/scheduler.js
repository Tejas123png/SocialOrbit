/**
 * Scheduler Service — Background post publishing.
 *
 * Concurrency Strategy (Two Layers):
 *
 * Layer 1 — Table-backed global lock (`scheduler_locks` table):
 *   Before doing any work, every scheduler tick attempts to atomically acquire
 *   a single-row lock via `acquire_scheduler_lock(workerId, timeoutMinutes)`.
 *   Only the winner proceeds. This is safe with PgBouncer / connection pooling
 *   because lock state lives in a table row, NOT in a database session.
 *
 *   Heartbeat (lease renewal):
 *     After acquiring the lock, the winner starts a lightweight background
 *     timer that calls `renew_scheduler_lock(workerId)` every
 *     HEARTBEAT_INTERVAL_SEC seconds. Each renewal resets `locked_at` to
 *     NOW(), giving the worker another full TTL window. This ensures a
 *     healthy long-running worker never loses its lock due to a fixed expiry.
 *
 *     If the worker crashes, the heartbeat timer stops with the process and
 *     the lock expires naturally after LOCK_TTL_SECONDS, allowing the next
 *     cron tick to take over.
 *
 *     If a renewal RPC call fails (e.g. transient DB error), the heartbeat
 *     marks itself inactive. The tick stops accepting new publish requests,
 *     allows already-started requests to finish, then exits gracefully.
 *
 * Layer 2 — Atomic row claiming (`publishing` status):
 *   The lock winner then calls `claim_scheduled_posts(batchSize)` which uses
 *   `UPDATE … WHERE status='scheduled' … FOR UPDATE SKIP LOCKED RETURNING *`
 *   in a single statement. Claimed rows are exclusively owned by this tick;
 *   no concurrent worker can select them again.
 *
 * Execution flow per tick:
 *   1. acquire_scheduler_lock()         → exit if false
 *   2. start heartbeat renewal loop     → extends lock while worker is alive
 *   3. recover_stale_publishing_posts() → requeue orphaned jobs from crashes
 *   4. claim_scheduled_posts()          → atomically own this batch
 *   5. publish each post via Zernio     → guarded by heartbeat.isActive check
 *   6. stop heartbeat renewal loop      → always in finally
 *   7. release_scheduler_lock()         → always in finally
 *
 * Idempotency Limitation (documented):
 *   There is a narrow window between step 5 (Zernio API call succeeds) and
 *   the subsequent DB update where a crash can leave a post in `publishing`
 *   status. After p_stale_minutes, recover_stale_publishing_posts() will
 *   requeue it and it will be published again on the next scheduler tick.
 *
 *   The heartbeat mechanism significantly reduces the chance of concurrent
 *   processing, but no distributed lock can guarantee true exactly-once
 *   execution under all failure modes (network partitions, delayed DB writes,
 *   etc.). True exactly-once delivery requires downstream idempotency keys.
 *   Zernio does not currently expose idempotency keys; if added in the future,
 *   include them in the zernioCreatePost call.
 *
 * Configuration (via environment variables):
 *   SCHEDULER_LOCK_TTL_SECONDS         — Lock TTL per heartbeat window.
 *                                        Takes priority over the deprecated
 *                                        SCHEDULER_LOCK_TIMEOUT_MINUTES.
 *                                        (default: 30 seconds)
 *   SCHEDULER_LOCK_TIMEOUT_MINUTES     — [DEPRECATED] Use
 *                                        SCHEDULER_LOCK_TTL_SECONDS instead.
 *                                        Still respected for backward
 *                                        compatibility when TTL_SECONDS is
 *                                        not set. (default: 15 minutes)
 *   SCHEDULER_HEARTBEAT_INTERVAL_SEC   — How often to renew the lock.
 *                                        Must be < LOCK_TTL_SECONDS.
 *                                        (default: 10 seconds)
 *   PUBLISHING_STALE_MINUTES           — How long a post stays in `publishing`
 *                                        before crash-recovery requeues it.
 *                                        (default: 30 minutes)
 *   SCHEDULER_BATCH_SIZE               — Posts processed per cron tick.
 *                                        (default: 100)
 */

'use strict';

const cron   = require('node-cron');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const { publishPost }  = require('./postService');
const { getUserTokens } = require('./oauthTokens');

// ── Configuration ─────────────────────────────────────────────────────────────

// Lock TTL: how long a single heartbeat window lasts (in seconds).
// SCHEDULER_LOCK_TTL_SECONDS takes priority. If absent, derive from the
// legacy SCHEDULER_LOCK_TIMEOUT_MINUTES (converted to seconds) to preserve
// backward compatibility with existing deployments.
const _legacyTTLSeconds = parseInt(process.env.SCHEDULER_LOCK_TIMEOUT_MINUTES || '15', 10) * 60;
const LOCK_TTL_SECONDS  = process.env.SCHEDULER_LOCK_TTL_SECONDS
  ? parseInt(process.env.SCHEDULER_LOCK_TTL_SECONDS, 10)
  : _legacyTTLSeconds;

// Heartbeat interval: how often to renew the lock (in seconds).
// Must be strictly less than LOCK_TTL_SECONDS (enforced below).
const _rawHeartbeat          = parseInt(process.env.SCHEDULER_HEARTBEAT_INTERVAL_SEC || '10', 10);
const HEARTBEAT_INTERVAL_SEC = Math.min(_rawHeartbeat, Math.floor(LOCK_TTL_SECONDS / 2));

// acquire_scheduler_lock() accepts minutes. Convert TTL_SECONDS → minutes
// (rounded up to at least 1) so the initial acquisition window matches
// the heartbeat-based TTL.
const LOCK_TTL_MINUTES = Math.max(1, Math.ceil(LOCK_TTL_SECONDS / 60));

const STALE_MINUTES = parseInt(process.env.PUBLISHING_STALE_MINUTES || '30', 10);
const BATCH_SIZE    = parseInt(process.env.SCHEDULER_BATCH_SIZE      || '100', 10);

// A stable UUID that uniquely identifies this Node.js process instance.
// In PM2 cluster mode each worker has its own process, so each gets a distinct ID.
// In Docker/Kubernetes each replica is a separate process for the same reason.
const WORKER_ID = crypto.randomUUID();

function startScheduler() {
  // Backward-compatibility deprecation notice.
  if (process.env.SCHEDULER_LOCK_TIMEOUT_MINUTES && !process.env.SCHEDULER_LOCK_TTL_SECONDS) {
    console.warn(
      '[SCHEDULER] SCHEDULER_LOCK_TIMEOUT_MINUTES is deprecated. ' +
      'Please migrate to SCHEDULER_LOCK_TTL_SECONDS (value in seconds).'
    );
  }

  console.log(`[SCHEDULER] Starting — worker_id=${WORKER_ID}`);
  console.log(
    `[SCHEDULER] Config — lock_ttl=${LOCK_TTL_SECONDS}s, ` +
    `heartbeat_interval=${HEARTBEAT_INTERVAL_SEC}s, ` +
    `stale_threshold=${STALE_MINUTES}m, batch_size=${BATCH_SIZE}`
  );

  const supabaseUrl    = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!serviceRoleKey) {
    console.error(`
      ===================================================================
      [ERROR] SUPABASE_SERVICE_ROLE_KEY is missing from your .env!
      The background scheduler cannot operate without this key.
      Add it from the Supabase Dashboard → Project Settings → API.
      ===================================================================
    `);
    return;
  }

  // Admin client bypasses RLS — required for cross-user scheduler operations.
  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);

  // ── Cron: every minute ──────────────────────────────────────────────────────
  cron.schedule('* * * * *', async () => {
    const tickStart = Date.now();
    console.log(`[SCHEDULER][${WORKER_ID}] Tick — ${new Date().toISOString()}`);

    let lockAcquired = false;
    let heartbeat    = null;

    try {
      // ── STEP 1: Acquire global lock ────────────────────────────────────────
      const { data: acquired, error: lockErr } = await supabaseAdmin
        .rpc('acquire_scheduler_lock', {
          p_worker_id:       WORKER_ID,
          p_timeout_minutes: LOCK_TTL_MINUTES,
        });

      if (lockErr) {
        console.error(`[SCHEDULER][${WORKER_ID}] Lock acquisition RPC error:`, lockErr.message);
        return;
      }

      if (!acquired) {
        console.log(`[SCHEDULER][${WORKER_ID}] Lock held by another worker — skipping tick.`);
        return;
      }

      lockAcquired = true;
      console.log(`[SCHEDULER][${WORKER_ID}] Lock acquired.`);

      // ── STEP 2: Start heartbeat renewal loop ───────────────────────────────
      // Periodically renew the lock so it never expires on a live worker.
      heartbeat = startHeartbeat(supabaseAdmin, WORKER_ID, HEARTBEAT_INTERVAL_SEC);

      // ── STEP 3: Crash recovery ─────────────────────────────────────────────
      // Must run AFTER lock acquisition so only one node performs recovery.
      const { data: recovered, error: recoveryErr } = await supabaseAdmin
        .rpc('recover_stale_publishing_posts', { p_stale_minutes: STALE_MINUTES });

      if (recoveryErr) {
        console.error(`[SCHEDULER][${WORKER_ID}] Recovery RPC error:`, recoveryErr.message);
        // Non-fatal — continue with normal publishing
      } else if (recovered > 0) {
        console.warn(`[SCHEDULER][${WORKER_ID}] Recovered ${recovered} stale publishing job(s) back to 'scheduled'.`);
      }

      // ── STEP 4: Atomically claim this batch ────────────────────────────────
      const { data: posts, error: claimErr } = await supabaseAdmin
        .rpc('claim_scheduled_posts', { p_batch_size: BATCH_SIZE });

      if (claimErr) {
        console.error(`[SCHEDULER][${WORKER_ID}] Claim RPC error:`, claimErr.message);
        return;
      }

      if (!posts || posts.length === 0) {
        console.log(`[SCHEDULER][${WORKER_ID}] No posts due for publishing.`);
        return;
      }

      console.log(`[SCHEDULER][${WORKER_ID}] Claimed ${posts.length} post(s) for publishing.`);

      // ── STEP 5: Publish each claimed post ──────────────────────────────────
      for (const post of posts) {
        // If the heartbeat has failed (lock lost), stop starting new publishes.
        // Already-started requests are allowed to finish (see publishClaimedPost).
        if (!heartbeat.isActive) {
          console.warn(
            `[SCHEDULER][${WORKER_ID}] Heartbeat inactive — stopping publish loop early. ` +
            `Remaining posts will be recovered by the next tick.`
          );
          break;
        }
        await publishClaimedPost(supabaseAdmin, post);
      }

      const elapsed = ((Date.now() - tickStart) / 1000).toFixed(1);
      console.log(`[SCHEDULER][${WORKER_ID}] Tick complete — ${posts.length} post(s) processed in ${elapsed}s.`);

    } catch (err) {
      console.error(`[SCHEDULER][${WORKER_ID}] Uncaught error during tick:`, err.message || err);
    } finally {
      // ── STEP 6: Stop heartbeat ─────────────────────────────────────────────
      if (heartbeat) {
        heartbeat.stop();
      }

      // ── STEP 7: Always release the lock ────────────────────────────────────
      if (lockAcquired) {
        const { data: released, error: releaseErr } = await supabaseAdmin
          .rpc('release_scheduler_lock', { p_worker_id: WORKER_ID });

        if (releaseErr) {
          console.error(`[SCHEDULER][${WORKER_ID}] Lock release RPC error:`, releaseErr.message);
        } else if (!released) {
          // Lock was auto-expired and claimed by another worker before we released.
          // This is safe — we do NOT forcibly release it (that would free a live lock).
          console.warn(`[SCHEDULER][${WORKER_ID}] Lock was no longer owned by this worker on release (auto-expired). This is safe.`);
        } else {
          console.log(`[SCHEDULER][${WORKER_ID}] Lock released.`);
        }
      }
    }
  });

  console.log('[SCHEDULER] Registered — running every minute.');
}

/**
 * Starts a background heartbeat that periodically renews the scheduler lock.
 *
 * The heartbeat calls renew_scheduler_lock() every `intervalSeconds` seconds.
 * Each renewal resets `locked_at` to NOW() in the DB, preventing the lock from
 * expiring while the worker is healthy.
 *
 * Returns a handle with:
 *   stop()    — clears the interval and prevents further renewals.
 *   isActive  — false if the interval was stopped or a renewal failed/returned false.
 *
 * Failure behavior:
 *   If renewal returns false (lock taken by another worker) or an RPC error
 *   occurs, the heartbeat marks itself inactive and stops. The caller's publish
 *   loop checks isActive before each iteration and exits gracefully.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} supabaseAdmin
 * @param {string} workerId
 * @param {number} intervalSeconds
 * @returns {{ stop: () => void, isActive: boolean }}
 */
function startHeartbeat(supabaseAdmin, workerId, intervalSeconds) {
  let active = true;

  const timer = setInterval(async () => {
    if (!active) return;

    try {
      const { data: renewed, error } = await supabaseAdmin
        .rpc('renew_scheduler_lock', { p_worker_id: workerId });

      if (error) {
        console.error(`[SCHEDULER][${workerId}] Lock renewal failed:`, error.message);
        active = false;
        clearInterval(timer);
        return;
      }

      if (!renewed) {
        console.warn(`[SCHEDULER][${workerId}] Lock renewal returned false — lock no longer owned. Stopping heartbeat.`);
        active = false;
        clearInterval(timer);
        return;
      }

      console.log(`[SCHEDULER][${workerId}] Lock renewed.`);
    } catch (err) {
      console.error(`[SCHEDULER][${workerId}] Lock renewal unexpected error:`, err.message || err);
      active = false;
      clearInterval(timer);
    }
  }, intervalSeconds * 1000);

  return {
    stop() {
      active = false;
      clearInterval(timer);
    },
    get isActive() {
      return active;
    },
  };
}

/**
 * Publish a single claimed post and update its final status.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} supabaseAdmin
 * @param {object} post - Row returned by claim_scheduled_posts()
 */
async function publishClaimedPost(supabaseAdmin, post) {
  console.log(`[SCHEDULER][${WORKER_ID}] Publishing post ${post.id} → ${post.platform}...`);

  try {
    // Fetch user tokens (legacy path — publishPost also reads connected_accounts)
    const { tokens } = await getUserTokens(supabaseAdmin, post.user_id);

    const result = await publishPost(supabaseAdmin, post, tokens);

    if (result.published) {
      console.log(`[SCHEDULER][${WORKER_ID}] ✓ Post ${post.id} published.`);
      await supabaseAdmin
        .from('posts')
        .update({
          status:                'published',
          publishing_started_at: null,
        })
        .eq('id', post.id);

    } else {
      const finalStatus = result.status === 'disconnected' ? 'disconnected' : 'failed';
      console.error(`[SCHEDULER][${WORKER_ID}] ✗ Post ${post.id} → ${finalStatus}:`, result.error);
      await supabaseAdmin
        .from('posts')
        .update({
          status:                finalStatus,
          publishing_started_at: null,
        })
        .eq('id', post.id);
    }

  } catch (err) {
    // Ensure a post never remains stuck in `publishing` due to an unhandled exception.
    console.error(`[SCHEDULER][${WORKER_ID}] Unexpected error publishing post ${post.id}:`, err.message || err);
    await supabaseAdmin
      .from('posts')
      .update({
        status:                'failed',
        publishing_started_at: null,
      })
      .eq('id', post.id)
      .catch((updateErr) => {
        console.error(`[SCHEDULER][${WORKER_ID}] CRITICAL: Could not update status for post ${post.id} after error:`, updateErr.message);
      });
  }
}

module.exports = { startScheduler };
