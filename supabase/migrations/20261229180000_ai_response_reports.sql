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

-- A user may file their own report and read nothing back. Reports are reviewed
-- with the service role, which bypasses RLS.
drop policy if exists "insert own ai reports" on public.ai_response_reports;
create policy "insert own ai reports" on public.ai_response_reports
  for insert to authenticated
  with check (auth.uid() = user_id);

revoke all on public.ai_response_reports from anon;
grant insert on public.ai_response_reports to authenticated;
