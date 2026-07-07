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
- Separates concerns: `app.js` contains the app configuration; `server.js` handles the actual process start (useful for testing and clustering).

### `package.json`
- Lists all runtime dependencies (Express, supabase, etc.) and scripts:
  - `start`: `node server.js`
  - `dev`: typically runs with `nodemon` for hot‑reloading.

### `README.md`
- Project description, quick‑start instructions, and high‑level architecture overview.

---

## `config/`
- Stores environment‑specific configuration (e.g., DB connection strings, supabase keys).
- Files are usually JSON or JS modules exporting constants.

---

## `middleware/`
- Contains Express middleware functions that run before route handlers.
- Typical middlewares:
  - `requireAuth.js`: Ensures a session is present; redirects to `/login` if not.
  - `errorHandler.js`: Formats error responses as JSON.

---

## `routes/`
### Overview
- Each file defines a router for a specific feature area (e.g., `auth.js`, `posts.js`).
- Routers are mounted in `app.js` under prefixes such as `/auth`, `/posts`.

### Example: `routes/auth.js`
```js
router.post('/login', authController.login);
router.post('/logout', authController.logout);
router.get('/me', authController.me);
```
- Delegates the actual logic to controller functions in `services/`.

---

## `services/`
- Business‑logic layer; functions are called by route handlers.
- **Key files**:
  - `accountHealthService.js`: Periodic checks on linked social accounts, token expiry handling.
  - `oauthTokens.js`: Secure storage/retrieval of OAuth tokens for Twitter/Instagram/etc.
  - `postService.js`: CRUD operations for posts, interaction with Supabase.
  - `scheduler.js`: Uses `node-cron` to schedule background jobs (e.g., refreshing tokens).
  - `zernioClient.js`: Wrapper around Supabase client for database queries.

---

## `public/js/`
- Front‑end vanilla‑JS that powers the UI. All scripts are loaded via the EJS templates.

### `app_state.js`
- Implements a **global state container** similar to React Context/Redux.
- Exposes:
  - `window.appState` – the current state object (hydrated from `localStorage`).
  - `window.setAppState(updater)` – shallow‑or deep‑merge updates; persists to `localStorage` and dispatches a custom `appStateChanged` event.
  - Helper `deepMerge` and `isObject` for merging nested objects.
- Handles global navbar updates on state changes.
- On page load, fetches `/auth/me` to sync authenticated user data and connected social accounts.

### `auth.js`
- Client‑side auth guard (deprecated). It previously redirected unauthenticated users based on `localStorage` state but now defers to server‑side middleware.

### `createpost.js`, `manageposts.js`, `postpreview.js`, `dashboard.js`, `settings.js`, etc.
- Each file corresponds to a UI page.
- Typical pattern:
  1. Import `window.getAppState` / `window.setAppState`.
  2. Attach DOM event listeners for form submissions, button clicks.
  3. Perform `fetch` calls to the API (routes) for create/read/update/delete operations.
  4. Update the UI based on responses and state changes.

### `social.js`
- Handles linking/unlinking social accounts.
- Uses `fetch('/auth/connect/:platform')` to trigger OAuth flow.
- Updates `appState.socialAccounts` upon successful connection.

### `toast.js`
- Simple utility to show temporary notification pop‑ups (success/error) using DOM manipulation.

---

## `views/`
- Server‑side rendered EJS templates.

### Layouts (`views/layouts/`)
- `auth.ejs`: Base layout for auth‑related pages (login, signup). Includes common header/footer and injects page‑specific content via `<%- body %>`.

### Pages (`views/pages/`)
- `dashboard/index.ejs`: Main user dashboard. Embeds scripts such as `dashboard.js` and renders user data placeholders.
- `auth/connectAccounts.ejs`: UI for linking social platforms; includes `social.js`.
- Other pages (e.g., `createpost.ejs`, `settings.ejs`) follow a similar pattern.

### Partials (`views/partials/`)
- Reusable snippets like navigation bar, footer, and a calendar drawer component.
- Partial `calendar/drawer.ejs` renders a side‑panel with a mini‑calendar; its behavior is driven by `public/js/calendar.js`.

---

## Database Layer (Supabase)
- The project uses **Supabase** as the backend data store.
- SQL migration files (`supabase_migration_*.sql`) define tables for:
  - `connected_accounts`
  - `media_storage`
  - `publish_validation`
- `services/zernioClient.js` creates a Supabase client instance using keys from `config/` and exposes helper methods (`select`, `insert`, `update`).

---



## How the Pieces Fit Together
1. **Request arrives** → Express middleware (e.g., `requireAuth`) validates the session.
2. **Router** directs the request to a controller in `services/`.
3. **Service** interacts with Supabase via `zernioClient.js` and returns JSON data.
4. **EJS view** renders the initial HTML, embedding the appropriate front‑end script.
5. **Front‑end script** may read/write `appState`, make additional `fetch` calls, and update the DOM.
6. **State changes** trigger the `appStateChanged` event, causing UI components (navbar, theme) to re‑render.

---

## Getting Started
```bash
# Clone and install dependencies
git clone https://github.com/vedantghule99/SocialOrbit.git
cd SocialOrbit
npm install

# Set environment variables (copy .env.example -> .env and fill values)
cp .env.example .env

# Run locally
npm run dev   # Starts nodemon on server.js
```
- Open `http://localhost:3000` in a browser.
- The app will automatically hydrate state from `localStorage` and sync with the backend.

---

## Contribution Guidelines
- **JavaScript**: Follow the existing coding style (2‑space indentation, `camelCase` variables, `const`/`let` usage).
- **EJS**: Keep logic minimal; prefer passing computed data from the server.
- **Tests**: Add unit tests under a `tests/` directory using Jest; integrate with the CI pipeline.

---


