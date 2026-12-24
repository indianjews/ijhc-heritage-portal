-- 0056 — A still picture for a video or a PDF, made in the browser.
--
-- `item_files.thumbnail_path`: a small JPEG or WebP (≤ 500 KB, ≤ 960 px wide)
-- drawn by the uploader's browser — a video's opening frame, or a PDF's first
-- page — and stored under `thumbnails/` in the private `heritage` bucket.
-- Null for every file that has none (all images, audio, and any video or PDF
-- the browser could not draw). It is shown, never read as the record: the
-- master is untouched and stays one click away.
--
-- Not `preview_path` (0014): that is a viewable derivative of an image no
-- browser renders (TIFF), and /api/files hands experts the master even when a
-- page asks for the derivative — the right answer for a scan, and the wrong
-- one for a poster (an expert's <img> would receive the video). A poster is
-- its own column, served with ?poster under the parent file's own rules.
--
-- The constraint keeps the value a plain object name under `thumbnails/`:
-- no leading slash, no `..`, no empty segment, only [A-Za-z0-9._-] in each
-- segment, and a .jpg or .webp ending.
--
-- `cancel_archive_batch` (0045) is redefined only to return thumbnails with
-- the other paths it removes, so a cancelled batch leaves none behind.
-- Additive. Undo SQL is in docs/RUNBOOK.md.

begin;

alter table public.item_files
  add column if not exists thumbnail_path text;

alter table public.item_files
  drop constraint if exists item_files_thumbnail_path_check;

alter table public.item_files
  add constraint item_files_thumbnail_path_check
    check (thumbnail_path is null
      or (char_length(thumbnail_path) between 16 and 200
          and position('..' in thumbnail_path) = 0
          and thumbnail_path ~ '^thumbnails(/[A-Za-z0-9][A-Za-z0-9._-]*)+\.(jpg|webp)$'));

comment on column public.item_files.thumbnail_path is
  'A browser-made still (JPEG/WebP, <= 500 KB) of a video or PDF, under thumbnails/. Served by /api/files/[id]?poster with the parent file''s permissions. Null when there is none.';

create or replace function public.cancel_archive_batch(p_batch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_paths text[];
  v_deleted integer;
  v_kept integer;
begin
  if not public.is_admin() then
    raise exception 'Only an administrator can cancel an archive batch.' using errcode = '42501';
  end if;
  if not exists (select 1 from archive_batches where id = p_batch_id) then
    return null;
  end if;

  select coalesce(array_agg(p.path), '{}') into v_paths
  from (
    select f.storage_path as path from item_files f join items i on i.id = f.item_id
    where i.archive_batch_id = p_batch_id and i.status <> 'accepted'
    union
    select f.preview_path from item_files f join items i on i.id = f.item_id
    where i.archive_batch_id = p_batch_id and i.status <> 'accepted' and f.preview_path is not null
    union
    select f.thumbnail_path from item_files f join items i on i.id = f.item_id
    where i.archive_batch_id = p_batch_id and i.status <> 'accepted' and f.thumbnail_path is not null
  ) p;

  select count(*) into v_kept from items where archive_batch_id = p_batch_id and status = 'accepted';
  delete from items where archive_batch_id = p_batch_id and status <> 'accepted';
  get diagnostics v_deleted = row_count;
  delete from archive_batches where id = p_batch_id;

  return jsonb_build_object('deleted', v_deleted, 'kept', v_kept, 'paths', to_jsonb(v_paths));
end;
$$;
revoke all on function public.cancel_archive_batch(uuid) from public, anon;
grant execute on function public.cancel_archive_batch(uuid) to authenticated;

commit;
