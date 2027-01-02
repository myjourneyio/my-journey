-- ====================================================================
-- My Journey — Migration: Synced content tables
-- Version: 20261027122410
-- Description: Ensures the six tables written by client bidirectional
--              sync exist (js/auth.js KEY_TO_TABLE, iterated by
--              syncBidirectional; local keys from js/storage.js KEYS).
--              Each table has id, user_id referencing auth.users with
--              ON DELETE CASCADE, the payload columns the client
--              upserts, updated_at, and a deleted tombstone flag.
--              Row Level Security restricts select, insert, update,
--              and delete to the owning user. Idempotent.
--              Does not copy row content into any log.
-- ====================================================================

-- ====================================================================
-- Temporary helper to convert legacy text timestamps to timestamptz.
-- Handles null/empty, epoch milliseconds, and ISO 8601 strings.
-- Dropped at the end of this migration.
-- ====================================================================

CREATE OR REPLACE FUNCTION public.mj_text_to_timestamptz(t text)
RETURNS timestamptz
LANGUAGE plpgsql
AS $$
BEGIN
    IF t IS NULL OR trim(t) = '' THEN
        RETURN NULL;
    END IF;

    IF t ~ '^\d+$' THEN
        RETURN to_timestamp(t::bigint / 1000.0);
    END IF;

    RETURN t::timestamptz;
EXCEPTION WHEN others THEN
    RETURN NULL;
END;
$$;

-- ==== table: braindump ====

CREATE TABLE IF NOT EXISTS public.braindump (
    id TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    title TEXT,
    text TEXT,
    color TEXT,
    pinned BOOLEAN NOT NULL DEFAULT false,
    archived BOOLEAN NOT NULL DEFAULT false,
    tags JSONB NOT NULL DEFAULT '[]'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted BOOLEAN NOT NULL DEFAULT false
);

ALTER TABLE public.braindump ADD COLUMN IF NOT EXISTS user_id UUID;
ALTER TABLE public.braindump ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.braindump ADD COLUMN IF NOT EXISTS title TEXT;
ALTER TABLE public.braindump ADD COLUMN IF NOT EXISTS text TEXT;
ALTER TABLE public.braindump ADD COLUMN IF NOT EXISTS color TEXT;
ALTER TABLE public.braindump ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.braindump ADD COLUMN IF NOT EXISTS archived BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.braindump ADD COLUMN IF NOT EXISTS tags JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.braindump ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
-- Tombstone flag for sync deletes. Row content is not copied anywhere.
ALTER TABLE public.braindump ADD COLUMN IF NOT EXISTS deleted BOOLEAN NOT NULL DEFAULT false;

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
        WHERE c.conrelid = 'public.braindump'::regclass
          AND c.contype = 'f'
          AND a.attname = 'user_id'
          AND c.confdeltype IS DISTINCT FROM 'c'
    LOOP
        EXECUTE format('ALTER TABLE public.braindump DROP CONSTRAINT %I', fk.conname);
    END LOOP;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint c
        JOIN pg_attribute a
          ON a.attrelid = c.conrelid
         AND a.attnum = ANY (c.conkey)
        WHERE c.conrelid = 'public.braindump'::regclass
          AND c.contype = 'f'
          AND a.attname = 'user_id'
          AND c.confdeltype = 'c'
    ) THEN
        ALTER TABLE public.braindump
            ADD CONSTRAINT braindump_user_id_fkey
            FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint c
        JOIN pg_attribute a
          ON a.attrelid = c.conrelid
         AND a.attnum = ANY (c.conkey)
        WHERE c.conrelid = 'public.braindump'::regclass
          AND c.contype IN ('p', 'u')
          AND a.attname = 'id'
          AND array_length(c.conkey, 1) = 1
    ) THEN
        ALTER TABLE public.braindump
            ADD CONSTRAINT braindump_id_key UNIQUE (id);
    END IF;
END $$;

