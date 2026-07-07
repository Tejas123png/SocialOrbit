-- ═══════════════════════════════════════════════════════════════════════════════
-- SocialOrbit — Daily Usage Limits
-- 
-- Free-tier credit system: 5 posts / 3 schedules per day, midnight reset.
-- ═══════════════════════════════════════════════════════════════════════════════

-- 1. Create the usage_limits table
CREATE TABLE IF NOT EXISTS usage_limits (
    id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    post_credits    integer     NOT NULL DEFAULT 5,
    schedule_credits integer    NOT NULL DEFAULT 3,
    last_reset_date date        NOT NULL DEFAULT current_date,
    created_at      timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT usage_limits_user_unique UNIQUE (user_id),
    CONSTRAINT post_credits_non_negative CHECK (post_credits >= 0),
    CONSTRAINT schedule_credits_non_negative CHECK (schedule_credits >= 0)
);

-- 2. Index for fast user lookups
CREATE INDEX IF NOT EXISTS idx_usage_limits_user_id ON usage_limits(user_id);

-- 3. RLS — only the owning user can read/write their own row
ALTER TABLE usage_limits ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own usage limits"
    ON usage_limits FOR SELECT
    USING (auth.uid() = user_id);

CREATE POLICY "Users can update own usage limits"
    ON usage_limits FOR UPDATE
    USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own usage limits"
    ON usage_limits FOR INSERT
    WITH CHECK (auth.uid() = user_id);

-- 4. Service-role policy (for server-side operations like scheduler)
--    The service_role key bypasses RLS by default, so no extra policy needed.

-- 5. Auto-insert usage_limits row for every new user signup
--    Uses a trigger on auth.users to create the row automatically.
CREATE OR REPLACE FUNCTION public.handle_new_user_usage_limits()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.usage_limits (user_id, post_credits, schedule_credits, last_reset_date)
    VALUES (NEW.id, 5, 3, current_date)
    ON CONFLICT (user_id) DO NOTHING;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Drop if exists to make migration idempotent
DROP TRIGGER IF EXISTS on_auth_user_created_usage_limits ON auth.users;

CREATE TRIGGER on_auth_user_created_usage_limits
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_new_user_usage_limits();

-- 6. Backfill: create usage_limits rows for any existing users who don't have one
INSERT INTO usage_limits (user_id, post_credits, schedule_credits, last_reset_date)
SELECT id, 5, 3, current_date
FROM auth.users
WHERE id NOT IN (SELECT user_id FROM usage_limits)
ON CONFLICT (user_id) DO NOTHING;
