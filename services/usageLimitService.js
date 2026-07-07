/**
 * Usage Limit Service — Daily credit management for free-tier users.
 *
 * Business Rules:
 *   - 5 post credits per day
 *   - 3 schedule credits per day
 *   - Credits reset automatically at midnight (server time)
 *
 * This service is the single source of truth for usage limit logic.
 * All route handlers and middleware should use these functions.
 */

const MAX_POST_CREDITS     = 5;
const MAX_SCHEDULE_CREDITS = 3;

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Get today's date as a YYYY-MM-DD string (IST timezone).
 */
function getTodayDate() {
  const now = new Date();
  // IST is UTC + 5:30
  const istOffset = 5.5 * 60 * 60 * 1000;
  const istTime = new Date(now.getTime() + istOffset);
  return istTime.toISOString().split('T')[0]; // YYYY-MM-DD in IST
}

// ─── Core Functions ───────────────────────────────────────────────────────────

/**
 * Ensure a usage_limits row exists for the user. Creates one with full credits
 * if missing. Returns the row.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} supabase
 * @param {string} userId
 * @returns {Promise<{ data: object|null, error: object|null }>}
 */
async function ensureUsageLimitsRow(supabase, userId) {
  // Try to fetch existing row
  const { data: rows, error: fetchError } = await supabase
    .from('usage_limits')
    .select('*')
    .eq('user_id', userId);

  if (fetchError) {
    console.error('[USAGE] DB fetch error:', fetchError.message);
    return { data: null, error: fetchError };
  }

  if (rows && rows.length > 0) {
    return { data: rows[0], error: null };
  }

  // Row missing — create with full credits
  console.log(`[USAGE] No usage_limits row for user ${userId}. Creating one.`);
  const { data: inserted, error: insertError } = await supabase
    .from('usage_limits')
    .insert({
      user_id: userId,
      post_credits: MAX_POST_CREDITS,
      schedule_credits: MAX_SCHEDULE_CREDITS,
      last_reset_date: getTodayDate(),
    })
    .select()
    .single();

  if (insertError) {
    console.error('[USAGE] Failed to create usage_limits row:', insertError.message);
    return { data: null, error: insertError };
  }

  return { data: inserted, error: null };
}

/**
 * Check if a new day has started since the last reset. If so, restore credits
 * to their daily maximums and update last_reset_date.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} supabase
 * @param {string} userId
 * @returns {Promise<{ data: object|null, error: object|null }>}
 */
async function resetCreditsIfNeeded(supabase, userId) {
  const { data: row, error: ensureError } = await ensureUsageLimitsRow(supabase, userId);

  if (ensureError || !row) {
    return { data: null, error: ensureError || new Error('No usage row found') };
  }

  const today = getTodayDate();

  // Compare stored date with today
  if (row.last_reset_date === today) {
    // Same day — no reset needed, just sanitize negatives
    let needsFix = false;
    const updates = {};

    if (row.post_credits < 0) {
      updates.post_credits = 0;
      needsFix = true;
      console.warn(`[USAGE] post_credits was negative (${row.post_credits}) for user ${userId}. Clamped to 0.`);
    }
    if (row.schedule_credits < 0) {
      updates.schedule_credits = 0;
      needsFix = true;
      console.warn(`[USAGE] schedule_credits was negative (${row.schedule_credits}) for user ${userId}. Clamped to 0.`);
    }

    if (needsFix) {
      const { data: fixed, error: fixError } = await supabase
        .from('usage_limits')
        .update(updates)
        .eq('user_id', userId)
        .select()
        .single();

      return { data: fixed || { ...row, ...updates }, error: fixError };
    }

    return { data: row, error: null };
  }

  // New day — reset credits!
  console.log(`[USAGE] New day detected for user ${userId}. Resetting credits (${row.last_reset_date} → ${today}).`);

  const { data: updated, error: updateError } = await supabase
    .from('usage_limits')
    .update({
      post_credits: MAX_POST_CREDITS,
      schedule_credits: MAX_SCHEDULE_CREDITS,
      last_reset_date: today,
    })
    .eq('user_id', userId)
    .select()
    .single();

  if (updateError) {
    console.error('[USAGE] Failed to reset credits:', updateError.message);
    return { data: null, error: updateError };
  }

  return { data: updated, error: null };
}

/**
 * Get current usage limits for a user (with auto-reset if needed).
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} supabase
 * @param {string} userId
 * @returns {Promise<{ postCredits: number, scheduleCredits: number, maxPost: number, maxSchedule: number, error?: string }>}
 */
async function getUsageLimits(supabase, userId) {
  const { data, error } = await resetCreditsIfNeeded(supabase, userId);

  if (error || !data) {
    return {
      postCredits: 0,
      scheduleCredits: 0,
      maxPost: MAX_POST_CREDITS,
      maxSchedule: MAX_SCHEDULE_CREDITS,
      error: error?.message || 'Unable to fetch usage limits',
    };
  }

  return {
    postCredits: data.post_credits,
    scheduleCredits: data.schedule_credits,
    maxPost: MAX_POST_CREDITS,
    maxSchedule: MAX_SCHEDULE_CREDITS,
  };
}

/**
 * Deduct one post credit after a successful post.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} supabase
 * @param {string} userId
 * @returns {Promise<{ success: boolean, remaining: number, error?: string }>}
 */
async function deductPostCredit(supabase, userId) {
  // Fetch current state (already reset if needed)
  const { data, error: fetchError } = await resetCreditsIfNeeded(supabase, userId);

  if (fetchError || !data) {
    return { success: false, remaining: 0, error: 'Unable to verify usage limits.' };
  }

  if (data.post_credits <= 0) {
    return { success: false, remaining: 0, error: 'Daily posting limit reached.' };
  }

  const newCredits = data.post_credits - 1;

  const { error: updateError } = await supabase
    .from('usage_limits')
    .update({ post_credits: newCredits })
    .eq('user_id', userId);

  if (updateError) {
    console.error('[USAGE] Failed to deduct post credit:', updateError.message);
    return { success: false, remaining: data.post_credits, error: 'Database error during credit deduction.' };
  }

  return { success: true, remaining: newCredits };
}

/**
 * Deduct one schedule credit after a successful schedule.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} supabase
 * @param {string} userId
 * @returns {Promise<{ success: boolean, remaining: number, error?: string }>}
 */
async function deductScheduleCredit(supabase, userId) {
  const { data, error: fetchError } = await resetCreditsIfNeeded(supabase, userId);

  if (fetchError || !data) {
    return { success: false, remaining: 0, error: 'Unable to verify usage limits.' };
  }

  if (data.schedule_credits <= 0) {
    return { success: false, remaining: 0, error: 'Daily scheduling limit reached.' };
  }

  const newCredits = data.schedule_credits - 1;

  const { error: updateError } = await supabase
    .from('usage_limits')
    .update({ schedule_credits: newCredits })
    .eq('user_id', userId);

  if (updateError) {
    console.error('[USAGE] Failed to deduct schedule credit:', updateError.message);
    return { success: false, remaining: data.schedule_credits, error: 'Database error during credit deduction.' };
  }

  return { success: true, remaining: newCredits };
}

module.exports = {
  resetCreditsIfNeeded,
  getUsageLimits,
  deductPostCredit,
  deductScheduleCredit,
  MAX_POST_CREDITS,
  MAX_SCHEDULE_CREDITS,
};