-- Convert legacy text timestamps to timestamptz before backfill and NOT NULL enforcement.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'braindump'
          AND column_name = 'created_at'
          AND data_type = 'text'
    ) THEN
        ALTER TABLE public.braindump ALTER COLUMN created_at DROP DEFAULT;
        ALTER TABLE public.braindump
            ALTER COLUMN created_at TYPE timestamptz
            USING public.mj_text_to_timestamptz(created_at);
    END IF;

    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'braindump'
          AND column_name = 'updated_at'
          AND data_type = 'text'
    ) THEN
        ALTER TABLE public.braindump ALTER COLUMN updated_at DROP DEFAULT;
        ALTER TABLE public.braindump
            ALTER COLUMN updated_at TYPE timestamptz
            USING public.mj_text_to_timestamptz(updated_at);
    END IF;
END $$;

UPDATE public.braindump
SET created_at = now()
WHERE created_at IS NULL;

UPDATE public.braindump
SET updated_at = COALESCE(created_at, now())
WHERE updated_at IS NULL;

UPDATE public.braindump
SET deleted = false
WHERE deleted IS NULL;

-- Rows with a null user_id cannot be owned. Assign or remove them before this step.
ALTER TABLE public.braindump ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE public.braindump ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE public.braindump ALTER COLUMN created_at SET NOT NULL;
ALTER TABLE public.braindump ALTER COLUMN updated_at SET DEFAULT now();
ALTER TABLE public.braindump ALTER COLUMN updated_at SET NOT NULL;
ALTER TABLE public.braindump ALTER COLUMN deleted SET DEFAULT false;
ALTER TABLE public.braindump ALTER COLUMN deleted SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_braindump_user_id_updated_at
    ON public.braindump (user_id, updated_at);

ALTER TABLE public.braindump ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.braindump FROM PUBLIC;
REVOKE ALL ON TABLE public.braindump FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.braindump TO authenticated;

DO $$
DECLARE
    pol record;
BEGIN
    FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'braindump'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.braindump', pol.policyname);
    END LOOP;
END $$;

DROP POLICY IF EXISTS "braindump_select_own" ON public.braindump;
CREATE POLICY "braindump_select_own"
    ON public.braindump
    FOR SELECT
    TO authenticated
    USING ( (select auth.uid()) = user_id );

DROP POLICY IF EXISTS "braindump_insert_own" ON public.braindump;
CREATE POLICY "braindump_insert_own"
    ON public.braindump
    FOR INSERT
    TO authenticated
    WITH CHECK ( (select auth.uid()) = user_id );

DROP POLICY IF EXISTS "braindump_update_own" ON public.braindump;
CREATE POLICY "braindump_update_own"
    ON public.braindump
    FOR UPDATE
    TO authenticated
    USING ( (select auth.uid()) = user_id )
    WITH CHECK ( (select auth.uid()) = user_id );

DROP POLICY IF EXISTS "braindump_delete_own" ON public.braindump;
CREATE POLICY "braindump_delete_own"
    ON public.braindump
    FOR DELETE
    TO authenticated
    USING ( (select auth.uid()) = user_id );

-- ==== table: goals ====

CREATE TABLE IF NOT EXISTS public.goals (
    id TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    title TEXT,
    description TEXT,
    tags JSONB NOT NULL DEFAULT '[]'::jsonb,
    status TEXT,
    category TEXT,
    deadline TEXT,
    milestones JSONB NOT NULL DEFAULT '[]'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted BOOLEAN NOT NULL DEFAULT false
);

