-- One Google Play purchase token hash may belong to only one account.
-- Duplicate rows are not deleted here: dropping one could remove the
-- legitimate owner. This migration fails until duplicates are resolved.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'billing_purchases_purchase_token_hash_key'
      AND conrelid = 'public.billing_purchases'::regclass
  ) THEN
    ALTER TABLE public.billing_purchases
      ADD CONSTRAINT billing_purchases_purchase_token_hash_key
      UNIQUE (purchase_token_hash);
  END IF;
END $$;

-- Equality lookups use the unique index created by the constraint above.
DROP INDEX IF EXISTS public.idx_billing_purchases_token_hash;
