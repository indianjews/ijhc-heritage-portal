-- =============================================================================
-- 0050 — Background Google Drive folder import (experts and administrators)
-- =============================================================================
--
-- An expert pastes a shared Drive folder, checks what can be imported, and
-- confirms. The batch (archive_batches, source 'google_drive' — allowed since
-- 0044) keeps the list of files that could not be imported and the answers the
-- expert gave for the whole batch; one row per Drive file waits in
-- gdrive_import_items until /api/cron/process-gdrive-import copies it into
-- Storage and creates the archive item, which then joins the AI reading queue
-- like any other archive upload.
--
-- Who: experts and administrators read (is_volunteer()), nobody else; every
-- write is the service role's (the start route and the worker). No anon grant.
--
-- Undo (nothing else depends on it):
--   drop table if exists public.gdrive_import_items;
--   alter table public.archive_batches drop column if exists import_settings;
--   alter table public.archive_batches drop column if exists skipped_files;
-- =============================================================================

begin;

-- Files the inspection left out: [{ path, fileName, mimeType, sizeBytes, reasonKey }].
alter table public.archive_batches
  add column if not exists skipped_files jsonb not null default '[]'::jsonb;

-- The batch's answers, applied to every imported item: dating, copyright and
-- collector, the consent version, and the expert's language.
alter table public.archive_batches
  add column if not exists import_settings jsonb;

create table public.gdrive_import_items (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.archive_batches(id) on delete cascade,
  -- The archive item this file belongs to (archive-pairing.ts): folder + name, lower case.
  item_key text not null check (char_length(item_key) between 1 and 2000),
  item_name text not null check (char_length(item_name) between 1 and 500),
  -- A page of the item, or its .txt description.
  role text not null check (role in ('media', 'text')),
  position integer not null default 0,
  drive_file_id text not null check (drive_file_id ~ '^[A-Za-z0-9_-]{10,200}$'),
  folder_path text not null default '' check (char_length(folder_path) <= 2000),
  file_name text not null check (char_length(file_name) between 1 and 1000),
  mime_type text not null,
  size_bytes bigint check (size_bytes is null or size_bytes >= 0),
  md5_checksum text,
  status text not null default 'pending' check (status in ('pending', 'processing', 'imported', 'failed')),
  attempts integer not null default 0 check (attempts >= 0),
  -- A reason key (gdrive.reason.*), never a raw error: the detail is in problems.
  error_reason text,
  -- What the import made: the new item, or 'duplicate' when every file was already held.
  item_id uuid references public.items(id) on delete set null,
  result text check (result is null or result in ('created', 'duplicate')),
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (batch_id, drive_file_id)
);

create index gdrive_import_items_queue_idx on public.gdrive_import_items (status, created_at);
create index gdrive_import_items_group_idx on public.gdrive_import_items (batch_id, item_key);

alter table public.gdrive_import_items enable row level security;
create policy gdrive_import_items_expert_read on public.gdrive_import_items
  for select to authenticated using (public.is_volunteer());
revoke all on public.gdrive_import_items from public, anon, authenticated;
grant select on public.gdrive_import_items to authenticated;
grant all on public.gdrive_import_items to service_role;

commit;
