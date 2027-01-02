-- ====================================================================
-- My Journey - Migration: Cancelled Subscribers Keep Plus AI Credits
-- Version: 20261205093000
-- NOTE: NOT APPLIED AUTOMATICALLY. This migration must be reviewed and
--       applied manually by the owner before taking effect in Supabase.
-- Description: Updates public.get_or_create_current_period so that
--              cancelled Plus subscriptions retain Plus AI credits
--              while expires_at is in the future, matching client and
--              edge entitlement checks. Preserves grace_period and
--              referral_credits handling without changing any other
--              function, table, security setting, or grant.
-- ====================================================================

CREATE OR REPLACE FUNCTION public.get_or_create_current_period(p_user_id UUID)
RETURNS public.ai_usage_periods
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_start TIMESTAMPTZ;
    v_end TIMESTAMPTZ;
    v_plan TEXT := 'free';
    v_status TEXT := 'active';
    v_expires_at TIMESTAMPTZ;
    v_credit_until TIMESTAMPTZ;
    v_is_plus BOOLEAN := false;
    v_alloc INT := 5;
    v_period public.ai_usage_periods;
BEGIN
    v_start := date_trunc('month', timezone('UTC', now()));
    v_end := v_start + interval '1 month';

    -- Look up billing entitlement
    SELECT plan, status, expires_at INTO v_plan, v_status, v_expires_at
    FROM public.user_entitlements
    WHERE user_id = p_user_id;

    -- Look up referral credits
    SELECT credit_until INTO v_credit_until
    FROM public.referral_credits
    WHERE user_id = p_user_id;

    IF (
        v_plan = 'plus'
        AND (
            v_status = 'active'
            OR v_status = 'grace_period'
            OR (v_status = 'cancelled' AND v_expires_at IS NOT NULL AND v_expires_at > now())
        )
    ) OR (v_credit_until IS NOT NULL AND v_credit_until > now()) THEN
        v_is_plus := true;
        v_alloc := 100;
    ELSE
        v_alloc := 5;
    END IF;

    INSERT INTO public.ai_usage_periods (user_id, period_start, period_end, allocated_credits, used_credits, reserved_credits)
    VALUES (p_user_id, v_start, v_end, v_alloc, 0, 0)
    ON CONFLICT (user_id, period_start)
    DO UPDATE SET
        allocated_credits = CASE
            WHEN v_is_plus THEN GREATEST(public.ai_usage_periods.allocated_credits, 100)
            ELSE public.ai_usage_periods.allocated_credits
        END,
        updated_at = now()
    RETURNING * INTO v_period;

    RETURN v_period;
END;
$$;