ALTER TABLE public.goals ADD COLUMN IF NOT EXISTS user_id UUID;
ALTER TABLE public.goals ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.goals ADD COLUMN IF NOT EXISTS title TEXT;
ALTER TABLE public.goals ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE public.goals ADD COLUMN IF NOT EXISTS tags JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.goals ADD COLUMN IF NOT EXISTS status TEXT;
ALTER TABLE public.goals ADD COLUMN IF NOT EXISTS category TEXT;
ALTER TABLE public.goals ADD COLUMN IF NOT EXISTS deadline TEXT;
ALTER TABLE public.goals ADD COLUMN IF NOT EXISTS milestones JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.goals ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
-- Tombstone flag for sync deletes. Row content is not copied anywhere.
ALTER TABLE public.goals ADD COLUMN IF NOT EXISTS deleted BOOLEAN NOT NULL DEFAULT false;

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
        WHERE c.conrelid = 'public.goals'::regclass
          AND c.contype = 'f'
          AND a.attname = 'user_id'
          AND c.confdeltype IS DISTINCT FROM 'c'
    LOOP
        EXECUTE format('ALTER TABLE public.goals DROP CONSTRAINT %I', fk.conname);
    END LOOP;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint c
        JOIN pg_attribute a
          ON a.attrelid = c.conrelid
         AND a.attnum = ANY (c.conkey)
        WHERE c.conrelid = 'public.goals'::regclass
          AND c.contype = 'f'
          AND a.attname = 'user_id'
          AND c.confdeltype = 'c'
    ) THEN
        ALTER TABLE public.goals
            ADD CONSTRAINT goals_user_id_fkey
            FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint c
        JOIN pg_attribute a
          ON a.attrelid = c.conrelid
         AND a.attnum = ANY (c.conkey)
        WHERE c.conrelid = 'public.goals'::regclass
          AND c.contype IN ('p', 'u')
          AND a.attname = 'id'
          AND array_length(c.conkey, 1) = 1
    ) THEN
        ALTER TABLE public.goals
            ADD CONSTRAINT goals_id_key UNIQUE (id);
    END IF;
END $$;

-- Convert legacy text timestamps to timestamptz before backfill and NOT NULL enforcement.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'goals'
          AND column_name = 'created_at'
          AND data_type = 'text'
    ) THEN
        ALTER TABLE public.goals ALTER COLUMN created_at DROP DEFAULT;
        ALTER TABLE public.goals
            ALTER COLUMN created_at TYPE timestamptz
            USING public.mj_text_to_timestamptz(created_at);
    END IF;

    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'goals'
          AND column_name = 'updated_at'
          AND data_type = 'text'
    ) THEN
        ALTER TABLE public.goals ALTER COLUMN updated_at DROP DEFAULT;
        ALTER TABLE public.goals
            ALTER COLUMN updated_at TYPE timestamptz
            USING public.mj_text_to_timestamptz(updated_at);
    END IF;
END $$;

UPDATE public.goals
SET created_at = now()
WHERE created_at IS NULL;

UPDATE public.goals
SET updated_at = COALESCE(created_at, now())
WHERE updated_at IS NULL;

UPDATE public.goals
SET deleted = false
WHERE deleted IS NULL;

-- Rows with a null user_id cannot be owned. Assign or remove them before this step.
ALTER TABLE public.goals ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE public.goals ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE public.goals ALTER COLUMN created_at SET NOT NULL;
ALTER TABLE public.goals ALTER COLUMN updated_at SET DEFAULT now();
ALTER TABLE public.goals ALTER COLUMN updated_at SET NOT NULL;
ALTER TABLE public.goals ALTER COLUMN deleted SET DEFAULT false;
ALTER TABLE public.goals ALTER COLUMN deleted SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_goals_user_id_updated_at
    ON public.goals (user_id, updated_at);

ALTER TABLE public.goals ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.goals FROM PUBLIC;
REVOKE ALL ON TABLE public.goals FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.goals TO authenticated;

DO $$
DECLARE
    pol record;
BEGIN
    FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'goals'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.goals', pol.policyname);
    END LOOP;
END $$;

DROP POLICY IF EXISTS "goals_select_own" ON public.goals;
CREATE POLICY "goals_select_own"
    ON public.goals
    FOR SELECT
    TO authenticated
    USING ( (select auth.uid()) = user_id );

DROP POLICY IF EXISTS "goals_insert_own" ON public.goals;
CREATE POLICY "goals_insert_own"
    ON public.goals
    FOR INSERT
    TO authenticated
    WITH CHECK ( (select auth.uid()) = user_id );

