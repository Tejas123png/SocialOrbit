/**
 * Usage Limit Middleware — Blocks requests when daily credits are exhausted.
 *
 * Two middlewares:
 *   checkPostCredits    — gates immediate publish actions
 *   checkScheduleCredits — gates scheduling actions
 *
 * Both auto-reset credits if a new day has started before checking.
 */

const { resetCreditsIfNeeded } = require('../services/usageLimitService');

/**
 * Middleware: block the request if the user has no remaining post credits.
 */
async function checkPostCredits(req, res, next) {
  try {
    const userId = req.user.id;
    const { data, error } = await resetCreditsIfNeeded(req.supabase, userId);

    if (error || !data) {
      console.error('[USAGE_MW] Failed to check post credits:', error?.message);
      return res.status(500).json({
        success: false,
        error: 'Unable to verify usage limits. Please try again later.',
      });
    }

    if (data.post_credits <= 0) {
      return res.status(429).json({
        success: false,
        error: 'Daily posting limit reached. Credits will refresh at midnight.',
      });
    }

    // Attach usage data to request for downstream use
    req.usageLimits = data;
    next();
  } catch (err) {
    console.error('[USAGE_MW] Unexpected error in checkPostCredits:', err.message);
    return res.status(500).json({
      success: false,
      error: 'Unable to verify usage limits. Please try again later.',
    });
  }
}

/**
 * Middleware: block the request if the user has no remaining schedule credits.
 */
async function checkScheduleCredits(req, res, next) {
  try {
    const userId = req.user.id;
    const { data, error } = await resetCreditsIfNeeded(req.supabase, userId);

    if (error || !data) {
      console.error('[USAGE_MW] Failed to check schedule credits:', error?.message);
      return res.status(500).json({
        success: false,
        error: 'Unable to verify usage limits. Please try again later.',
      });
    }

    if (data.schedule_credits <= 0) {
      return res.status(429).json({
        success: false,
        error: 'Daily scheduling limit reached. Credits will refresh at midnight.',
      });
    }

    req.usageLimits = data;
    next();
  } catch (err) {
    console.error('[USAGE_MW] Unexpected error in checkScheduleCredits:', err.message);
    return res.status(500).json({
      success: false,
      error: 'Unable to verify usage limits. Please try again later.',
    });
  }
}

module.exports = { checkPostCredits, checkScheduleCredits };
