-- ====================================================================
-- My Journey — Migration: Synced course records (student notes)
-- Version: 20261229000000
-- Description: Adds public.courses, the seventh table written by client
--              bidirectional sync (js/auth.js KEY_TO_TABLE). Mirrors the
--              braindump table shape from 20261027122410_content_sync_rls:
--              id, user_id referencing auth.users with ON DELETE CASCADE,
--              the payload columns the client upserts, updated_at, and a
--              deleted tombstone flag. Row Level Security restricts select,
--              insert, update and delete to the owning user.
--
--              NOT APPLIED. This file ships so the decision is the only
--              thing left; it is safe to run twice (idempotent) and it
--              creates a new table without touching any existing one.
--              The client wiring that writes to this table lands in a
--              separate commit and must not ship before this migration is
--              applied: syncBidirectional() fails the whole sync run on a
--              fetch error, so a client that expects the table before it
--              exists breaks every collection, not only courses.
-- ====================================================================

CREATE TABLE IF NOT EXISTS public.courses (
    id TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    name TEXT,
    code TEXT,
    term TEXT,
    year INTEGER,
    color TEXT,
    archived BOOLEAN NOT NULL DEFAULT false,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted BOOLEAN NOT NULL DEFAULT false
);

-- Column repair for a table created by an earlier, partial attempt.
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS user_id UUID;
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS code TEXT;
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS term TEXT;
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS year INTEGER;
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS color TEXT;
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS archived BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
-- Tombstone flag for sync deletes. Row content is not copied anywhere.
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS deleted BOOLEAN NOT NULL DEFAULT false;

DO $$
DECLARE
    fk record;
BEGIN
    FOR fk IN
        SELECT c.conname
        FROM pg_constraint c
        JOIN pg_attribute a
          ON a.attrelid = c.conrelid
         AND a.attnum = ANY (c.conkey)
        WHERE c.conrelid = 'public.courses'::regclass
          AND c.contype = 'f'
          AND a.attname = 'user_id'
          AND c.confdeltype IS DISTINCT FROM 'c'
    LOOP
        EXECUTE format('ALTER TABLE public.courses DROP CONSTRAINT %I', fk.conname);
    END LOOP;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint c
        JOIN pg_attribute a
          ON a.attrelid = c.conrelid
         AND a.attnum = ANY (c.conkey)
        WHERE c.conrelid = 'public.courses'::regclass
          AND c.contype = 'f'
          AND a.attname = 'user_id'
          AND c.confdeltype = 'c'
    ) THEN
        ALTER TABLE public.courses
            ADD CONSTRAINT courses_user_id_fkey
            FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
    END IF;
END $$;

ALTER TABLE public.courses ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE public.courses ALTER COLUMN created_at SET NOT NULL;
ALTER TABLE public.courses ALTER COLUMN updated_at SET DEFAULT now();
ALTER TABLE public.courses ALTER COLUMN updated_at SET NOT NULL;
ALTER TABLE public.courses ALTER COLUMN archived SET DEFAULT false;
ALTER TABLE public.courses ALTER COLUMN archived SET NOT NULL;
ALTER TABLE public.courses ALTER COLUMN deleted SET DEFAULT false;
ALTER TABLE public.courses ALTER COLUMN deleted SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_courses_user_id_updated_at
    ON public.courses (user_id, updated_at);

ALTER TABLE public.courses ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.courses FROM PUBLIC;
REVOKE ALL ON TABLE public.courses FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.courses TO authenticated;

DROP POLICY IF EXISTS "courses_select_own" ON public.courses;
CREATE POLICY "courses_select_own"
    ON public.courses
    FOR SELECT
    TO authenticated
    USING ( (select auth.uid()) = user_id );

DROP POLICY IF EXISTS "courses_insert_own" ON public.courses;
CREATE POLICY "courses_insert_own"
    ON public.courses
    FOR INSERT
    TO authenticated
    WITH CHECK ( (select auth.uid()) = user_id );

DROP POLICY IF EXISTS "courses_update_own" ON public.courses;
CREATE POLICY "courses_update_own"
    ON public.courses
    FOR UPDATE
    TO authenticated
    USING ( (select auth.uid()) = user_id )
    WITH CHECK ( (select auth.uid()) = user_id );

DROP POLICY IF EXISTS "courses_delete_own" ON public.courses;
CREATE POLICY "courses_delete_own"
    ON public.courses
    FOR DELETE
    TO authenticated
    USING ( (select auth.uid()) = user_id );