DROP POLICY IF EXISTS "goals_update_own" ON public.goals;
CREATE POLICY "goals_update_own"
    ON public.goals
    FOR UPDATE
    TO authenticated
    USING ( (select auth.uid()) = user_id )
    WITH CHECK ( (select auth.uid()) = user_id );

DROP POLICY IF EXISTS "goals_delete_own" ON public.goals;
CREATE POLICY "goals_delete_own"
    ON public.goals
    FOR DELETE
    TO authenticated
    USING ( (select auth.uid()) = user_id );

-- ==== table: tasks ====

CREATE TABLE IF NOT EXISTS public.tasks (
    id TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    title TEXT,
    description TEXT,
    tags JSONB NOT NULL DEFAULT '[]'::jsonb,
    due_date TEXT,
    status TEXT,
    priority TEXT,
    category TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted BOOLEAN NOT NULL DEFAULT false
);

ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS user_id UUID;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS title TEXT;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS tags JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS due_date TEXT;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS status TEXT;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS priority TEXT;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS category TEXT;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
-- Tombstone flag for sync deletes. Row content is not copied anywhere.
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS deleted BOOLEAN NOT NULL DEFAULT false;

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
        WHERE c.conrelid = 'public.tasks'::regclass
          AND c.contype = 'f'
          AND a.attname = 'user_id'
          AND c.confdeltype IS DISTINCT FROM 'c'
    LOOP
        EXECUTE format('ALTER TABLE public.tasks DROP CONSTRAINT %I', fk.conname);
    END LOOP;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint c
        JOIN pg_attribute a
          ON a.attrelid = c.conrelid
         AND a.attnum = ANY (c.conkey)
        WHERE c.conrelid = 'public.tasks'::regclass
          AND c.contype = 'f'
          AND a.attname = 'user_id'
          AND c.confdeltype = 'c'
    ) THEN
        ALTER TABLE public.tasks
            ADD CONSTRAINT tasks_user_id_fkey
            FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint c
        JOIN pg_attribute a
          ON a.attrelid = c.conrelid
         AND a.attnum = ANY (c.conkey)
        WHERE c.conrelid = 'public.tasks'::regclass
          AND c.contype IN ('p', 'u')
          AND a.attname = 'id'
          AND array_length(c.conkey, 1) = 1
    ) THEN
        ALTER TABLE public.tasks
            ADD CONSTRAINT tasks_id_key UNIQUE (id);
    END IF;
END $$;

-- Convert legacy text timestamps to timestamptz before backfill and NOT NULL enforcement.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'tasks'
          AND column_name = 'created_at'
          AND data_type = 'text'
    ) THEN
        ALTER TABLE public.tasks ALTER COLUMN created_at DROP DEFAULT;
        ALTER TABLE public.tasks
            ALTER COLUMN created_at TYPE timestamptz
            USING public.mj_text_to_timestamptz(created_at);
    END IF;

    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'tasks'
          AND column_name = 'updated_at'
          AND data_type = 'text'
    ) THEN
        ALTER TABLE public.tasks ALTER COLUMN updated_at DROP DEFAULT;
        ALTER TABLE public.tasks
            ALTER COLUMN updated_at TYPE timestamptz
            USING public.mj_text_to_timestamptz(updated_at);
    END IF;
END $$;

UPDATE public.tasks
SET created_at = now()
WHERE created_at IS NULL;

UPDATE public.tasks
SET updated_at = COALESCE(created_at, now())
WHERE updated_at IS NULL;

UPDATE public.tasks
SET deleted = false
WHERE deleted IS NULL;

-- Rows with a null user_id cannot be owned. Assign or remove them before this step.
ALTER TABLE public.tasks ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE public.tasks ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE public.tasks ALTER COLUMN created_at SET NOT NULL;
ALTER TABLE public.tasks ALTER COLUMN updated_at SET DEFAULT now();
ALTER TABLE public.tasks ALTER COLUMN updated_at SET NOT NULL;
ALTER TABLE public.tasks ALTER COLUMN deleted SET DEFAULT false;
ALTER TABLE public.tasks ALTER COLUMN deleted SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tasks_user_id_updated_at
    ON public.tasks (user_id, updated_at);

ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.tasks FROM PUBLIC;
REVOKE ALL ON TABLE public.tasks FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tasks TO authenticated;

