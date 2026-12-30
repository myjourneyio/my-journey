-- Reports users file about AI output, required by Google Play's AI-Generated
-- Content policy ("in-app user reporting ... without needing to exit the app").
create table if not exists public.ai_response_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  reason text not null,
  note text,
  provider text,
  operation text,
  excerpt text
);

alter table public.ai_response_reports enable row level security;

-- No client access at all. The report-ai-response function writes with the
-- service role, which is the only writer: a direct insert from a signed-in
-- client would bypass that function's validation and its rate limit.
drop policy if exists "insert own ai reports" on public.ai_response_reports;
revoke all on public.ai_response_reports from anon, authenticated;

-- Review state, so a report can be marked handled without a dashboard.
alter table public.ai_response_reports
  add column if not exists reviewed_at timestamptz,
  add column if not exists disposition text;

create index if not exists idx_ai_response_reports_pending
  on public.ai_response_reports (created_at)
  where reviewed_at is null;
