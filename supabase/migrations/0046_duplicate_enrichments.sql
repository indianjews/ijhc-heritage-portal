-- Duplicate enrichments: a known file sent again with different text.
--
-- Decision (21.12.2026, recorded in docs/decisions-archive-upload.md): when a
-- file already in the archive arrives again on /archive-upload — or on
-- /upload from a content expert or an administrator — with text that differs
-- from what the archive holds for it, no second record and no second copy of
-- the file are made. The text is kept here, linked to the existing record,
-- for an expert to compare, merge and approve on /review/duplicates.
-- Anonymous and pending contributors on /upload keep the flow they had
-- (decision of PR #6: they never query the archive).
--
-- Content experts and administrators may read and change these rows; nobody
-- else may see them — not anonymous visitors, not pending accounts (even with
-- an archive-upload window). Rows are written by the upload routes and the
-- queue cron as the service role.
--
-- Beyond the requested columns: `ai_claimed_at` is the background check's
-- lease (two overlapping cron runs cannot both take a row), and
-- (existing_item_id, normalized_text_hash) is unique, so the same text sent
-- twice for the same record is one row.
--
-- Apply in the Supabase SQL editor BEFORE pushing the code. Until then a
-- duplicate with new text on /archive-upload answers 503 migration_required
-- (the upload of everything else carries on), and /review/duplicates shows
-- the "apply 0046" notice.
--
-- Undo (see docs/RUNBOOK.md):
--   drop table if exists public.duplicate_enrichments;
-- (Loses every text waiting for review; export them first.)

begin;

create table public.duplicate_enrichments (
  id uuid primary key default gen_random_uuid(),
  existing_item_id uuid not null references public.items(id) on delete cascade,
  archive_batch_id uuid references public.archive_batches(id) on delete set null,
  submitted_by uuid references public.profiles(id) on delete set null,
  source text not null check (source in ('standard', 'archive_upload')),
  new_text text not null check (char_length(new_text) between 1 and 100000),
  normalized_text_hash text not null check (normalized_text_hash ~ '^[a-f0-9]{64}$'),
  status text not null check (status in ('queued_ai', 'pending_review', 'auto_dismissed', 'merged', 'rejected')),
  ai_has_new_info boolean,
  ai_whats_new jsonb,
  ai_merged_draft text,
  ai_web_enriched_draft text,
  ai_web_sources jsonb,
  ai_claimed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint duplicate_enrichments_one_text_per_item unique (existing_item_id, normalized_text_hash)
);

create index duplicate_enrichments_status on public.duplicate_enrichments (status, created_at);

alter table public.duplicate_enrichments enable row level security;
create policy duplicate_enrichments_expert_read on public.duplicate_enrichments
  for select to authenticated using (public.is_volunteer());
create policy duplicate_enrichments_expert_insert on public.duplicate_enrichments
  for insert to authenticated with check (public.is_volunteer());
create policy duplicate_enrichments_expert_update on public.duplicate_enrichments
  for update to authenticated using (public.is_volunteer()) with check (public.is_volunteer());
create policy duplicate_enrichments_expert_delete on public.duplicate_enrichments
  for delete to authenticated using (public.is_volunteer());

revoke all on public.duplicate_enrichments from anon, authenticated;
grant select, insert, update, delete on public.duplicate_enrichments to authenticated;
grant all on public.duplicate_enrichments to service_role;

commit;