DO $$
DECLARE
    pol record;
BEGIN
    FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'tasks'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.tasks', pol.policyname);
    END LOOP;
END $$;

DROP POLICY IF EXISTS "tasks_select_own" ON public.tasks;
CREATE POLICY "tasks_select_own"
    ON public.tasks
    FOR SELECT
    TO authenticated
    USING ( (select auth.uid()) = user_id );

DROP POLICY IF EXISTS "tasks_insert_own" ON public.tasks;
CREATE POLICY "tasks_insert_own"
    ON public.tasks
    FOR INSERT
    TO authenticated
    WITH CHECK ( (select auth.uid()) = user_id );

DROP POLICY IF EXISTS "tasks_update_own" ON public.tasks;
CREATE POLICY "tasks_update_own"
    ON public.tasks
    FOR UPDATE
    TO authenticated
    USING ( (select auth.uid()) = user_id )
    WITH CHECK ( (select auth.uid()) = user_id );

DROP POLICY IF EXISTS "tasks_delete_own" ON public.tasks;
CREATE POLICY "tasks_delete_own"
    ON public.tasks
    FOR DELETE
    TO authenticated
    USING ( (select auth.uid()) = user_id );

-- ==== table: events ====

CREATE TABLE IF NOT EXISTS public.events (
    id TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    title TEXT,
    notes TEXT,
    color TEXT,
    date TEXT,
    type TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted BOOLEAN NOT NULL DEFAULT false
);

ALTER TABLE public.events ADD COLUMN IF NOT EXISTS user_id UUID;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS title TEXT;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS color TEXT;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS date TEXT;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS type TEXT;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
-- Tombstone flag for sync deletes. Row content is not copied anywhere.
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS deleted BOOLEAN NOT NULL DEFAULT false;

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
        WHERE c.conrelid = 'public.events'::regclass
          AND c.contype = 'f'
          AND a.attname = 'user_id'
          AND c.confdeltype IS DISTINCT FROM 'c'
    LOOP
        EXECUTE format('ALTER TABLE public.events DROP CONSTRAINT %I', fk.conname);
    END LOOP;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint c
        JOIN pg_attribute a
          ON a.attrelid = c.conrelid
         AND a.attnum = ANY (c.conkey)
        WHERE c.conrelid = 'public.events'::regclass
          AND c.contype = 'f'
          AND a.attname = 'user_id'
          AND c.confdeltype = 'c'
    ) THEN
        ALTER TABLE public.events
            ADD CONSTRAINT events_user_id_fkey
            FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint c
        JOIN pg_attribute a
          ON a.attrelid = c.conrelid
         AND a.attnum = ANY (c.conkey)
        WHERE c.conrelid = 'public.events'::regclass
          AND c.contype IN ('p', 'u')
          AND a.attname = 'id'
          AND array_length(c.conkey, 1) = 1
    ) THEN
        ALTER TABLE public.events
            ADD CONSTRAINT events_id_key UNIQUE (id);
    END IF;
END $$;

-- Convert legacy text timestamps to timestamptz before backfill and NOT NULL enforcement.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'events'
          AND column_name = 'created_at'
          AND data_type = 'text'
    ) THEN
        ALTER TABLE public.events ALTER COLUMN created_at DROP DEFAULT;
        ALTER TABLE public.events
            ALTER COLUMN created_at TYPE timestamptz
            USING public.mj_text_to_timestamptz(created_at);
    END IF;

    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'events'
          AND column_name = 'updated_at'
          AND data_type = 'text'
    ) THEN
        ALTER TABLE public.events ALTER COLUMN updated_at DROP DEFAULT;
        ALTER TABLE public.events
            ALTER COLUMN updated_at TYPE timestamptz
            USING public.mj_text_to_timestamptz(updated_at);
    END IF;
END $$;

UPDATE public.events
SET created_at = now()
WHERE created_at IS NULL;

