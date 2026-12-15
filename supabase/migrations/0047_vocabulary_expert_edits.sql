-- Content experts may place, merge and split vocabulary terms; merging moves
-- every record at once.
--
-- Decision (22.12.2026, recorded in docs/decisions-archive-upload.md):
--   * Placing a term in a branch, merging one term into another as a
--     variant, and splitting a variant off again are a content expert's
--     work as well as an administrator's — as /api/manage/keywords and
--     /manage/vocabulary always said. Until now `keywords_admin_update`
--     (0007) let only an administrator update the table, so an expert's
--     place/merge/split matched no row and reported success.
--   * Deleting a term stays an administrator's (keywords_admin_delete,
--     unchanged): it is the irreversible one.
--   * A merge rewrites the old spelling to the preferred one on EVERY record
--     that carries it, published records included, in one transaction with
--     linking the variant — never half. Only that one substitution: it is a
--     change of spelling, not of content, and each record touched gets an
--     `edited` event naming the merge and who made it.
--
-- Experts (and administrators) may change only `branch_key` and
-- `preferred_id` directly; nothing in the app writes any other column.
--
-- Apply in the Supabase SQL editor BEFORE pushing the code. Until then an
-- administrator's place/split work as before and a merge answers 503
-- migration_required (the old two-step merge is gone).
--
-- Undo (see docs/RUNBOOK.md):
--   begin;
--   drop function if exists public.merge_keyword(uuid, uuid);
--   drop policy if exists keywords_expert_update on public.keywords;
--   create policy keywords_admin_update on public.keywords
--     for update to authenticated using (is_admin()) with check (is_admin());
--   grant update on public.keywords to authenticated;
--   commit;

begin;

drop policy if exists keywords_admin_update on public.keywords;
create policy keywords_expert_update on public.keywords
  for update to authenticated using (public.is_volunteer()) with check (public.is_volunteer());

revoke update on public.keywords from authenticated;
grant update (branch_key, preferred_id) on public.keywords to authenticated;

-- Merge `p_from` into `p_into`: link the variant (keywords_variant_flat, 0021,
-- still refuses a chain or a term that has variants) and move every record
-- from the old spelling to the preferred one, first position kept, no
-- duplicate left. Returns null when either term does not exist.
create function public.merge_keyword(p_from uuid, p_into uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_from text;
  v_into text;
  v_records integer;
begin
  if not public.is_volunteer() then
    raise exception 'Only a content expert or an administrator can merge terms.' using errcode = '42501';
  end if;
  if p_from = p_into then
    raise exception 'A term cannot be a variant of itself';
  end if;

  -- Both rows locked for the length of the merge.
  select term into v_from from keywords where id = p_from for update;
  select term into v_into from keywords where id = p_into for update;
  if v_from is null or v_into is null then
    return null;
  end if;

  update keywords set preferred_id = p_into where id = p_from;

  with moved as (
    update items i
    set keywords = (
      select coalesce(array_agg(s.k order by s.first_at), '{}')
      from (
        select u.k, min(u.ord) as first_at
        from unnest(array_replace(i.keywords, v_from, v_into)) with ordinality as u(k, ord)
        group by u.k
      ) s
    )
    where i.keywords @> array[v_from]
    returning i.id
  )
  insert into item_events (item_id, actor_id, action, changes)
  select moved.id, auth.uid(), 'edited',
         jsonb_build_object('keyword_merged', jsonb_build_object('from', v_from, 'into', v_into))
  from moved;
  get diagnostics v_records = row_count;

  return jsonb_build_object('from', v_from, 'into', v_into, 'records', v_records);
end;
$$;
revoke all on function public.merge_keyword(uuid, uuid) from public, anon;
grant execute on function public.merge_keyword(uuid, uuid) to authenticated;

commit;
