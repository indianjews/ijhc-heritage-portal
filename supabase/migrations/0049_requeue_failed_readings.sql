-- "Retry AI" on /review/upload-status: put failed readings back in the queue.
--
-- Decision (17.12.2026, recorded in docs/decisions-archive-upload.md):
-- content experts and administrators may send a batch's failed readings — one
-- item's, or every failed one in the batch — back to `queued`. They are then
-- read by the 10-minute queue like any other: batch pause and hours, the role
-- budget, the per-run cap, the 220 s guard and the daily USD cap all apply,
-- and the reading gets the archive context (.txt and folder) the queue sends.
-- Nothing is read on the spot.
--
-- A requeued reading starts a fresh count: `retry_count` back to 0, so it has
-- the queue's three attempts again (the first and two automatic retries after
-- a transient failure). Videos are never requeued: they fail on purpose, the
-- model does not read them. Only the latest reading of each file, only on
-- records still waiting for review, only in this batch. Each record touched
-- gets an item event saying who asked.
--
-- Apply in the Supabase SQL editor BEFORE pushing the code. Until then the
-- "Retry AI" buttons answer 503 migration_required; nothing else changes.
--
-- Undo (see docs/RUNBOOK.md):
--   drop function if exists public.requeue_failed_readings(uuid, uuid);

begin;

create function public.requeue_failed_readings(p_batch uuid, p_item uuid default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if not public.is_volunteer() then
    raise exception 'Only a content expert or an administrator can retry readings.' using errcode = '42501';
  end if;

  with moved as (
    update ai_analyses a
    set status = 'queued', error = null, retry_count = 0, last_retry_at = null
    from items i, item_files f
    where i.id = a.item_id
      and f.id = a.file_id
      and a.status = 'failed'
      and i.archive_batch_id = p_batch
      and (p_item is null or i.id = p_item)
      and i.deleted_at is null
      and i.status in ('pending', 'shadow_gallery')
      and f.mime_type not like 'video/%'
      and not exists (
        select 1 from ai_analyses newer
        where newer.file_id = a.file_id and (newer.created_at, newer.id) > (a.created_at, a.id)
      )
    returning a.item_id
  ), logged as (
    insert into item_events (item_id, actor_id, action, changes)
    select distinct moved.item_id, auth.uid(), 'reading_requeued', jsonb_build_object('batch', p_batch)
    from moved
    returning 1
  )
  select count(*) into v_count from moved;

  return v_count;
end;
$$;
revoke all on function public.requeue_failed_readings(uuid, uuid) from public, anon;
grant execute on function public.requeue_failed_readings(uuid, uuid) to authenticated;

commit;