UPDATE public.events
SET updated_at = COALESCE(created_at, now())
WHERE updated_at IS NULL;

UPDATE public.events
SET deleted = false
WHERE deleted IS NULL;

-- Rows with a null user_id cannot be owned. Assign or remove them before this step.
ALTER TABLE public.events ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE public.events ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE public.events ALTER COLUMN created_at SET NOT NULL;
ALTER TABLE public.events ALTER COLUMN updated_at SET DEFAULT now();
ALTER TABLE public.events ALTER COLUMN updated_at SET NOT NULL;
ALTER TABLE public.events ALTER COLUMN deleted SET DEFAULT false;
ALTER TABLE public.events ALTER COLUMN deleted SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_events_user_id_updated_at
    ON public.events (user_id, updated_at);

ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.events FROM PUBLIC;
REVOKE ALL ON TABLE public.events FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.events TO authenticated;

DO $$
DECLARE
    pol record;
BEGIN
    FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'events'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.events', pol.policyname);
    END LOOP;
END $$;

DROP POLICY IF EXISTS "events_select_own" ON public.events;
CREATE POLICY "events_select_own"
    ON public.events
    FOR SELECT
    TO authenticated
    USING ( (select auth.uid()) = user_id );

DROP POLICY IF EXISTS "events_insert_own" ON public.events;
CREATE POLICY "events_insert_own"
    ON public.events
    FOR INSERT
    TO authenticated
    WITH CHECK ( (select auth.uid()) = user_id );

DROP POLICY IF EXISTS "events_update_own" ON public.events;
CREATE POLICY "events_update_own"
    ON public.events
    FOR UPDATE
    TO authenticated
    USING ( (select auth.uid()) = user_id )
    WITH CHECK ( (select auth.uid()) = user_id );

DROP POLICY IF EXISTS "events_delete_own" ON public.events;
CREATE POLICY "events_delete_own"
    ON public.events
    FOR DELETE
    TO authenticated
    USING ( (select auth.uid()) = user_id );

-- ==== table: journal ====

CREATE TABLE IF NOT EXISTS public.journal (
    id TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    title TEXT,
    content TEXT,
    tags JSONB NOT NULL DEFAULT '[]'::jsonb,
    date TEXT,
    mood TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted BOOLEAN NOT NULL DEFAULT false
);

ALTER TABLE public.journal ADD COLUMN IF NOT EXISTS user_id UUID;
ALTER TABLE public.journal ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.journal ADD COLUMN IF NOT EXISTS title TEXT;
ALTER TABLE public.journal ADD COLUMN IF NOT EXISTS content TEXT;
ALTER TABLE public.journal ADD COLUMN IF NOT EXISTS tags JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.journal ADD COLUMN IF NOT EXISTS date TEXT;
ALTER TABLE public.journal ADD COLUMN IF NOT EXISTS mood TEXT;
ALTER TABLE public.journal ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
-- Tombstone flag for sync deletes. Row content is not copied anywhere.
ALTER TABLE public.journal ADD COLUMN IF NOT EXISTS deleted BOOLEAN NOT NULL DEFAULT false;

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
        WHERE c.conrelid = 'public.journal'::regclass
          AND c.contype = 'f'
          AND a.attname = 'user_id'
          AND c.confdeltype IS DISTINCT FROM 'c'
    LOOP
        EXECUTE format('ALTER TABLE public.journal DROP CONSTRAINT %I', fk.conname);
    END LOOP;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint c
        JOIN pg_attribute a
          ON a.attrelid = c.conrelid
         AND a.attnum = ANY (c.conkey)
        WHERE c.conrelid = 'public.journal'::regclass
          AND c.contype = 'f'
          AND a.attname = 'user_id'
          AND c.confdeltype = 'c'
    ) THEN
        ALTER TABLE public.journal
            ADD CONSTRAINT journal_user_id_fkey
            FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint c
        JOIN pg_attribute a
          ON a.attrelid = c.conrelid
         AND a.attnum = ANY (c.conkey)
        WHERE c.conrelid = 'public.journal'::regclass
          AND c.contype IN ('p', 'u')
          AND a.attname = 'id'
          AND array_length(c.conkey, 1) = 1
    ) THEN
        ALTER TABLE public.journal
            ADD CONSTRAINT journal_id_key UNIQUE (id);
    END IF;
