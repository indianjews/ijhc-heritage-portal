-- =============================================================================
-- 0051 — Advanced Archive Upload: shared staging drafts (PR 1 of 2, backend)
-- =============================================================================
--
-- A draft is an archive upload being organised before it is published: its
-- files are copied into Storage at once (staging/{draft_id}/… in the private
-- `heritage` bucket — local files by signed upload, Drive files by the existing
-- /api/cron/process-gdrive-import worker), arranged in a virtual folder tree,
-- given notes, a category and tags that inherit down the tree, and only then
-- published into ordinary archive items (pending, AI reading queued).
--
-- Nothing here is public or in /review: drafts are not `items`. Experts and
-- administrators read and edit drafts together (is_volunteer()); a version
-- number guards every save against overwriting a colleague's changes
-- (staging_save_draft). Creating a draft, recording copies and publishing are
-- the service role's (the routes and the worker), after the same role check.
--
-- No new bucket or Storage policy: `heritage` is private and service-role only
-- (0003); the browser writes to it only through signed upload URLs.
--
-- Undo (nothing else depends on it; remove the staging/ objects first, see
-- docs/RUNBOOK.md):
--   drop function if exists public.staging_save_draft(uuid, integer, text, jsonb, jsonb, jsonb, jsonb);
--   drop table if exists public.staging_files, public.staging_items, public.staging_folders, public.staging_drafts;
-- =============================================================================

begin;

