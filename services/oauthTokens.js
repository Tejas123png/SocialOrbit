/**
 * OAuth Token Service — Per-user platform token management.
 *
 * STUB — Ready for when you add real OAuth flows for Twitter, LinkedIn, etc.
 *
 * Future schema (Supabase table: user_oauth_tokens):
 * ┌──────────────┬──────────┬──────────────┬───────────────┬────────────┐
 * │ user_id (FK) │ platform │ access_token │ refresh_token │ expires_at │
 * └──────────────┴──────────┴──────────────┴───────────────┴────────────┘
 *
 * RLS policy: auth.uid() = user_id (same pattern as posts table)
 */

async function getUserTokens(supabase, userId) {
  const { data, error } = await supabase
    .from("user_oauth_tokens")
    .select("*")
    .eq("user_id", userId);

  if (error) {
    console.error("[OAUTH] Fetch tokens error:", error.message);
    return { tokens: {}, error };
  }

  // Transform array into an object keyed by platform
  const tokens = {};
  if (data) {
    data.forEach(row => {
      tokens[row.platform] = row;
    });
  }

  return { tokens, error: null };
}

async function upsertToken(supabase, userId, platform, tokenData) {
  const { error } = await supabase
    .from("user_oauth_tokens")
    .upsert({
      user_id: userId,
      platform,
      access_token: tokenData.access_token,
      refresh_token: tokenData.refresh_token,
      expires_at: tokenData.expires_at,
    }, { onConflict: "user_id,platform" });

  if (error) {
    console.error("[OAUTH] Upsert token error:", error.message);
  }

  return { success: !error, error };
}

async function revokeToken(supabase, userId, platform) {
  const { error } = await supabase
    .from("user_oauth_tokens")
    .delete()
    .eq("user_id", userId)
    .eq("platform", platform);

  if (error) {
    console.error("[OAUTH] Revoke token error:", error.message);
  }

  return { success: !error, error };
}

module.exports = {
  getUserTokens,
  upsertToken,
  revokeToken,
};