END $$;

-- Convert legacy text timestamps to timestamptz before backfill and NOT NULL enforcement.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'journal'
          AND column_name = 'created_at'
          AND data_type = 'text'
    ) THEN
        ALTER TABLE public.journal ALTER COLUMN created_at DROP DEFAULT;
        ALTER TABLE public.journal
            ALTER COLUMN created_at TYPE timestamptz
            USING public.mj_text_to_timestamptz(created_at);
    END IF;

    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'journal'
          AND column_name = 'updated_at'
          AND data_type = 'text'
    ) THEN
        ALTER TABLE public.journal ALTER COLUMN updated_at DROP DEFAULT;
        ALTER TABLE public.journal
            ALTER COLUMN updated_at TYPE timestamptz
            USING public.mj_text_to_timestamptz(updated_at);
    END IF;
END $$;

UPDATE public.journal
SET created_at = now()
WHERE created_at IS NULL;

UPDATE public.journal
SET updated_at = COALESCE(created_at, now())
WHERE updated_at IS NULL;

UPDATE public.journal
SET deleted = false
WHERE deleted IS NULL;

-- Rows with a null user_id cannot be owned. Assign or remove them before this step.
ALTER TABLE public.journal ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE public.journal ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE public.journal ALTER COLUMN created_at SET NOT NULL;
ALTER TABLE public.journal ALTER COLUMN updated_at SET DEFAULT now();
ALTER TABLE public.journal ALTER COLUMN updated_at SET NOT NULL;
ALTER TABLE public.journal ALTER COLUMN deleted SET DEFAULT false;
ALTER TABLE public.journal ALTER COLUMN deleted SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_journal_user_id_updated_at
    ON public.journal (user_id, updated_at);

ALTER TABLE public.journal ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.journal FROM PUBLIC;
REVOKE ALL ON TABLE public.journal FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.journal TO authenticated;

DO $$
DECLARE
    pol record;
BEGIN
    FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'journal'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.journal', pol.policyname);
    END LOOP;
END $$;

DROP POLICY IF EXISTS "journal_select_own" ON public.journal;
CREATE POLICY "journal_select_own"
    ON public.journal
    FOR SELECT
    TO authenticated
    USING ( (select auth.uid()) = user_id );

DROP POLICY IF EXISTS "journal_insert_own" ON public.journal;
CREATE POLICY "journal_insert_own"
    ON public.journal
    FOR INSERT
    TO authenticated
    WITH CHECK ( (select auth.uid()) = user_id );

DROP POLICY IF EXISTS "journal_update_own" ON public.journal;
CREATE POLICY "journal_update_own"
    ON public.journal
    FOR UPDATE
    TO authenticated
    USING ( (select auth.uid()) = user_id )
    WITH CHECK ( (select auth.uid()) = user_id );

DROP POLICY IF EXISTS "journal_delete_own" ON public.journal;
CREATE POLICY "journal_delete_own"
    ON public.journal
    FOR DELETE
    TO authenticated
    USING ( (select auth.uid()) = user_id );

-- ==== table: habits ====