create table public.staging_drafts (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  source text not null check (source in ('browser', 'google_drive')),
  status text not null default 'draft' check (status in ('draft', 'publishing', 'published', 'failed')),
  -- Optimistic locking: every save must name the version it started from.
  version integer not null default 1 check (version >= 1),
  -- The /archive-upload batch answers: dating, copyright/collector, consent.
  metadata jsonb not null default '{}'::jsonb,
  drive_folder_id text check (drive_folder_id is null or drive_folder_id ~ '^[A-Za-z0-9_-]{10,200}$'),
  -- Drive files left out at inspection: [{ path, fileName, mimeType, sizeBytes, reasonKey }].
  drive_skipped jsonb not null default '[]'::jsonb,
  published_batch_id uuid references public.archive_batches(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.staging_folders (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references public.staging_drafts(id) on delete cascade,
  -- Deferred, and never cascading: a save writes the whole tree in one
  -- transaction in any order, and a folder, item or file is only ever removed
  -- on purpose. A save that would orphan anything fails at commit instead.
  parent_id uuid references public.staging_folders(id) deferrable initially deferred,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  sort_order integer not null default 0,
  note_text text check (note_text is null or char_length(note_text) <= 100000),
  category text,
  tags text[] not null default '{}' check (cardinality(tags) <= 100),
  excluded boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (parent_id is null or parent_id <> id)
);

create table public.staging_items (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references public.staging_drafts(id) on delete cascade,
  folder_id uuid references public.staging_folders(id) deferrable initially deferred,
  label text not null check (char_length(btrim(label)) between 1 and 500),
  sort_order integer not null default 0,
  note_text text check (note_text is null or char_length(note_text) <= 100000),
  category text,
  tags text[] not null default '{}' check (cardinality(tags) <= 100),
  excluded boolean not null default false,
  -- Publishing (idempotent, resumable): what this item became. `claimed` is a
  -- lease while one publish call creates it, so two calls never make it twice.
  published_item_id uuid references public.items(id) on delete set null,
  publish_status text check (publish_status is null or publish_status in ('claimed', 'published', 'duplicate', 'failed')),
  publish_claimed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.staging_files (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references public.staging_drafts(id) on delete cascade,
  item_id uuid not null references public.staging_items(id) deferrable initially deferred,
  -- A page of the item, or the .txt whose text seeds the item's note (Drive; never stored).
  role text not null default 'media' check (role in ('media', 'text')),
  original_file_name text not null check (char_length(original_file_name) between 1 and 1000),
  original_folder_path text not null default '' check (char_length(original_folder_path) <= 2000),
  mime_type text not null,
  size_bytes bigint check (size_bytes is null or size_bytes >= 0),
  md5_checksum text,
  sort_order integer not null default 0,
  storage_path text check (storage_path is null or storage_path like 'staging/%'),
  drive_file_id text check (drive_file_id is null or drive_file_id ~ '^[A-Za-z0-9_-]{10,200}$'),
  copy_status text not null default 'pending' check (copy_status in ('pending', 'processing', 'ready', 'failed')),
  copy_attempts integer not null default 0 check (copy_attempts >= 0),
  copy_error text,
  last_attempt_at timestamptz,
  created_at timestamptz not null default now(),
  check (role = 'text' or storage_path is not null)
);

create index staging_folders_draft_idx on public.staging_folders (draft_id);
create index staging_items_draft_idx on public.staging_items (draft_id);
create index staging_files_draft_idx on public.staging_files (draft_id);
create index staging_files_copy_idx on public.staging_files (copy_status, created_at) where drive_file_id is not null;

-- ── who: experts and administrators only ───────────────────────────────────
alter table public.staging_drafts enable row level security;
alter table public.staging_folders enable row level security;
alter table public.staging_items enable row level security;
alter table public.staging_files enable row level security;

create policy staging_drafts_expert_read on public.staging_drafts for select to authenticated using (public.is_volunteer());
create policy staging_drafts_expert_update on public.staging_drafts for update to authenticated
  using (public.is_volunteer() and status = 'draft') with check (public.is_volunteer() and status = 'draft');

create policy staging_folders_expert_all on public.staging_folders for all to authenticated
  using (public.is_volunteer() and exists (select 1 from public.staging_drafts d where d.id = draft_id and d.status = 'draft'))
  with check (public.is_volunteer() and exists (select 1 from public.staging_drafts d where d.id = draft_id and d.status = 'draft'));
create policy staging_folders_expert_read on public.staging_folders for select to authenticated using (public.is_volunteer());

create policy staging_items_expert_all on public.staging_items for all to authenticated
  using (public.is_volunteer() and exists (select 1 from public.staging_drafts d where d.id = draft_id and d.status = 'draft'))
  with check (public.is_volunteer() and exists (select 1 from public.staging_drafts d where d.id = draft_id and d.status = 'draft'));
create policy staging_items_expert_read on public.staging_items for select to authenticated using (public.is_volunteer());

create policy staging_files_expert_read on public.staging_files for select to authenticated using (public.is_volunteer());
create policy staging_files_expert_update on public.staging_files for update to authenticated
  using (public.is_volunteer() and exists (select 1 from public.staging_drafts d where d.id = draft_id and d.status = 'draft'))
  with check (public.is_volunteer());

revoke all on public.staging_drafts, public.staging_folders, public.staging_items, public.staging_files from public, anon, authenticated;
grant select on public.staging_drafts, public.staging_folders, public.staging_items, public.staging_files to authenticated;
-- Experts edit the arrangement and the descriptions; the status, the copies and
-- what was published are the service role's.
grant update (title, metadata, version, updated_by, updated_at) on public.staging_drafts to authenticated;
grant insert (id, draft_id, parent_id, name, sort_order, note_text, category, tags, excluded, updated_at),
      update (parent_id, name, sort_order, note_text, category, tags, excluded, updated_at),
      delete on public.staging_folders to authenticated;
grant insert (id, draft_id, folder_id, label, sort_order, note_text, category, tags, excluded, updated_at),
      update (folder_id, label, sort_order, note_text, category, tags, excluded, updated_at),
      delete on public.staging_items to authenticated;
grant update (item_id, sort_order) on public.staging_files to authenticated;
grant all on public.staging_drafts, public.staging_folders, public.staging_items, public.staging_files to service_role;

-- ── one save, one transaction, one version ─────────────────────────────────
-- The route applies the expert's edits to the draft it read (pure, validated:
-- no cycles, vocabulary terms only) and sends the whole arrangement here. The
-- version moves only if it is still the one the expert started from; otherwise
-- nothing is written and null comes back, and the route answers 409 with who
-- saved last. Security invoker: RLS and the column grants above still decide.
create function public.staging_save_draft(
  p_draft uuid, p_expected integer, p_title text, p_metadata jsonb,
  p_folders jsonb, p_items jsonb, p_files jsonb
) returns integer
language plpgsql security invoker set search_path = public as $$
declare
  v_version integer;
begin
  update staging_drafts
     set version = version + 1, title = coalesce(p_title, title), metadata = coalesce(p_metadata, metadata),
         updated_by = auth.uid(), updated_at = now()
   where id = p_draft and version = p_expected and status = 'draft'
  returning version into v_version;
  if v_version is null then
    return null;
  end if;

  insert into staging_folders (id, draft_id, parent_id, name, sort_order, note_text, category, tags, excluded, updated_at)
  select f.id, p_draft, f.parent_id, f.name, f.sort_order, f.note_text, f.category, coalesce(f.tags, '{}'), coalesce(f.excluded, false), now()
    from jsonb_to_recordset(p_folders) as f(id uuid, parent_id uuid, name text, sort_order integer, note_text text, category text, tags text[], excluded boolean)
  on conflict (id) do update set parent_id = excluded.parent_id, name = excluded.name, sort_order = excluded.sort_order,
    note_text = excluded.note_text, category = excluded.category, tags = excluded.tags, excluded = excluded.excluded, updated_at = now()
    where staging_folders.draft_id = p_draft;

  insert into staging_items (id, draft_id, folder_id, label, sort_order, note_text, category, tags, excluded, updated_at)
  select i.id, p_draft, i.folder_id, i.label, i.sort_order, i.note_text, i.category, coalesce(i.tags, '{}'), coalesce(i.excluded, false), now()
    from jsonb_to_recordset(p_items) as i(id uuid, folder_id uuid, label text, sort_order integer, note_text text, category text, tags text[], excluded boolean)
  on conflict (id) do update set folder_id = excluded.folder_id, label = excluded.label, sort_order = excluded.sort_order,
    note_text = excluded.note_text, category = excluded.category, tags = excluded.tags, excluded = excluded.excluded, updated_at = now()
    where staging_items.draft_id = p_draft;

  update staging_files sf set item_id = f.item_id, sort_order = f.sort_order
    from jsonb_to_recordset(p_files) as f(id uuid, item_id uuid, sort_order integer)
   where sf.id = f.id and sf.draft_id = p_draft;

  -- Last, once every file and item has its new place: items and folders no
  -- longer in the arrangement go. Files are never dropped here; an item that
  -- still had files would fail the deferred key check at commit.
  delete from staging_items where draft_id = p_draft
    and id not in (select (e->>'id')::uuid from jsonb_array_elements(p_items) e);
  delete from staging_folders where draft_id = p_draft
    and id not in (select (e->>'id')::uuid from jsonb_array_elements(p_folders) e);


  return v_version;
end;
$$;
revoke all on function public.staging_save_draft(uuid, integer, text, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.staging_save_draft(uuid, integer, text, jsonb, jsonb, jsonb, jsonb) to authenticated;

commit;
