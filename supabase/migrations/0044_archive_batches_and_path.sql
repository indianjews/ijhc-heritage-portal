-- Archive batches (מאגרים) and each archive item's folder path.
--
-- Decision (09.12.2026, recorded in docs/decisions-archive-upload.md):
--   * Every /archive-upload submission is one batch. Content experts and
--     administrators see every batch and may pause/resume it, rename it and
--     set the Israel-time hours its queued readings may run in. Nobody else
--     sees batches at all: not anonymous visitors, not `pending` accounts —
--     including a pending account with an archive-upload window (0043), whose
--     batch is created for them by the upload route.
--   * The folder path an item came from is archival context for the reading
--     and for experts. It is never public.
--
-- ── why the folder path is NOT a column of `items` ──────────────────────────
-- `items_public_select` (0002/0015) lets `anon` read every column of a
-- published row through PostgREST, with the public anon key. A column there is
-- public whatever the pages render. So the path lives in its own table with
-- the same shape as item_duplicates / item_contributors (0034): RLS for
-- experts, no anon grant, writes by the service role only. `archive_batch_id`
-- is a bare id and does sit on `items`; the batch it points to is closed.
--
-- Apply in the Supabase SQL editor BEFORE pushing the code. Until then the
-- archive upload answers 503 `migration_required` when it tries to create a
-- batch, /review/upload-status shows the "apply 0044" notice, and the queue
-- cron reads as before (no batch filter, nothing to filter on).
--
-- Undo (see docs/RUNBOOK.md):
--   begin;
--   drop table if exists public.item_archive_paths;
--   alter table public.items drop column if exists archive_batch_id;
--   drop table if exists public.archive_batches;
--   commit;
-- (Forgets which batch and folder every archive item came from, and every
-- batch's hours and pause; the items and their readings are unaffected.)

begin;

create table public.archive_batches (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  source text not null default 'browser' check (source in ('browser', 'google_drive')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  is_paused boolean not null default false,
  -- Israel time (Asia/Jerusalem), whole hours, inclusive. NULL/NULL = any
  -- hour; from = until also means any hour; from > until wraps midnight
  -- (22 → 7 = 22:00–07:59).
  active_from_hour smallint,
  active_until_hour smallint,
  last_processed_at timestamptz,
  constraint archive_batches_hours check (
    (active_from_hour is null and active_until_hour is null)
    or (active_from_hour between 0 and 23 and active_until_hour between 0 and 23)
  )
);

create index archive_batches_created_at on public.archive_batches (created_at desc);

alter table public.archive_batches enable row level security;

create policy archive_batches_expert_read on public.archive_batches
  for select to authenticated using (public.is_volunteer());
create policy archive_batches_expert_update on public.archive_batches
  for update to authenticated using (public.is_volunteer()) with check (public.is_volunteer());

-- Experts change only these four; everything else is the service role's
-- (created by the upload route, last_processed_at by the cron).
revoke all on public.archive_batches from anon, authenticated;
grant select on public.archive_batches to authenticated;
grant update (name, is_paused, active_from_hour, active_until_hour) on public.archive_batches to authenticated;
grant all on public.archive_batches to service_role;

alter table public.items
  add column if not exists archive_batch_id uuid references public.archive_batches(id) on delete set null;
create index if not exists items_archive_batch_id on public.items (archive_batch_id) where archive_batch_id is not null;

-- The folder an archive item came from, relative to what was chosen or
-- dropped ("1954/Bombay/Wedding"): sanitised by the route, never an OS path.
create table public.item_archive_paths (
  item_id uuid primary key references public.items(id) on delete cascade,
  folder_path text not null check (char_length(folder_path) between 1 and 500 and folder_path !~ '(^/|\\|(^|/)\.\.(/|$))')
);

alter table public.item_archive_paths enable row level security;
create policy item_archive_paths_expert_read on public.item_archive_paths
  for select to authenticated using (public.is_volunteer());
revoke all on public.item_archive_paths from anon, authenticated;
grant select on public.item_archive_paths to authenticated;
grant all on public.item_archive_paths to service_role;

commit;
