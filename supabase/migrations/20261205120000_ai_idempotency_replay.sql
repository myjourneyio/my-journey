-- ====================================================================
-- My Journey - Migration: Harden AI Idempotency & Prevent Free Replays
-- Version: 20261205120000
-- NOTE: NOT APPLIED AUTOMATICALLY. This migration must be reviewed and
--       applied manually by the owner before taking effect in Supabase.
-- Description: Binds AI idempotency keys to user_id and a SHA-256 request
--              hash (content-free), expires keys after 24 hours, enforces
--              a unique partial index on (user_id, idempotency_key), and
--              updates public.reserve_ai_credits so replays after
--              reserved/refunded/failed states never trigger a free
--              provider call.
-- ====================================================================

-- 1. Add content-free request binding and expiry columns to ai_usage_ledger
ALTER TABLE public.ai_usage_ledger
    ADD COLUMN IF NOT EXISTS request_hash TEXT,
    ADD COLUMN IF NOT EXISTS idempotency_expires_at TIMESTAMPTZ;

-- 2. Backfill expiry window for existing keyed ledger rows before indexing
UPDATE public.ai_usage_ledger
SET idempotency_expires_at = created_at + interval '24 hours'
WHERE idempotency_key IS NOT NULL
  AND idempotency_expires_at IS NULL;

-- 3. Retire historical duplicate idempotency_keys (keeping the latest audit row keyed)
--    so creating the unique partial index succeeds idempotently on existing data.
WITH ranked_keys AS (
    SELECT id,
           ROW_NUMBER() OVER (
               PARTITION BY user_id, idempotency_key
               ORDER BY created_at DESC, id DESC
           ) AS row_num
    FROM public.ai_usage_ledger
    WHERE idempotency_key IS NOT NULL
)
UPDATE public.ai_usage_ledger AS ledger
SET idempotency_key = NULL
FROM ranked_keys
WHERE ledger.id = ranked_keys.id
  AND ranked_keys.row_num > 1;

