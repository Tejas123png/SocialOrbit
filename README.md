# Social Media Marketing Automation Tool

A full-stack social media management application built with Node.js, Express, EJS, Supabase, and the Zernio publishing API. The project demonstrates end-to-end web development including authentication, OAuth account connectivity, media uploads, background job scheduling, concurrency control, and database-level security.

---

## Overview

This application lets users connect social media accounts via OAuth (managed by Zernio), compose posts with optional media attachments, and either publish immediately or schedule them for future delivery. A background scheduler — running inside the same Node.js process — picks up due scheduled posts every minute, publishes them through the Zernio API, and logs the result. A two-layer concurrency system (table-backed global lock + atomic row claiming) prevents duplicate publishing when multiple Node.js instances are running.

---

## Features

### Social Media Management

- Email/password user registration and login via Supabase Auth
- Social account connection via Zernio-managed OAuth flow
- Per-platform connection health checks against the live Zernio account list
- Post creation targeting one or more connected platforms simultaneously
- Optional media attachment per post (image upload to Supabase Storage)
- Draft saving without publishing or scheduling
- Immediate post publishing via the Zernio API
- Scheduled publishing with a configurable future datetime
- Post editing and deletion (with best-effort unpublish from the platform)
- Content library, publishing queue, and calendar views

### Automation

- Background scheduler runs every minute via `node-cron`
- Automatic discovery and processing of posts due for publishing
- Publishing result logged to a `publish_logs` table (pending to success/failed)
- Credit deduction on publish and schedule actions

### Backend Engineering

- Two-layer scheduler concurrency: table-backed global mutex + `FOR UPDATE SKIP LOCKED` row claiming
- Heartbeat lock renewal to keep long-running batches from losing their lock
- Stale-job crash recovery: posts orphaned in `publishing` state are requeued automatically
- Server-side aggregation via a `get_dashboard_metrics` PostgreSQL RPC
- Daily credit system: 5 post credits and 3 schedule credits per user, midnight reset
- Media storage path ownership validation on every post create/update
- Connection pre-validation before every publish attempt

### Security

- Supabase Auth SSR with HttpOnly cookie session management
- Row Level Security (RLS) enabled on `posts`, `connected_accounts`, `publish_logs`, and `usage_limits`
- Path-scoped storage RLS: users can only upload into their own `{userId}/` folder
- `SUPABASE_SERVICE_ROLE_KEY` used only server-side (scheduler); never exposed to the browser
- `SUPABASE_ANON_KEY` used for authenticated user operations within RLS boundaries
- Media path ownership validated server-side before any DB write
- Scheduler RPC functions revoked from `PUBLIC`, callable only via the service role

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | EJS templates, Vanilla HTML/CSS/JavaScript |
| Backend | Node.js 18+, Express.js 5 |
| Template engine | EJS with `express-ejs-layouts` |
| Database | PostgreSQL (via Supabase) |
| Authentication | Supabase Auth SSR (`@supabase/ssr`) |
| Storage | Supabase Storage (`media` bucket) |
| Social integration | Zernio API (OAuth + publishing) |
| Background scheduler | `node-cron` |
| Session (OAuth PKCE state) | `express-session` |
| File parsing (memory) | `multer` |
| Dev server | `nodemon` |

---

## How It Works

### Authentication

1. Users sign up or log in with email and password through Supabase Auth.
2. On every request, `@supabase/ssr` reads session tokens from HttpOnly cookies (set by the server, not accessible to client-side JavaScript).
3. The `requireAuth` middleware supports both cookie sessions (EJS page routes) and Bearer tokens (API routes).
4. Authenticated page renders redirect unauthenticated users to `/login`. Already-authenticated users visiting `/login` or `/signup` are redirected to `/dashboard`.

### Social Account Connection

1. The user visits `/connect-accounts` and clicks a platform button.
2. The server calls `GET /api/auth/connect/:platform`, which requests an OAuth authorization URL from Zernio.
3. The user's ID is stored in the server session, then the user is redirected to the platform's authorization page.
4. After authorization, the platform redirects to `/api/auth/zernio/callback`.
5. The callback fetches the newly linked account from Zernio's `/accounts` endpoint and upserts the `(user_id, platform, zernio_account_id)` mapping into the `connected_accounts` table.

### Media Upload

1. The browser requests a signed upload URL from `POST /api/uploads/sign`.
2. The server generates a scoped storage path (`{userId}/{uuid}-{filename}`) and creates a Supabase signed upload URL.
3. The browser uploads directly to Supabase Storage — media files never pass through the Express server.
4. Only the resulting `storagePath` is sent to the server when creating or editing a post.
5. Public URLs are generated on demand at render time or publish time via `storage.getPublicUrl(media_path)`.

