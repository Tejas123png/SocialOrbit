const { createSupabaseClient } = require("../config/supabaseClient");
const { createClient } = require("@supabase/supabase-js");

/**
 * requireAuth middleware
 * Dual-mode auth: checks Bearer token first, then falls back to cookie session.
 *
 * - API routes (/api/*) or JSON-accepting clients → JSON 401 on failure
 * - Page routes → redirect to /login on failure
 *
 * CRITICAL: The Bearer path injects the token into the Supabase client's
 * Authorization header so that RLS policies (auth.uid()) work correctly.
 */
async function requireAuth(req, res, next) {
  let user = null;
  let supabase = null;

  // ── 1. Bearer token (for API clients / future getlate.dev integration) ──────
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.split(" ")[1];
    try {
      const authClient = createClient(
        process.env.SUPABASE_URL,
        process.env.SUPABASE_ANON_KEY,
        {
          global: {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          },
        }
      );
      const { data, error } = await authClient.auth.getUser(token);
      if (!error && data?.user) {
        user = data.user;
        supabase = authClient;
      }
    } catch (e) {
      // Token validation failed (e.g. malformed JWT)
    }
  }

  // ── 2. Cookie-based session (SSR / EJS page routes) ───────────────────────
  if (!user) {
    try {
      const cookieClient = createSupabaseClient(req, res);
      const { data, error } = await cookieClient.auth.getUser();
      if (!error && data?.user) {
        user = data.user;
        supabase = cookieClient;
      }
    } catch (e) {
      // Cookie validation failed
    }
  }

  // ── 3. Reject unauthenticated requests ────────────────────────────────────
  if (!user) {
    console.warn(`[AUTH] Unauthorized request blocked: ${req.method} ${req.originalUrl}`);
    const isApi =
      req.originalUrl.startsWith("/api/") ||
      req.headers.accept?.includes("application/json");
    if (isApi) {
      return res
        .status(401)
        .json({ success: false, error: "Unauthorized. Valid session or Bearer token required." });
    }
    return res.redirect("/login");
  }

  req.user = user;
  req.supabase = supabase;
  next();
}

/**
 * redirectIfLoggedIn middleware
 * Used on /login and /signup — sends already-authenticated users to dashboard.
 */
async function redirectIfLoggedIn(req, res, next) {
  try {
    const supabase = createSupabaseClient(req, res);
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (!error && user) return res.redirect("/dashboard");
  } catch (e) {
    // Session check failed — let the user through to login/signup
  }
  next();
}

module.exports = { requireAuth, redirectIfLoggedIn };