CREATE TABLE IF NOT EXISTS public.habits (
    id TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    color TEXT,
    name TEXT,
    entries JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted BOOLEAN NOT NULL DEFAULT false
);

ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS user_id UUID;
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS color TEXT;
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS entries JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
-- Tombstone flag for sync deletes. Row content is not copied anywhere.
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS deleted BOOLEAN NOT NULL DEFAULT false;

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
        WHERE c.conrelid = 'public.habits'::regclass
          AND c.contype = 'f'
          AND a.attname = 'user_id'
          AND c.confdeltype IS DISTINCT FROM 'c'
    LOOP
        EXECUTE format('ALTER TABLE public.habits DROP CONSTRAINT %I', fk.conname);
    END LOOP;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint c
        JOIN pg_attribute a
          ON a.attrelid = c.conrelid
         AND a.attnum = ANY (c.conkey)
        WHERE c.conrelid = 'public.habits'::regclass
          AND c.contype = 'f'
          AND a.attname = 'user_id'
          AND c.confdeltype = 'c'
    ) THEN
        ALTER TABLE public.habits
            ADD CONSTRAINT habits_user_id_fkey
            FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint c
        JOIN pg_attribute a
          ON a.attrelid = c.conrelid
         AND a.attnum = ANY (c.conkey)
        WHERE c.conrelid = 'public.habits'::regclass
          AND c.contype IN ('p', 'u')
          AND a.attname = 'id'
          AND array_length(c.conkey, 1) = 1
    ) THEN
        ALTER TABLE public.habits
            ADD CONSTRAINT habits_id_key UNIQUE (id);
    END IF;
END $$;

-- Convert legacy text timestamps to timestamptz before backfill and NOT NULL enforcement.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'habits'
          AND column_name = 'created_at'
          AND data_type = 'text'
    ) THEN
        ALTER TABLE public.habits ALTER COLUMN created_at DROP DEFAULT;
        ALTER TABLE public.habits
            ALTER COLUMN created_at TYPE timestamptz
            USING public.mj_text_to_timestamptz(created_at);
    END IF;

    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'habits'
          AND column_name = 'updated_at'
          AND data_type = 'text'
    ) THEN
        ALTER TABLE public.habits ALTER COLUMN updated_at DROP DEFAULT;
        ALTER TABLE public.habits
            ALTER COLUMN updated_at TYPE timestamptz
            USING public.mj_text_to_timestamptz(updated_at);
    END IF;
END $$;

UPDATE public.habits
SET created_at = now()
WHERE created_at IS NULL;

UPDATE public.habits
SET updated_at = COALESCE(created_at, now())
WHERE updated_at IS NULL;

UPDATE public.habits
SET deleted = false
WHERE deleted IS NULL;

-- Rows with a null user_id cannot be owned. Assign or remove them before this step.
ALTER TABLE public.habits ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE public.habits ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE public.habits ALTER COLUMN created_at SET NOT NULL;
ALTER TABLE public.habits ALTER COLUMN updated_at SET DEFAULT now();
ALTER TABLE public.habits ALTER COLUMN updated_at SET NOT NULL;
ALTER TABLE public.habits ALTER COLUMN deleted SET DEFAULT false;
ALTER TABLE public.habits ALTER COLUMN deleted SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_habits_user_id_updated_at
    ON public.habits (user_id, updated_at);

ALTER TABLE public.habits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.habits FROM PUBLIC;
REVOKE ALL ON TABLE public.habits FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.habits TO authenticated;

DO $$
DECLARE
    pol record;
BEGIN
    FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'habits'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.habits', pol.policyname);
    END LOOP;
END $$;

DROP POLICY IF EXISTS "habits_select_own" ON public.habits;
CREATE POLICY "habits_select_own"
    ON public.habits
    FOR SELECT
    TO authenticated
    USING ( (select auth.uid()) = user_id );

DROP POLICY IF EXISTS "habits_insert_own" ON public.habits;
CREATE POLICY "habits_insert_own"
    ON public.habits
    FOR INSERT
    TO authenticated
    WITH CHECK ( (select auth.uid()) = user_id );

DROP POLICY IF EXISTS "habits_update_own" ON public.habits;
CREATE POLICY "habits_update_own"
    ON public.habits
    FOR UPDATE
    TO authenticated
    USING ( (select auth.uid()) = user_id )
    WITH CHECK ( (select auth.uid()) = user_id );

DROP POLICY IF EXISTS "habits_delete_own" ON public.habits;
CREATE POLICY "habits_delete_own"
    ON public.habits
    FOR DELETE
    TO authenticated
    USING ( (select auth.uid()) = user_id );

-- ====================================================================
-- Drop temporary helper function.
-- ====================================================================
DROP FUNCTION IF EXISTS public.mj_text_to_timestamptz(text);