### Post Creation and Immediate Publishing

1. The browser sends `POST /api/posts/create` with `{ content, platforms, action, mediaPath? }`.
2. The server validates the request, checks connection status for each platform, and checks credit availability.
3. One `posts` row is inserted per platform.
4. If `action === "publish"`, each row is passed to `publishPost()`, which validates the connection, resolves the media URL, and calls the Zernio `/posts` API.
5. The publish result is written to `publish_logs`; the post status is updated to `published`, `failed`, or `disconnected`.

### Scheduled Publishing

1. When `scheduledAt` is provided, post rows are inserted with `status = "scheduled"`.
2. The background scheduler checks every minute for posts where `status = "scheduled"` and `scheduled_at <= NOW()`.
3. Claimed posts are transitioned to `status = "publishing"` atomically.
4. Each claimed post is published through Zernio and the final status is written back.

---

## System Architecture

```
Browser
  |
  |-- HttpOnly Cookie (Supabase session)
  |
  v
Express.js (app.js / server.js)
  |
  |-- /auth          -> Supabase Auth (signup, login, logout, profile, avatar)
  |-- /api/posts     -> Post CRUD, publish, schedule, retry, usage limits
  |-- /api/auth      -> OAuth connect/disconnect, connection health checks
  |-- /api/uploads   -> Signed URL generation for direct browser uploads
  `-- /              -> EJS page rendering (dashboard, create, posts, queue, calendar, settings)
       |
       |-- Middleware: requireAuth      -> Cookie + Bearer token validation
       `-- Middleware: usageLimitCheck -> Daily credit enforcement
              |
              v
         Supabase
           |-- PostgreSQL (posts, connected_accounts, publish_logs, usage_limits, scheduler_locks)
           |-- Auth (user identity, sessions)
           `-- Storage (media bucket, path-scoped RLS)
              |
              v
           Zernio API
             |-- /profiles         -> Zernio profile management
             |-- /connect/:platform -> OAuth URL generation
             |-- /accounts         -> List and validate connected accounts
             `-- /posts            -> Create and unpublish posts
              |
              v
        Social Platform
```

---

## Publishing Workflow

```
POST /api/posts/create
         |
         v
   Validate request
   (content, platforms, credits, connection status)
         |
         v
   Insert post rows into DB
         |
         |-----------------------------+
         | action = "publish"          | scheduledAt provided
         v                             v
   publishPost()              status = "scheduled"
         |                             |
         v                             v
   Validate connection         node-cron (every 1 min)
   via accountHealthService           |
         |                            v
         v                    acquire_scheduler_lock()
   Resolve media URL                  |
   (Supabase Storage)                 v
         |                   recover_stale_publishing_posts()
         v                            |
   Zernio POST /posts                 v
         |                   claim_scheduled_posts()
         v                   (FOR UPDATE SKIP LOCKED)
   Write to publish_logs              |
         |                            v
         v                     publishPost() per claim
   Update post status                 |
   (published/failed/                 v
    disconnected)       Update post status + release lock
```

---

## Scheduling Architecture

The scheduler runs inside the same Node.js process as the web server (`server.js` calls `startScheduler()`). It fires every minute via `node-cron`.

**Layer 1 — Global table lock (`scheduler_locks` table)**

Before doing any work, each cron tick atomically attempts to acquire a single-row lock via the `acquire_scheduler_lock(workerId, timeoutMinutes)` PostgreSQL RPC. Only one worker (Node.js process) proceeds per tick. This approach works correctly with PgBouncer and connection pooling because lock state lives in a table row, not a database session.

**Heartbeat renewal**

After acquiring the lock, the winner starts a `setInterval` heartbeat that calls `renew_scheduler_lock(workerId)` every `SCHEDULER_HEARTBEAT_INTERVAL_SEC` seconds. Each renewal resets `locked_at` to `NOW()`, extending the TTL window. If the worker crashes, the heartbeat stops and the lock expires naturally, allowing the next tick to take over.

If a heartbeat renewal fails (transient DB error or lock claimed by another worker), the heartbeat marks itself inactive and the publish loop stops accepting new posts gracefully.

**Layer 2 — Atomic row claiming (`publishing` status)**

The lock winner calls `claim_scheduled_posts(batchSize)`, which uses `UPDATE ... FOR UPDATE SKIP LOCKED RETURNING *` in a single statement. Claimed rows are exclusively owned by this tick.

