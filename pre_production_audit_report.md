# Backend Pre-Production Audit Report: SocialOrbit

## 1. Executive Summary

* **Overall backend health score:** 4/10
* **Production readiness assessment:** **NOT PRODUCTION READY**. Deploying this codebase in its current state will lead to server crashes, data inconsistency, memory leaks, and potential security exploits.
* **Biggest strengths:** Well-structured service separation, good use of Supabase Row Level Security (RLS) for data isolation, and consistent use of modern async/await patterns.
* **Biggest weaknesses:** Severe memory exhaustion risks via file uploads, catastrophic memory scalability issues in dashboard metrics, race conditions in credit deductions, and scheduler concurrency flaws.

---

## 2. Critical Issues

* **Memory Exhaustion (DoS Risk) via `multer.memoryStorage()`:** In `routes/posts.js` and `routes/auth.js`, file uploads (up to 50MB for media, 5MB for avatars) are stored entirely in RAM using `multer.memoryStorage()` before being piped to Supabase. Just 10 concurrent users uploading a 50MB video will consume 500MB of RAM, causing the Node.js process to crash with an Out-of-Memory (OOM) error. **Fix:** Use `multer.diskStorage()` or stream directly to Supabase.
* **Catastrophic Dashboard Scalability:** In `routes/pages.js`, `GET /dashboard` fetches *every single post* a user has ever created into Node.js memory (`select * from posts where user_id = ...`) just to calculate metrics like `totalPosts` and `published`. If a user has 5,000 posts, it fetches 5,000 rows into memory. **Fix:** Perform these aggregations in the database using `COUNT()` or Supabase RPCs.
* **Scheduler Concurrency (Double Publishing):** In `services/scheduler.js`, `cron.schedule('* * * * *')` runs every minute. If the Zernio API is slow or there are many posts, execution could exceed 60 seconds. The next cron tick will fire concurrently, read the same scheduled posts, and publish them twice. **Fix:** Implement a locking mechanism or check if the previous run is still active.
* **Credit Deduction Race Conditions:** In `services/usageLimitService.js`, `deductPostCredit` uses a read-modify-write pattern: it reads `post_credits`, subtracts 1 in JS, and updates the DB. If a user fires two requests simultaneously, both read the same value and write back the same value, bypassing the limits. **Fix:** Use atomic database decrements (`post_credits = post_credits - 1`) via a Supabase RPC.

---

## 3. High Priority Improvements

* **Missing Index on Scheduler Query:** The scheduler queries `posts` where `status = 'scheduled'` and `scheduled_at <= now()`. As the table grows, this will result in slow sequential scans every minute. **Fix:** Add a composite index on `(status, scheduled_at)`.
* **Orphaned Media Files:** In `routes/posts.js` (`POST /create`), if the media upload to Supabase succeeds but the subsequent database insert or API publish fails, the uploaded file is never deleted, permanently wasting storage. **Fix:** Implement cleanup logic in catch blocks or use a background cleanup worker for unreferenced media.
* **Zernio API Timeouts:** `zernioClient.js` uses native `fetch` without an `AbortSignal` timeout. If the Zernio API hangs, the Node process will keep the HTTP connection open indefinitely, eventually exhausting the connection pool. **Fix:** Add a 10-15 second timeout to all `zernioFetch` calls.
* **Duplicate Business Logic in Routes:** `routes/posts.js` manually checks `usageData.post_credits` inline instead of utilizing the `usageLimitMiddleware.js` you built for this exact purpose. **Fix:** Centralize usage limiting in the middleware.

---

## 4. Medium Priority Improvements

* **Credit Deduction Sequence:** Currently, credits are deducted *before* attempting to publish to Zernio. If publishing fails due to an external API error, the user loses their credit for a failed action. **Fix:** Deduct credits only upon a successful publish, or explicitly refund them on failure.
* **Retries Don't Consume Credits:** `POST /api/posts/:id/retry` allows a user to retry a failed post. This endpoint bypasses the `checkPostCredits` logic entirely, allowing infinite retry spam. **Fix:** Implement rate limiting or credit checks on retries.
* **Spammy Scheduler Logs:** The scheduler logs `[SCHEDULER] Waking up...` every minute. In production, this will flood your log aggregation service. **Fix:** Only log when actionable items are found.
* **Calendar Memory Load:** Similar to the dashboard, `/calendar` fetches all posts into memory to map them to calendar days. **Fix:** Query the database with a date range (`gte` first day of month, `lte` last day of month).

---

## 5. Security Findings

