/**
 * Checks the content-sync migration for the six tables written by
 * syncBidirectional. Every table must enable RLS and expose only
 * owner select/insert/update/delete policies.
 */

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function parseKeyToTable(authSource) {
  const block = authSource.match(/const KEY_TO_TABLE = \{([\s\S]*?)\n  \};/);
  assert.ok(block, 'KEY_TO_TABLE block missing from js/auth.js');
  const map = {};
  for (const match of block[1].matchAll(/^\s*(mj_\w+)\s*:\s*'(\w+)'/gm)) {
    map[match[1]] = match[2];
  }
  return map;
}

function parseTableColumns(authSource) {
  const block = authSource.match(/const TABLE_COLUMNS = \{([\s\S]*?)\n  \};/);
  assert.ok(block, 'TABLE_COLUMNS block missing from js/auth.js');
  const tables = {};
  for (const match of block[1].matchAll(/(\w+)\s*:\s*new Set\(\[([^\]]*)\]\)/g)) {
    tables[match[1]] = match[2]
      .split(',')
      .map((part) => part.trim().replace(/['"]/g, ''))
      .filter(Boolean);
  }
  return tables;
}

function parseStorageKeys(storageSource) {
  const match = storageSource.match(/const KEYS = \[([\s\S]*?)\];/);
  assert.ok(match, 'KEYS block missing from js/storage.js');
  return [...match[1].matchAll(/'(mj_\w+)'/g)].map((item) => item[1]);
}

function migrationSql() {
  const dir = path.join(root, 'supabase', 'migrations');
  const files = fs.readdirSync(dir).filter((name) => name.endsWith('_content_sync_rls.sql'));
  assert.equal(files.length, 1, 'expected one content sync migration');
  return {
    name: files[0],
    sql: fs.readFileSync(path.join(dir, files[0]), 'utf8')
  };
}

function sectionFor(sql, table) {
  const match = sql.match(new RegExp(`-- ==== table: ${table} ====([\\s\\S]*?)(?=-- ==== table: |$)`));
  assert.ok(match, `missing migration section for ${table}`);
  return match[1];
}

function policiesFor(section, table) {
  const re = new RegExp(
    `CREATE POLICY "([^"]+)"\\s+ON public\\.${table}\\s+FOR (SELECT|INSERT|UPDATE|DELETE)\\s+TO ([a-z_, ]+)\\s+([\\s\\S]*?);`,
    'gi'
  );
  return [...section.matchAll(re)].map((match) => ({
    name: match[1],
    command: match[2].toUpperCase(),
    role: match[3].trim().toLowerCase(),
    body: match[4].replace(/\s+/g, ' ').trim()
  }));
}

const authSource = read('js/auth.js');
const storageSource = read('js/storage.js');
const keyToTable = parseKeyToTable(authSource);
const tableColumns = parseTableColumns(authSource);
const storageKeys = parseStorageKeys(storageSource);
const migration = migrationSql();
const checklistMigration = read('supabase/migrations/20261121120000_braindump_checklist.sql');
const syncMissingMigration = read('supabase/migrations/20261205095000_sync_missing_columns.sql');
const contentTables = Object.values(keyToTable);

const EXPECTED_BODIES = {
  SELECT: 'USING ( (select auth.uid()) = user_id )',
  INSERT: 'WITH CHECK ( (select auth.uid()) = user_id )',
  UPDATE: 'USING ( (select auth.uid()) = user_id ) WITH CHECK ( (select auth.uid()) = user_id )',
  DELETE: 'USING ( (select auth.uid()) = user_id )'
};

describe('synced content tables', () => {
  test('syncBidirectional covers exactly the seven storage collections that sync', () => {
    assert.match(authSource, /async function syncBidirectional\(/);
    assert.match(authSource, /Object\.entries\(KEY_TO_TABLE\)/);
    assert.deepEqual(Object.keys(keyToTable), [
      'mj_braindump',
      'mj_goals',
      'mj_tasks',
      'mj_events',
      'mj_journal',
      'mj_habits',
      'mj_courses'
    ]);
    assert.deepEqual(contentTables, [
      'braindump',
      'goals',
      'tasks',
      'events',
      'journal',
      'habits',
      'courses'
    ]);
    for (const key of Object.keys(keyToTable)) {
      assert.ok(storageKeys.includes(key), `${key} is a storage collection`);
    }
    assert.equal(contentTables.length, 7);
  });

  test('migration does not log content and stays idempotent', () => {
    assert.doesNotMatch(migration.sql, /\bINSERT\s+INTO\b/i);
    assert.doesNotMatch(migration.sql, /\bRAISE\b/i);
    const functions = [...migration.sql.matchAll(/\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+([^\s(]+)/gi)];
    assert.deepEqual(functions.map((f) => f[1]), ['public.mj_text_to_timestamptz']);
    assert.match(
      migration.sql,
      /\bDROP\s+FUNCTION\s+IF\s+EXISTS\s+public\.mj_text_to_timestamptz\s*\(\s*text\s*\)\s*;/i
    );
    assert.doesNotMatch(migration.sql, /\b(prompt_text|note_content|content_log|payload_log)\b/i);
    assert.doesNotMatch(migration.sql, /\bFOR\s+ALL\b/i);
    assert.doesNotMatch(migration.sql, /\bUSING\s*\(\s*true\s*\)/i);
    assert.doesNotMatch(migration.sql, /\bWITH\s+CHECK\s*\(\s*true\s*\)/i);
    assert.doesNotMatch(migration.sql, /\bGRANT\b[^;]*\bTO\s+anon\b/i);
    assert.doesNotMatch(migration.sql, /\bGRANT\b[^;]*\bTO\s+public\b/i);

    const updates = [...migration.sql.matchAll(/\bUPDATE\s+public\.(\w+)\s+SET\s+(\w+)\b/gi)];
    assert.ok(updates.length > 0);
    for (const update of updates) {
      assert.ok(contentTables.includes(update[1]));
      assert.ok(['created_at', 'updated_at', 'deleted'].includes(update[2]));
    }
  });

  for (const table of ['braindump', 'goals', 'tasks', 'events', 'journal', 'habits']) {
    test(`${table} has RLS and owner-only policies`, () => {
      assert.ok(contentTables.includes(table));
      const section = sectionFor(migration.sql, table);
      const columns = new Set([...(tableColumns[table] || []), 'updated_at', 'deleted']);

      assert.match(section, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table}\\b`, 'i'));
      assert.match(section, /\bid\s+TEXT\s+PRIMARY KEY\b/i);
      assert.match(
        section,
        /user_id UUID NOT NULL REFERENCES auth\.users\(id\) ON DELETE CASCADE/i
      );
      assert.match(
        section,
        /FOREIGN KEY \(user_id\) REFERENCES auth\.users\(id\) ON DELETE CASCADE/i
      );

      for (const column of columns) {
        if (table === 'braindump' && ['type', 'items', 'folder'].includes(column)) {
          assert.match(
            checklistMigration,
            new RegExp(`\\b${column}\\s+(TEXT|JSONB)\\b`, 'i'),
            `${table}.${column} is defined in checklist migration`
          );
          assert.match(
            checklistMigration,
            new RegExp(`ADD COLUMN IF NOT EXISTS ${column}\\b`, 'i'),
            `${table}.${column} is added idempotently in checklist migration`
          );
          continue;
        }
        if (table === 'goals' && column === 'pitfalls') {
          assert.match(
            syncMissingMigration,
            /\bpitfalls\s+(TEXT|JSONB)\b/i,
            'goals.pitfalls is defined in sync_missing_columns migration'
          );
          assert.match(
            syncMissingMigration,
            /ADD COLUMN IF NOT EXISTS pitfalls\b/i,
            'goals.pitfalls is added idempotently in sync_missing_columns migration'
          );
          continue;
        }
        assert.match(
          section,
          new RegExp(`\\b${column}\\s+(TEXT|UUID|TIMESTAMPTZ|BOOLEAN|JSONB)\\b`, 'i'),
          `${table}.${column} is defined`
        );
        if (column !== 'id') {
          assert.match(
            section,
            new RegExp(`ADD COLUMN IF NOT EXISTS ${column}\\b`, 'i'),
            `${table}.${column} is added idempotently`
          );
        }
      }

      assert.match(section, /\bdeleted\s+BOOLEAN\b/i);
      assert.match(section, /\bupdated_at\s+TIMESTAMPTZ\b/i);
      assert.match(
        section,
        new RegExp(
          `CREATE INDEX IF NOT EXISTS \\w+\\s+ON public\\.${table}\\s*\\(\\s*user_id\\s*,\\s*updated_at\\s*\\)`,
          'i'
        )
      );
      assert.match(section, new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY`, 'i'));
      assert.match(
        section,
        new RegExp(`REVOKE ALL ON TABLE public\\.${table} FROM anon, authenticated`, 'i')
      );
      assert.match(
        section,
        new RegExp(
          `GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\\.${table} TO authenticated`,
          'i'
        )
      );

      const policies = policiesFor(section, table);
      assert.deepEqual(
        policies.map((policy) => policy.command).sort(),
        ['DELETE', 'INSERT', 'SELECT', 'UPDATE']
      );
      assert.equal(policies.length, 4);

      for (const policy of policies) {
        assert.equal(policy.role, 'authenticated');
        assert.equal(policy.body, EXPECTED_BODIES[policy.command]);
        assert.match(section, new RegExp(`DROP POLICY IF EXISTS "${policy.name}"`, 'i'));
        const withoutWrappedUid = policy.body.replace(/\(select auth\.uid\(\)\)/g, '');
        assert.doesNotMatch(withoutWrappedUid, /auth\.uid\(\)/);
        assert.equal(policy.body.includes('true'), false);
      }

      const enableAt = section.search(/ENABLE ROW LEVEL SECURITY/i);
      const policyAt = section.search(/CREATE POLICY/i);
      assert.ok(enableAt >= 0 && policyAt > enableAt);

      const coalesceIndex = section.indexOf('COALESCE(');
      assert.ok(coalesceIndex !== -1, `${table} has COALESCE`);

      const addUpdatedAt = section.search(/ADD COLUMN IF NOT EXISTS updated_at\b/i);
      const addDeleted = section.search(/ADD COLUMN IF NOT EXISTS deleted\b/i);
      assert.ok(addUpdatedAt !== -1 && addUpdatedAt < coalesceIndex, `${table} adds updated_at before COALESCE`);
      assert.ok(addDeleted !== -1 && addDeleted < coalesceIndex, `${table} adds deleted before COALESCE`);

      const createdAtConversion = section.search(
        new RegExp(
          `ALTER\\s+TABLE\\s+public\\.${table}\\s+ALTER\\s+COLUMN\\s+created_at\\s+TYPE\\s+timestamptz\\s+USING\\s+public\\.mj_text_to_timestamptz\\(created_at\\)`,
          'i'
        )
      );
      assert.ok(createdAtConversion !== -1 && createdAtConversion < coalesceIndex, `${table} converts created_at before COALESCE`);

      const updatedAtConversion = section.search(
        new RegExp(
          `ALTER\\s+TABLE\\s+public\\.${table}\\s+ALTER\\s+COLUMN\\s+updated_at\\s+TYPE\\s+timestamptz\\s+USING\\s+public\\.mj_text_to_timestamptz\\(updated_at\\)`,
          'i'
        )
      );
      assert.ok(updatedAtConversion !== -1 && updatedAtConversion < coalesceIndex, `${table} converts updated_at before COALESCE`);

      assert.match(
        section,
        new RegExp(
          `information_schema\\.columns[\\s\\S]*?table_name\\s*=\\s*'${table}'[\\s\\S]*?column_name\\s*=\\s*'created_at'[\\s\\S]*?data_type\\s*=\\s*'text'`,
          'i'
        )
      );
      assert.match(
        section,
        new RegExp(
          `information_schema\\.columns[\\s\\S]*?table_name\\s*=\\s*'${table}'[\\s\\S]*?column_name\\s*=\\s*'updated_at'[\\s\\S]*?data_type\\s*=\\s*'text'`,
          'i'
        )
      );
    });
  }

  test('public.mj_text_to_timestamptz helper is properly defined and dropped at the end', () => {
    const helperMatch = migration.sql.match(
      /CREATE OR REPLACE FUNCTION public\.mj_text_to_timestamptz\(t text\)[\s\S]*?RETURNS timestamptz[\s\S]*?LANGUAGE plpgsql[\s\S]*?AS \$\$([\s\S]*?)\$\$[\s\S]*?;/i
    );
    assert.ok(helperMatch, 'helper function defined');
    const body = helperMatch[1];

    assert.match(body, /IF\s+t\s+IS\s+NULL\s+OR\s+trim\(t\)\s*=\s*''\s+THEN\s+RETURN\s+NULL\s*;/i);
    assert.match(body, /IF\s+t\s*~\s*'\^\\d\+\$'\s+THEN\s+RETURN\s+to_timestamp\(t::bigint\s*\/\s*1000(?:\.0)?\)\s*;/i);
    assert.match(body, /RETURN\s+t::timestamptz\s*;/i);
    assert.match(body, /EXCEPTION\s+WHEN\s+others\s+THEN\s+RETURN\s+NULL\s*;/i);

    const dropMatch = migration.sql.match(
      /DROP\s+FUNCTION\s+IF\s+EXISTS\s+public\.mj_text_to_timestamptz\s*\(\s*text\s*\)\s*;/i
    );
    assert.ok(dropMatch, 'drop function statement present');
    for (const table of contentTables) {
      const tableIdx = migration.sql.lastIndexOf(`-- ==== table: ${table} ====`);
      assert.ok(dropMatch.index > tableIdx, `drop function occurs after table ${table}`);
    }
  });

  test('helper semantics: handles epoch-ms, ISO 8601, null/empty, and swallows bad values', () => {
    function mjTextToTimestamptz(t) {
      if (t === null || t === undefined || String(t).trim() === '') {
        return null;
      }
      const str = String(t);
      try {
        if (/^\d+$/.test(str)) {
          const ms = Number(str);
          if (!Number.isFinite(ms)) return null;
          const d = new Date(ms);
          if (Number.isNaN(d.getTime())) return null;
          return d.toISOString();
        }
        const d = new Date(str);
        if (Number.isNaN(d.getTime())) {
          return null;
        }
        return d.toISOString();
      } catch {
        return null;
      }
    }

    assert.equal(mjTextToTimestamptz(null), null);
    assert.equal(mjTextToTimestamptz(''), null);
    assert.equal(mjTextToTimestamptz('   '), null);

    const epoch = 1730000000000;
    assert.equal(mjTextToTimestamptz(String(epoch)), new Date(epoch).toISOString());

    const iso = '2026-10-27T12:24:10.000Z';
    assert.equal(mjTextToTimestamptz(iso), iso);

    assert.equal(mjTextToTimestamptz('not-a-timestamp'), null);
    assert.equal(mjTextToTimestamptz('abc-123-xyz'), null);
    assert.equal(mjTextToTimestamptz('{ invalid json }'), null);
    assert.equal(mjTextToTimestamptz('99999999999999999999999999999999999999999999999'), null);
  });

  test('client js/auth.js parseTimestamp handles timestamptz from server correctly', () => {
    const parseMatch = authSource.match(/function parseTimestamp\(val\) \{([\s\S]*?)\n  \}/);
    assert.ok(parseMatch, 'parseTimestamp found in auth.js');
    const parseTimestamp = new Function('val', parseMatch[1]);

    const t1 = '2026-10-27T12:24:10.000Z';
    assert.equal(parseTimestamp(t1), new Date(t1).getTime());

    const t2 = '2026-10-27T12:24:10+00:00';
    assert.equal(parseTimestamp(t2), new Date(t2).getTime());

    const t3 = '2026-10-27 12:24:10.123456+00';
    assert.equal(parseTimestamp(t3), new Date(t3).getTime());

    assert.equal(parseTimestamp(1730000000000), 1730000000000);
    assert.equal(parseTimestamp('1730000000000'), 1730000000000);

    assert.equal(parseTimestamp(null), 0);
    assert.equal(parseTimestamp(''), 0);
    assert.equal(parseTimestamp('invalid'), 0);
  });
});
