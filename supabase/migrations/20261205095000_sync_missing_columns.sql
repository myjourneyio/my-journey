-- ====================================================================
-- My Journey - Migration: Record and Add Missing Content Sync Columns
-- Version: 20261205095000
-- NOTE: Not applied automatically. The owner applies this manually.
-- Description: Records public.goals.pitfalls (stored as plain text in
--              js/goals.js, js/quick-capture.js, and js/search.js) and
--              adds missing columns for habit challenge fields and
--              braindump keep_as_note. Client sync whitelisting for
--              challenge and keepAsNote fields happens in a follow-up PR
--              after this migration is applied.
-- ====================================================================

-- Live column already exists; the app stores pitfalls as a string (TEXT).
ALTER TABLE public.goals ADD COLUMN IF NOT EXISTS pitfalls TEXT;

-- Habit challenge fields (not whitelisted in TABLE_COLUMNS.habits until applied)
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS is_challenge BOOLEAN;
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS partner TEXT;
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS challenge_days INT;

-- Brain dump note conversion flag (not whitelisted in TABLE_COLUMNS.braindump until applied)
ALTER TABLE public.braindump ADD COLUMN IF NOT EXISTS keep_as_note BOOLEAN;