* **Critical: Denial of Service (DoS) via File Uploads:** As mentioned, memory storage for large files allows attackers to easily crash the server.
* **High: Missing Rate Limiting:** There is no rate limiting on `/auth/login` or `/auth/signup`. Attackers can brute-force passwords or spam fake account creations. **Fix:** Add `express-rate-limit`.
* **Medium: CSRF Vulnerability:** The app uses cookie-based sessions for page routes with `sameSite: "lax"`. State-changing endpoints (like `PUT /auth/profile`, `DELETE /api/posts/:id`) lack explicit CSRF tokens. While `lax` prevents some cross-site POST requests, it's safer to require anti-CSRF tokens for session-authenticated API calls.
* **Low: Hardcoded Secrets Fallback:** `process.env.SESSION_SECRET || "default_local_secret"` in `app.js` is dangerous if the env var is accidentally omitted in production. **Fix:** Throw an error if the secret is missing.

---

## 6. Database Health Report

* **Integrity Findings:** Good use of foreign keys and `ON DELETE CASCADE`. The tables are well-structured.
* **Index Recommendations:** 
  * Needs: `CREATE INDEX idx_posts_status_scheduled_at ON posts(status, scheduled_at);` (Critical for scheduler).
  * Needs: `CREATE INDEX idx_posts_user_id ON posts(user_id);` (Currently missing, but highly necessary since every route filters by `user_id`).
* **Query Concerns:** `SELECT *` is used universally. E.g., fetching a post to check its status fetches the `content` and `media_url` even if unused. **Fix:** Select only required columns (e.g., `select('id, status, platform')`).

---

## 7. Scalability Assessment

* **Expected behavior under 10x-100x growth:** The application will fail under modest growth.
* **Bottlenecks:**
  1. Node.js memory (OOM crashes) due to `multer.memoryStorage()`.
  2. Database performance degradation due to the unindexed scheduler query running every 60 seconds against a massive `posts` table.
  3. Node.js memory exhaustion on the `/dashboard` route as user post histories grow.
  4. Scheduler overlapping causing double-publishing of posts.

---

## 8. Feature-by-Feature Logic Review

**Post Creation (`POST /api/posts/create`)**
* *Flow:* Validates input -> Checks connections -> Checks limits inline -> Uploads media to memory -> Uploads to Supabase -> Inserts to DB -> Deducts credits -> Publishes via Zernio -> Updates DB status.
* *Logic Flaws:* 
  * If Zernio publish fails, the post is saved as `failed`, but the credit was already deducted.
  * If DB insert fails, the Supabase media file remains orphaned.

**Post Deletion (`DELETE /api/posts/:id`)**
* *Flow:* Fetches post -> If published, fetches Zernio ID from logs -> Calls Zernio unpublish -> Deletes from DB.
* *Logic Flaws:* Relies on `publish_logs` to find the Zernio ID. If logs were cleared or missing, it fails to unpublish but still deletes the DB record. `connected_accounts` mapping does not link the specific post ID, only the user ID. 

**Dashboard & Calendar (`GET /dashboard`, `GET /calendar`)**
* *Flow:* Queries `SELECT * FROM posts WHERE user_id = ?` -> Maps and filters arrays in Javascript -> Renders template.
* *Logic Flaws:* Pulls the entire user history into memory.

**Credit Reset Logic (`services/usageLimitService.js`)**
* *Flow:* Reads row -> Compares `last_reset_date` to today -> If different, updates limits to max.
* *Logic Flaws:* Implements timezone offset manually (`+ 5.5 * 60 * 60 * 1000`). If daylight saving changes (though IST doesn't observe it) or the server moves, this can cause weird bugs. It also suffers from atomic update race conditions.

---

## 9. Code Quality Assessment

* **Maintainability:** Good. The codebase relies heavily on modular services, keeping routes relatively clean (except for `routes/posts.js`).
* **Complexity:** `routes/posts.js` handles too much logic (media handling, limits, DB insertion, external API calls). It should delegate the orchestration to `postService.js`.
* **Duplication:** `usageLimitMiddleware.js` logic is duplicated manually inside `routes/posts.js`.
* **Naming Conventions:** Consistent use of camelCase for JS and snake_case for DB columns.

---

## 10. Final Verdict

* **Is this backend production-ready?** No.
* **What must be fixed before deployment?**
  1. Replace `multer.memoryStorage()` with local disk buffering or stream buffers to prevent OOM server crashes.
  2. Implement an execution lock on `scheduler.js` to prevent overlapping jobs from double-posting.
  3. Rewrite the `GET /dashboard` and `GET /calendar` queries to aggregate via SQL instead of fetching all rows into memory.
  4. Create a database index on `posts (status, scheduled_at)` for the scheduler.
  5. Refactor credit deduction to use atomic database decrements to prevent race conditions.
* **What can wait until later?**
  1. Orphaned media cleanup (can be solved via a daily cron job).
  2. Replacing manual time math with a robust library like `date-fns` or `luxon`.
  3. Detailed structured logging (Winston/Pino) instead of `console.log`.
