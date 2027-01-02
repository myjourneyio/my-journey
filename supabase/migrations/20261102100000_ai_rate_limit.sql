-- ====================================================================
-- My Journey — Migration: Per-User AI Gateway Rate Limiting
-- Version: 20261102100000
-- Description: Creates the ai_rate_limit_events table and atomic
--              check_ai_rate_limit function to enforce rolling burst
--              rate limits per minute and per hour for managed AI requests.
--              No content columns are stored.
-- ====================================================================

-- 1. Rate Limit Events Table (Rolling Window Event Log)
-- We choose a sliding window event table over a fixed-window counter because:
-- a) It eliminates window boundary spikes (e.g. 10 at 00:59 + 10 at 01:00).
-- b) It tracks exact retry-after seconds based on oldest event in current window.
-- c) It deduplicates idempotent retries without double-counting.
CREATE TABLE IF NOT EXISTS public.ai_rate_limit_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    idempotency_key TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Index for efficient rolling window queries by user
CREATE INDEX IF NOT EXISTS idx_ai_rate_limit_events_user_created
    ON public.ai_rate_limit_events (user_id, created_at DESC);

-- Partial unique index for idempotent repeat lookups
CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_rate_limit_events_user_idempotency
    ON public.ai_rate_limit_events (user_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

-- Enable Row Level Security (RLS)
ALTER TABLE public.ai_rate_limit_events ENABLE ROW LEVEL SECURITY;

-- Revoke all direct client access; table is service_role only
REVOKE ALL ON TABLE public.ai_rate_limit_events FROM anon, authenticated;
GRANT ALL ON TABLE public.ai_rate_limit_events TO service_role;

-- 2. Atomic Rate Limit Verification Function
CREATE OR REPLACE FUNCTION public.check_ai_rate_limit(
    p_user_id UUID,
    p_limit_per_minute INT DEFAULT 10,
    p_limit_per_hour INT DEFAULT 60,
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_now TIMESTAMPTZ := clock_timestamp();
    v_minute_window TIMESTAMPTZ := v_now - interval '1 minute';
    v_hour_window TIMESTAMPTZ := v_now - interval '1 hour';
    v_count_minute INT;
    v_count_hour INT;
    v_oldest_minute TIMESTAMPTZ;
    v_oldest_hour TIMESTAMPTZ;
    v_retry_after INT := 0;
    v_existing_id UUID;
BEGIN
    -- Advisory transaction lock per user_id to ensure atomic check-and-insert
    PERFORM pg_advisory_xact_lock(hashtext('ai_rate_limit_' || p_user_id::text));

    -- Prune rows older than 24 hours to keep the table compact
    DELETE FROM public.ai_rate_limit_events
    WHERE created_at < v_now - interval '24 hours';

    -- Idempotent repeats (same idempotencyKey) do not count as a new attempt
    IF p_idempotency_key IS NOT NULL THEN
        SELECT id INTO v_existing_id
        FROM public.ai_rate_limit_events
        WHERE user_id = p_user_id
          AND idempotency_key = p_idempotency_key;

        IF FOUND THEN
            RETURN jsonb_build_object(
                'allowed', true,
                'retry_after_seconds', 0,
                'limit_per_minute', p_limit_per_minute,
                'limit_per_hour', p_limit_per_hour,
                'idempotent', true
            );
        END IF;
    END IF;

    -- Count attempts in the last 1 minute
    SELECT count(*), min(created_at)
    INTO v_count_minute, v_oldest_minute
    FROM public.ai_rate_limit_events
    WHERE user_id = p_user_id
      AND created_at >= v_minute_window;

    IF v_count_minute >= p_limit_per_minute THEN
        v_retry_after := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_oldest_minute + interval '1 minute' - v_now)))::INT);
        RETURN jsonb_build_object(
            'allowed', false,
            'retry_after_seconds', v_retry_after,
            'limit_per_minute', p_limit_per_minute,
            'limit_per_hour', p_limit_per_hour
        );
    END IF;

    -- Count attempts in the last 1 hour
    SELECT count(*), min(created_at)
    INTO v_count_hour, v_oldest_hour
    FROM public.ai_rate_limit_events
    WHERE user_id = p_user_id
      AND created_at >= v_hour_window;

    IF v_count_hour >= p_limit_per_hour THEN
        v_retry_after := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_oldest_hour + interval '1 hour' - v_now)))::INT);
        RETURN jsonb_build_object(
            'allowed', false,
            'retry_after_seconds', v_retry_after,
            'limit_per_minute', p_limit_per_minute,
            'limit_per_hour', p_limit_per_hour
        );
    END IF;

    -- Atomically record this attempt
    INSERT INTO public.ai_rate_limit_events (user_id, idempotency_key, created_at)
    VALUES (p_user_id, p_idempotency_key, v_now);

    RETURN jsonb_build_object(
        'allowed', true,
        'retry_after_seconds', 0,
        'limit_per_minute', p_limit_per_minute,
        'limit_per_hour', p_limit_per_hour
    );
END;
$$;

-- Only service_role can execute rate limit checks
REVOKE ALL ON FUNCTION public.check_ai_rate_limit(UUID, INT, INT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_ai_rate_limit(UUID, INT, INT, TEXT) TO service_role;
