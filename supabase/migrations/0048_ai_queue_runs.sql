-- A trace of every run of the background AI queue that reached the server.
--
-- Why (17.12.2026): the 10-minute GitHub Actions workflow failed every time
-- for two days — its repository secrets were never set — so it never called
-- /api/cron/process-pending-ai, and only the nightly Vercel fallback read the
-- queue, four files a night. Nothing on the archive's own screens said so;
-- the queue simply looked stuck. Each call that reaches the route now leaves a
-- row, and /review/upload-status warns when the last one is too old.
--
-- Content experts and administrators may read the rows; the route writes them
-- as the service role. Rows older than 30 days are removed by the route as it
-- writes, so the table stays a few thousand rows at most.
--
-- Apply in the Supabase SQL editor BEFORE pushing the code. Until then the
-- queue works as before and records nothing, and /review/upload-status shows
-- no "last run" line.
--
-- Undo (see docs/RUNBOOK.md):
--   drop table if exists public.ai_queue_runs;

begin;

create table public.ai_queue_runs (
  id bigint generated always as identity primary key,
  ran_at timestamptz not null default now(),
  -- 'vercel-cron' for the nightly fallback, 'external' for anything else (the GitHub workflow, a manual call).
  caller text not null check (caller in ('vercel-cron', 'external')),
  -- The route's answer, minus nothing secret: attempted, stopReason, skipped, remaining counts.
  summary jsonb not null default '{}'::jsonb
);

create index ai_queue_runs_ran_at on public.ai_queue_runs (ran_at desc);

alter table public.ai_queue_runs enable row level security;
create policy ai_queue_runs_expert_read on public.ai_queue_runs
  for select to authenticated using (public.is_volunteer());
revoke all on public.ai_queue_runs from anon, authenticated;
grant select on public.ai_queue_runs to authenticated;
grant all on public.ai_queue_runs to service_role;

commit;