**Crash recovery**

After acquiring the lock, `recover_stale_publishing_posts(staleMinutes)` requeues any posts stuck in `publishing` state beyond the stale threshold (default: 30 minutes). This handles the case where a previous worker crashed between a successful Zernio call and the DB status update.

**Idempotency note:** There is a narrow window where a crash between a successful Zernio publish and the DB status update can cause a post to be published twice on the next recovery cycle. True exactly-once delivery would require idempotency keys, which Zernio does not currently expose.

**Scheduler configuration (environment variables)**

| Variable | Default | Description |
|---|---|---|
| `SCHEDULER_LOCK_TTL_SECONDS` | 30 | Lock TTL per heartbeat window (seconds) |
| `SCHEDULER_HEARTBEAT_INTERVAL_SEC` | 10 | Lock renewal interval (must be less than TTL) |
| `PUBLISHING_STALE_MINUTES` | 30 | Stale publishing threshold for crash recovery |
| `SCHEDULER_BATCH_SIZE` | 100 | Posts processed per cron tick |

---

## Project Structure

```
Social-Media-Marketing-Automation-Tool/
|
|-- app.js                                   # Express app configuration and route mounting
|-- server.js                                # HTTP server entry point + scheduler start
|
|-- config/
|   `-- supabaseClient.js                    # SSR Supabase client (cookie-based sessions)
|
|-- middleware/
|   |-- authMiddleware.js                    # requireAuth + redirectIfLoggedIn
|   `-- usageLimitMiddleware.js              # checkPostCredits + checkScheduleCredits
|
|-- routes/
|   |-- auth.js                              # Signup, login, logout, profile, avatar upload
|   |-- oauth.js                             # Zernio OAuth connect/disconnect, health checks
|   |-- posts.js                             # Post CRUD, publish, retry, usage-limits
|   |-- uploads.js                           # Signed URL generation for direct browser uploads
|   `-- pages.js                             # SSR page rendering (dashboard, create, queue, etc.)
|
|-- services/
|   |-- zernioClient.js                      # Centralized Zernio API wrapper
|   |-- postService.js                       # Post DB operations + publishPost()
|   |-- scheduler.js                         # Background cron worker with locking + heartbeat
|   |-- accountHealthService.js              # Platform connection validation against Zernio
|   |-- usageLimitService.js                 # Daily credit tracking and reset logic
|   `-- oauthTokens.js                       # Legacy user_oauth_tokens table helpers
|
|-- views/
|   |-- layouts/
|   |   |-- main.ejs                         # Primary authenticated layout
|   |   `-- auth.ejs                         # Unauthenticated layout (login, signup)
|   |-- partials/
|   |   |-- sidebar.ejs
|   |   |-- navbar.ejs
|   |   |-- previewCard.ejs
|   |   `-- profileCard.ejs
|   `-- pages/
|       |-- auth/                            # login.ejs, signup.ejs, connectAccounts.ejs, logout.ejs
|       |-- dashboard/                       # index.ejs
|       |-- posts/                           # create.ejs, manage.ejs
|       |-- queue/                           # index.ejs
|       |-- calendar/                        # index.ejs
|       |-- settings/                        # index.ejs
|       `-- error.ejs
|
|-- public/
|   |-- css/                                 # Modular CSS: tokens, layout, components, page-specific
|   `-- js/                                  # Client-side JS: createpost, calendar, queue, social, etc.
|
|-- supabase_migration_media_storage.sql
|-- supabase_migration_direct_upload_rls.sql
|-- supabase_migration_connected_accounts.sql
|-- supabase_migration_publish_validation.sql
|-- supabase_migration_scheduler_concurrency.sql
|-- supabase_migration_scheduler_heartbeat.sql
|-- supabase_migration_usage_limits.sql
|-- supabase_migration_dashboard_metrics.sql
|
|-- .env.example
|-- .gitignore
`-- package.json
```

**Directory responsibilities:**

| Directory | Responsibility |
|---|---|
| `config/` | Supabase SSR client factory — creates a cookie-aware client per request |
| `middleware/` | Auth gating and usage-limit enforcement applied to routes |
| `routes/` | Express route handlers; thin controllers delegating to services |
| `services/` | Business logic: Zernio integration, post lifecycle, scheduling, health checks, usage limits |
| `views/` | Server-rendered EJS templates organized by layout and page |
| `public/css/` | Vanilla CSS organized into design tokens, layout, shared components, and page-specific stylesheets |
| `public/js/` | Client-side JavaScript for dynamic UI behavior (post preview, calendar rendering, social account UI) |

