-- Migration: Add checklist support and folder column to braindump
-- Applied before deployment to maintain backward compatibility

ALTER TABLE public.braindump ADD COLUMN IF NOT EXISTS type TEXT;
ALTER TABLE public.braindump ADD COLUMN IF NOT EXISTS items JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.braindump ADD COLUMN IF NOT EXISTS folder TEXT;