-- 4. Enforce uniqueness for active idempotency keys per user
DROP INDEX IF EXISTS public.idx_ai_usage_ledger_idempotency;
CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_usage_ledger_user_idempotency_key
    ON public.ai_usage_ledger (user_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

-- 5. Drop legacy 6-argument overload so all callers go through request-hash enforcement
DROP FUNCTION IF EXISTS public.reserve_ai_credits(UUID, INT, TEXT, TEXT, TEXT, TEXT);

-- 6. Hardened Atomic Credit Reservation with Request Binding & Expiry
CREATE OR REPLACE FUNCTION public.reserve_ai_credits(
    p_user_id UUID,
    p_credits INT,
    p_request_id TEXT,
    p_operation TEXT,
    p_model TEXT,
    p_idempotency_key TEXT DEFAULT NULL,
    p_request_hash TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_now TIMESTAMPTZ := clock_timestamp();
    v_period public.ai_usage_periods;
    v_available INT;
    v_existing_ledger public.ai_usage_ledger;
    v_key TEXT := NULLIF(btrim(p_idempotency_key), '');
    v_hash TEXT := NULLIF(btrim(p_request_hash), '');
    v_expires_at TIMESTAMPTZ;
BEGIN
    -- 1. Idempotency check with per-key advisory lock, request hash binding, and 24h expiry
    IF v_key IS NOT NULL THEN
        IF v_hash IS NULL THEN
            RETURN jsonb_build_object(
                'success', false,
                'idempotency_enforced', true,
                'reason', 'missing_request_hash'
            );
        END IF;

        PERFORM pg_advisory_xact_lock(
            hashtext('ai_reserve_' || p_user_id::text || ':' || v_key)
        );

        SELECT * INTO v_existing_ledger
        FROM public.ai_usage_ledger
        WHERE user_id = p_user_id
          AND idempotency_key = v_key
        FOR UPDATE;

        IF FOUND THEN
            v_expires_at := COALESCE(
                v_existing_ledger.idempotency_expires_at,
                v_existing_ledger.created_at + interval '24 hours'
            );

            IF v_expires_at <= v_now THEN
                -- Key has expired: clear key pointer from historical audit row so a
                -- fresh reservation and charge proceed for this new request.
                UPDATE public.ai_usage_ledger
                SET idempotency_key = NULL
                WHERE id = v_existing_ledger.id;
            ELSE
                IF v_existing_ledger.request_hash IS DISTINCT FROM v_hash THEN
                    RETURN jsonb_build_object(
                        'success', false,
                        'idempotent', true,
                        'idempotency_enforced', true,
                        'reason', 'idempotency_conflict',
                        'request_id', v_existing_ledger.request_id,
                        'status', v_existing_ledger.status
                    );
                END IF;

                IF v_existing_ledger.status = 'success' THEN
                    RETURN jsonb_build_object(
                        'success', true,
                        'idempotent', true,
                        'idempotency_enforced', true,
                        'request_id', v_existing_ledger.request_id,
                        'status', 'success',
                        'credits_deducted', v_existing_ledger.credits_deducted
                    );
                END IF;

                IF v_existing_ledger.status = 'reserved' THEN
                    RETURN jsonb_build_object(
                        'success', false,
                        'idempotent', true,
                        'idempotency_enforced', true,
                        'reason', 'request_in_progress',
                        'request_id', v_existing_ledger.request_id,
                        'status', 'reserved'
                    );
                END IF;

                -- refunded or failed: do not allow free replay without a new charge/key
                RETURN jsonb_build_object(
                    'success', false,
                    'idempotent', true,
                    'idempotency_enforced', true,
                    'reason', 'idempotency_replay_rejected',
                    'request_id', v_existing_ledger.request_id,
                    'status', v_existing_ledger.status
                );
            END IF;
        END IF;
    END IF;

    -- 2. Obtain / lock the user's current period row
    PERFORM public.get_or_create_current_period(p_user_id);

    SELECT * INTO v_period
    FROM public.ai_usage_periods
    WHERE user_id = p_user_id
      AND period_start = date_trunc('month', timezone('UTC', now()))
    FOR UPDATE;

    v_available := v_period.allocated_credits - (v_period.used_credits + v_period.reserved_credits);

    -- 3. Check quota sufficiency
    IF v_available < p_credits THEN
        RETURN jsonb_build_object(
            'success', false,
            'idempotency_enforced', true,
            'reason', 'quota_exceeded',
            'available_credits', GREATEST(v_available, 0),
            'required_credits', p_credits,
            'period_end', v_period.period_end
        );
    END IF;

    -- 4. Atomically reserve credits
    UPDATE public.ai_usage_periods
    SET reserved_credits = reserved_credits + p_credits,
        updated_at = now()
    WHERE id = v_period.id;

    -- 5. Record reservation in content-free ledger (hash only, 24h key expiry)
    INSERT INTO public.ai_usage_ledger (
        user_id,
        request_id,
        idempotency_key,
        request_hash,
        idempotency_expires_at,
        operation,
        model,
        credits_deducted,
        status
    ) VALUES (
        p_user_id,
        p_request_id,
        v_key,
        v_hash,
        CASE WHEN v_key IS NOT NULL THEN v_now + interval '24 hours' ELSE NULL END,
        p_operation,
        p_model,
        p_credits,
        'reserved'
    );

    RETURN jsonb_build_object(
        'success', true,
        'idempotent', false,
        'idempotency_enforced', true,
        'request_id', p_request_id,
        'reserved_credits', p_credits,
        'available_credits', v_available - p_credits,
        'period_end', v_period.period_end
    );
END;
$$;

-- Restrict execution to service_role only
REVOKE ALL ON FUNCTION public.reserve_ai_credits(UUID, INT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_ai_credits(UUID, INT, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
