# SocialOrbit Codebase Overview

> **Note**: This documentation provides a high‑level description of each source file in the repository, focusing on JavaScript/Node.js logic and EJS view templates. CSS files are intentionally omitted.

---

## Root Level Files

### `app.js`
- Entry point for the **Express** server when run via `npm start`.
- Sets up:
  - Express app instance.
  - Middleware stack (body‑parser, cookie‑parser, session, static assets).
  - Routes imported from the `routes/` directory.
  - Global error handler.
- Starts the HTTP server on the port defined in `config/` (defaults to `3000`).

### `server.js`
- Thin wrapper that imports `app.js` and calls `app.listen()`.
- Separates concerns: `app.js` contains the app configuration; `server.js` handles the actual process start.

### `package.json`
- Lists all runtime dependencies (Express, supabase, cookie-parser, node-cron, ejs, etc.) and scripts.

### `README.md`
- Project description, step-by-step setup instructions, and database migration guide.

---

## Database Migrations (Supabase SQL Scripts)
The repository contains several migration scripts in the root directory that must be applied in order:

1. **`supabase_migration_media_storage.sql`**
   - Provisions `media_url` column in `posts` and initializes the `media` storage bucket in Supabase Storage with public policies.
2. **`supabase_migration_direct_upload_rls.sql`**
   - Implements path-scoped RLS policies (e.g. `{userId}/*`) for the `media` bucket to secure direct browser-to-Supabase Storage uploads. Introduces the `media_path` column to store relative storage paths.
3. **`supabase_migration_connected_accounts.sql`**
   - Creates the `connected_accounts` table to map internal user IDs to Zernio social account platform IDs.
4. **`supabase_migration_publish_validation.sql`**
   - Extends `connected_accounts` with validation state properties and creates the `publish_logs` audit trail table for social posting attempts.
5. **`supabase_migration_scheduler_concurrency.sql`**
   - Provisions database-level distributed locking tables (`scheduler_locks`) and worker locking procedures (`acquire_scheduler_lock`, `claim_scheduled_posts`) to avoid duplicate cron executions.
6. **`supabase_migration_scheduler_heartbeat.sql`**
   - Adds the lock renewal RPC `renew_scheduler_lock` to let active node workers extend their mutex ownership dynamically.
7. **`supabase_migration_usage_limits.sql`**
   - Creates the `usage_limits` table to implement free-tier daily posting and scheduling caps (5 posts, 3 schedules) alongside trigger functions for new user registrations.
8. **`supabase_migration_dashboard_metrics.sql`**
   - Creates indexes (`idx_posts_user_created`, `idx_posts_user_scheduled`) and the `get_dashboard_metrics` aggregate SQL function to compile statistics cleanly within the database.

---

## `config/`
- **`supabaseClient.js`**: Creates standard cookie-based Supabase SSR server clients on each request to handle user authentication state seamlessly via cookies.

---

## `middleware/`
- **`authMiddleware.js`**: Checks for a `Bearer` token or falls back to EJS session cookies to populate `req.user` and `req.supabase`.
- **`usageLimitMiddleware.js`**: Gates API requests based on available daily posting and scheduling credits.

---

## `routes/`
- **`auth.js`**: Handles auth actions (login, signup, logout) and profile management (display names and avatar uploads).
- **`oauth.js`**: Orchestrates the Zernio OAuth connection loop, oauth credentials callback parsing, and connection validation status.
- **`posts.js`**: Implements endpoints for post composition, update, deletion, and retries.
- **`uploads.js`**: Signs secure URLs so browsers can upload files directly to Supabase storage without routing payloads through the Node.js application server.
- **`pages.js`**: Renders all page-level EJS templates (Dashboard, Calendar, Queue, Connect accounts, and Library).

---

## `services/`
- **`accountHealthService.js`**: Verifies and caches the connectivity status of user accounts by comparing DB metadata against the live Zernio account API.
- **`oauthTokens.js`**: Manage token values and platform mappings for backward compatibility.
- **`postService.js`**: Centralized CRUD operations for database post entries, Zernio publishing client parameters construction, and logs writing.
- **`scheduler.js`**: Executes background publishing ticks. Leverages PG locks (`FOR UPDATE SKIP LOCKED`) and worker heartbeats to guarantee high concurrency safety.
- **`zernioClient.js`**: Wrapper for Zernio REST endpoints (fetching auth URLs, sending payload elements, unpublishing).

---

## `public/js/`
- **`app_state.js`**: Frontend state container management and localStorage hydration.
- **`auth.js`**: Client-side authentication hooks.
- **`createpost.js`**, **`manageposts.js`**, **`calendar.js`**, **`dashboard.js`**: Core page-specific logic, event bindings, and AJAX updates.

---

## `views/`
- **`layouts/`**: `main.ejs` and `auth.ejs` base structural shell layouts.
- **`pages/`**: Templates for `create.ejs`, `manage.ejs`, `index.ejs` dashboard views, and the content queue layout.
- **`partials/`**: Sidebar navigation, preview templates, and compose drawer layouts.ry using Jest; integrate with the CI pipeline.

---