---

## Database & Migrations

Run all migrations in the Supabase SQL Editor **in the order listed below**. Each migration is idempotent.

| Order | File | What It Creates / Modifies |
|---|---|---|
| 1 | `supabase_migration_media_storage.sql` | Adds `media_url` column to `posts`; creates the `media` storage bucket with read, insert, update, and delete storage policies |
| 2 | `supabase_migration_direct_upload_rls.sql` | Replaces the permissive insert policy with a path-scoped policy (`{userId}/*`); adds `media_path` column to `posts`; backfills `media_path` from existing `media_url` values |
| 3 | `supabase_migration_connected_accounts.sql` | Creates `connected_accounts` table with RLS (user-scoped and service role policies) and an index on `(user_id, platform)` |
| 4 | `supabase_migration_publish_validation.sql` | Extends `connected_accounts` with `status`, `last_validated_at`, and `last_error`; creates the `publish_logs` table with RLS and an auto-update trigger on `updated_at` |
| 5 | `supabase_migration_scheduler_concurrency.sql` | Adds `publishing_started_at` to `posts`; creates the `scheduler_locks` singleton table; creates RPCs: `acquire_scheduler_lock`, `release_scheduler_lock`, `claim_scheduled_posts`, `recover_stale_publishing_posts`; revokes all from PUBLIC |
| 6 | `supabase_migration_scheduler_heartbeat.sql` | Creates the `renew_scheduler_lock` RPC for heartbeat-based lock renewal; revokes from PUBLIC |
| 7 | `supabase_migration_usage_limits.sql` | Creates `usage_limits` table (5 post credits / 3 schedule credits per day) with RLS; installs a trigger on `auth.users` to auto-create a usage row on new signup; backfills existing users |
| 8 | `supabase_migration_dashboard_metrics.sql` | Creates composite indexes on `posts(user_id, created_at)` and `posts(user_id, status, scheduled_at)`; creates the `get_dashboard_metrics(p_user_id)` RPC for single-query dashboard aggregation |

> **Note:** Row Level Security must be enabled on your Supabase project. The `media` bucket is configured as public for read access so that Zernio can fetch media URLs when publishing posts.

---

## Environment Variables

Create a `.env` file in the project root (copy from `.env.example`):

```env
# Supabase
SUPABASE_URL=
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

# Zernio
ZERNIO_API_KEY=

# Application
BASE_URL=
SESSION_SECRET=
PORT=
NODE_ENV=

# Scheduler tuning (optional — defaults shown)
SCHEDULER_LOCK_TTL_SECONDS=30
SCHEDULER_HEARTBEAT_INTERVAL_SEC=10
PUBLISHING_STALE_MINUTES=30
SCHEDULER_BATCH_SIZE=100
```

| Variable | Required | Notes |
|---|---|---|
| `SUPABASE_URL` | Yes | Your Supabase project URL |
| `SUPABASE_ANON_KEY` | Yes | Public anon key — used for user-scoped operations and browser-side uploads |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Privileged key — used only by the background scheduler. **Never expose to the browser.** |
| `ZERNIO_API_KEY` | Yes | API key from your Zernio developer settings |
| `BASE_URL` | Recommended | Full origin URL (e.g. `http://localhost:3000`) — used to build the OAuth redirect URI |
| `SESSION_SECRET` | Yes | Secret for `express-session` (used to protect OAuth PKCE state) |
| `PORT` | No | Defaults to `3000` |
| `NODE_ENV` | No | Set to `production` to enable secure cookies |

> **Warning:** `SUPABASE_SERVICE_ROLE_KEY` bypasses all Row Level Security policies. It must remain server-side only. Never include it in any client-rendered template or public API route.

---

## Local Development

### Prerequisites

- Node.js 18 or later
- npm
- A Supabase project (free tier is sufficient)
- A Zernio account with an API key

### Clone the Repository

```bash
git clone https://github.com/Tejas123png/Social-Media-Marketing-Automation-Tool.git
cd Social-Media-Marketing-Automation-Tool
```

### Install Dependencies

```bash
npm install
```

### Configure Environment Variables

```bash
# Linux / macOS
cp .env.example .env

# Windows (PowerShell)
Copy-Item .env.example .env
```

Open `.env` and fill in your Supabase project URL, anon key, service role key, and Zernio API key.

### Configure the Database

Open your Supabase project's **SQL Editor** and run each migration file in order:

