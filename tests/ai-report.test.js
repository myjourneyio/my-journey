const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const fn = read('supabase/functions/report-ai-response/index.ts');
const migration = read('supabase/migrations/20261229180000_ai_response_reports.sql');

test('the report function identifies the caller from their own token and never trusts a user id', () => {
  assert.match(fn, /caller\.auth\.getUser\(token\)/, 'the caller must be identified from their token');
  assert.ok(!/body\.user_id/.test(fn), 'a user id from the request body must never be used');
  assert.match(fn, /serviceKey/, 'writes go through the service role, not the caller');
});

test('only a known reason is accepted and everything is clipped', () => {
  assert.match(fn, /REASONS = new Set\(\["offensive", "harmful", "wrong", "other"\]\)/, 'the reasons must be a fixed set');
  assert.match(fn, /invalid_reason/, 'an unknown reason must be refused');
  assert.match(fn, /clip\(body\.note, 2000\)/, 'the note must be length-limited');
  assert.match(fn, /clip\(body\.excerpt, 4000\)/, 'any excerpt must be length-limited');
});

test('reports are rate limited per user', () => {
  assert.match(fn, /count >= 10/, 'ten reports an hour must be the ceiling');
  assert.match(fn, /rate_limited/, 'and must be refused with a clear error');
});

test('the table is closed by RLS: no client may insert, and nobody reads reports back', () => {
  assert.match(migration, /create table if not exists public\.ai_response_reports/, 'the table must exist');
  assert.match(migration, /enable row level security/, 'RLS must be on');
  assert.ok(!/for insert to authenticated/i.test(migration), 'a direct client insert would bypass the function and its rate limit');
  assert.ok(!/grant insert[^;]*to authenticated/i.test(migration), 'no insert grant for signed-in users');
  assert.ok(!/for select/i.test(migration), 'no select policy: users cannot read reports back');
  assert.match(migration, /revoke all on public\.ai_response_reports from anon, authenticated/, 'only the service role writes reports');
});

test('the dialog sends a report from inside the app, with the reported output', () => {
  const ai = read('js/ai-assistant.js');
  assert.match(ai, /async function submitAiReport\(report\)/, 'submission must be its own function');
  assert.match(ai, /report-ai-response/, 'it must post to the report function');
  assert.match(ai, /excerpt/, 'the report must carry the output being reported');
  assert.match(ai, /ai\.report_sent/, 'the user must be told when it was sent');
  assert.match(ai, /ai\.report_queued/, 'and told plainly when it has not been sent yet');
  assert.match(ai, /mj_ai_reports/, 'an unsent report waits on the device');
  assert.match(ai, /flushAiReportQueue/, 'and is retried on the next launch');
});

test('both dialogs stay accessible when the shared modal system is unavailable', () => {
  const auth = read('js/auth.js');
  const ai = read('js/ai-assistant.js');
  for (const src of [auth, ai]) {
    assert.match(src, /modal\.removeAttribute\('aria-hidden'\)/, 'a fallback-opened dialog must not stay hidden from assistive tech');
    assert.match(src, /modal\.setAttribute\('aria-hidden', 'true'\)/, 'and must be hidden again when it closes');
  }
});

test('an empty password is reported, not treated as a cancel', () => {
  const auth = read('js/auth.js');
  assert.match(auth, /settings\.account_delete_password_required/, 'the user must be told the password is missing');
  const onOk = auth.slice(auth.indexOf('const onOk = () => {'), auth.indexOf('const onCancel'));
  assert.match(onOk, /if \(!input\.value\)/, 'an empty field must not close the dialog');
  assert.match(onOk, /return;/, 'and must not fall through to finish()');
});
