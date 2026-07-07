const { createServerClient } = require("@supabase/ssr");

/**
 * Creates a Supabase server client that reads/writes
 * session tokens through HTTP-only cookies on every request.
 *
 * @param {import('express').Request}  req
 * @param {import('express').Response} res
 */
function createSupabaseClient(req, res) {
  return createServerClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          // cookie-parser populates req.cookies for us
          return Object.entries(req.cookies || {}).map(([name, value]) => ({
            name,
            value,
          }));
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            res.cookie(name, value, {
              ...options,
              httpOnly: true,
              sameSite: "lax",
              secure: process.env.NODE_ENV === "production",
            });
          });
        },
      },
    }
  );
}

module.exports = { createSupabaseClient };
