-- Daily Gemini spend, the hard USD cap's ledger; and cancelling an archive batch.
--
-- Decision (15.12.2026, recorded in docs/decisions-archive-upload.md):
--   * Every Gemini call adds its token counts (usageMetadata) and an estimated
--     cost to today's row (Israel date). When today's estimate reaches
--     AI_DAILY_USD_CAP (default 50 USD) the archive stops calling Gemini until
--     tomorrow and mails the administrators once.
--   * Only administrators may cancel an archive batch, and cancelling deletes
--     the batch's UNPUBLISHED items only. A published item (status
--     'accepted') is never deleted: it is detached from the batch and kept.
--
-- ai_daily_spend is written by the service role only (the app's server code),
-- through increment_ai_daily_spend() so that concurrent calls never lose a
-- count. Administrators may read it; nobody else may — not anonymous
-- visitors, not pending accounts, not content experts.
--
-- Apply in the Supabase SQL editor BEFORE pushing the code. Until then the
-- spend is not recorded (each call logs one warning) and the cap cannot stop
-- anything, the status screen says the ledger is missing, and "Cancel &
-- delete upload" answers 503 migration_required.
--
-- Undo (see docs/RUNBOOK.md):
--   begin;
--   drop function if exists public.cancel_archive_batch(uuid);
--   drop function if exists public.increment_ai_daily_spend(date, bigint, bigint, numeric);
--   drop table if exists public.ai_daily_spend;
--   commit;
-- (Forgets the spend history: the cap starts again from zero.)

begin;

create table public.ai_daily_spend (
  spend_date date primary key,
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  estimated_usd numeric(10, 4) not null default 0 check (estimated_usd >= 0),
  cap_alert_sent_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.ai_daily_spend enable row level security;
create policy ai_daily_spend_admin_read on public.ai_daily_spend
  for select to authenticated using (public.is_admin());
revoke all on public.ai_daily_spend from anon, authenticated;
grant select on public.ai_daily_spend to authenticated;
grant all on public.ai_daily_spend to service_role;

-- One statement per call: an insert or an addition, never a read-then-write,
-- so two readings finishing together both count. Returns the new day total.
create function public.increment_ai_daily_spend(
  p_date date, p_input_tokens bigint, p_output_tokens bigint, p_usd numeric
) returns numeric
language sql
security definer
set search_path = public
as $$
  insert into ai_daily_spend as s (spend_date, input_tokens, output_tokens, estimated_usd, updated_at)
  values (p_date, greatest(p_input_tokens, 0), greatest(p_output_tokens, 0), greatest(p_usd, 0), now())
  on conflict (spend_date) do update set
    input_tokens = s.input_tokens + excluded.input_tokens,
    output_tokens = s.output_tokens + excluded.output_tokens,
    estimated_usd = s.estimated_usd + excluded.estimated_usd,
    updated_at = now()
  returning estimated_usd;
$$;
revoke all on function public.increment_ai_daily_spend(date, bigint, bigint, numeric) from public, anon, authenticated;
grant execute on function public.increment_ai_daily_spend(date, bigint, bigint, numeric) to service_role;

-- Cancel an archive batch: administrators only, checked here as well as in
-- the route and on the page. Deletes every item of the batch that is not
-- published (status <> 'accepted') — their files, readings, fields and folder
-- paths go with them (on delete cascade) — and then the batch, which detaches
-- the published items it leaves (archive_batch_id on delete set null).
-- Returns the counts and the storage paths, which the route then removes
-- from the bucket (a function cannot reach Storage's objects cleanly).
create function public.cancel_archive_batch(p_batch_id uuid)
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