1. `supabase_migration_media_storage.sql`
2. `supabase_migration_direct_upload_rls.sql`
3. `supabase_migration_connected_accounts.sql`
4. `supabase_migration_publish_validation.sql`
5. `supabase_migration_scheduler_concurrency.sql`
6. `supabase_migration_scheduler_heartbeat.sql`
7. `supabase_migration_usage_limits.sql`
8. `supabase_migration_dashboard_metrics.sql`

Verify that **Row Level Security is enabled** on all tables listed in the Database & Migrations section.

### Configure Storage

The `supabase_migration_media_storage.sql` migration automatically creates the `media` bucket. If you need to create it manually:

1. Navigate to **Storage** in your Supabase dashboard.
2. Click **New Bucket** and name it exactly `media`.
3. Set the bucket to **Public** so that Zernio can access uploaded media URLs when publishing posts.

### Configure Zernio OAuth Redirect URI

In your Zernio developer settings, add the following as an allowed redirect URI:

```
http://localhost:3000/api/auth/zernio/callback
```

For production, replace the origin with your deployed URL.

### Start the Development Server

```bash
npm run dev
```

The application starts at [http://localhost:3000](http://localhost:3000). The background scheduler starts automatically alongside the web server.

To run without hot-reload:

```bash
npm start
```

---

## Security

- **Row Level Security:** All user-data tables (`posts`, `connected_accounts`, `publish_logs`, `usage_limits`) enforce `auth.uid() = user_id` at the database level, in addition to server-side user ID filters.
- **Storage policies:** The `media` bucket restricts uploads to `{userId}/*` paths. Server-side code additionally validates `mediaPath` ownership before writing to the database.
- **Session security:** Supabase SSR writes tokens to HttpOnly cookies. The `secure` cookie flag is enabled when `NODE_ENV=production`.
- **Service role isolation:** `SUPABASE_SERVICE_ROLE_KEY` is loaded only inside `services/scheduler.js`. It is never passed to templates, API responses, or the browser.
- **Scheduler RPCs:** `acquire_scheduler_lock`, `release_scheduler_lock`, `claim_scheduled_posts`, `recover_stale_publishing_posts`, and `renew_scheduler_lock` are all revoked from `PUBLIC`. They are callable only via the service role client.
- **OAuth state:** The `(userId, platform)` mapping needed to complete the OAuth callback is stored in `express-session` (server-side), not in URL parameters or client-accessible cookies.

> Never expose `SUPABASE_SERVICE_ROLE_KEY` or `SESSION_SECRET` to client-side JavaScript or commit them to version control.

---

## Current Limitations

- The scheduler runs in-process with the web server. Restarting the web server also restarts the scheduler.
- Failed posts can be manually retried via the UI but are not automatically re-attempted.
- No abandoned-upload cleanup: if a user uploads media but cancels before saving the post, the storage object remains in the bucket.
- Daily credit limits (5 posts / 3 schedules) are hardcoded constants. There is no admin interface to adjust limits per user.
- Dashboard platform breakdown is aggregated for Twitter/X, Instagram, LinkedIn, and Facebook only. Other platforms connected via Zernio are tracked in posts but not surfaced in dashboard metrics.
- No automated tests are included.

---

## Future Improvements

- Separate background worker process (dedicated worker script or PM2 cluster mode)
- Retry queue with exponential backoff for failed publish attempts
- Docker and Docker Compose setup for consistent local environments
- CI/CD pipeline (GitHub Actions)
- Automated test suite (unit and integration)
- Structured logging (e.g. with `pino`)
- Monitoring and alerting for scheduler health
- Redis-backed session store (replacing the in-memory `express-session` default)
- BullMQ or similar for durable job queues
- Abandoned upload cleanup job
- Admin panel for managing per-user credit limits
- Expanded dashboard metrics for platforms beyond the current four

---

## Project Purpose

This project demonstrates backend engineering beyond standard CRUD, including:

- **Node.js / Express.js** application architecture
- **REST API design** with layered middleware and service separation
- **PostgreSQL** schema design, indexes, triggers, and stored procedures
- **Supabase Auth SSR** with HttpOnly cookie session management
- **Row Level Security** for database-level access control
- **Supabase Storage** with path-scoped upload policies and signed URLs
- **OAuth 2.0** integration via a third-party abstraction layer (Zernio)
- **Background job scheduling** with `node-cron`
- **Distributed concurrency control** using a table-backed mutex and atomic row claiming
- **Heartbeat-based lock renewal** to keep long-running workers from losing their lock
- **Crash recovery** for orphaned background jobs
- **Usage-limit enforcement** with per-user daily credit tracking and midnight reset

---

## License

ISC
