-- ====================================================================
-- My Journey - Migration: record Google Play refund and chargeback events
-- Version: 20261230050000
-- NOTE: NOT APPLIED. Text for the owner to review and apply.
--
-- The RTDN webhook acknowledged every notification that was not a
-- subscriptionNotification, so refunds and chargebacks left no trace at all.
-- A chargeback needs a ReviewRefund call within 24 hours, and Google records
-- only the first call for an order, so the record has to exist before anyone
-- can answer one.
--
-- Nothing in this table changes access. Play's subscription state stays the
-- authority; this is the financial trail.
-- ====================================================================

CREATE TABLE IF NOT EXISTS public.play_refund_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kind TEXT NOT NULL CHECK (kind IN ('voided_purchase', 'pending_refund_review')),
    order_id TEXT NOT NULL,
    user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    purchase_token_hash TEXT,
    pending_refund_token_hash TEXT,
    product_type INT,
    refund_type INT,
    event_time_ms BIGINT,
    message_id TEXT,
    payload_hash TEXT NOT NULL,
    answered_at TIMESTAMPTZ,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Redeliveries of the same notification collapse onto one row. A purchase can be
-- partially refunded more than once, and each of those has a different refund
-- shape, so the hash covers the payload rather than the order.
CREATE UNIQUE INDEX IF NOT EXISTS idx_play_refund_events_payload
    ON public.play_refund_events (payload_hash);

CREATE INDEX IF NOT EXISTS idx_play_refund_events_order
    ON public.play_refund_events (order_id);

CREATE INDEX IF NOT EXISTS idx_play_refund_events_unanswered
    ON public.play_refund_events (received_at)
    WHERE kind = 'pending_refund_review' AND answered_at IS NULL;

ALTER TABLE public.play_refund_events ENABLE ROW LEVEL SECURITY;

-- Service role only. No client reads its own refund history from here.
REVOKE ALL ON TABLE public.play_refund_events FROM anon, authenticated;
GRANT ALL ON TABLE public.play_refund_events TO service_role;
