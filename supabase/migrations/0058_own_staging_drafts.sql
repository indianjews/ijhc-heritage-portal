-- 0058 — A permitted uploader works on their own staging drafts.
--
-- Decision (24.12.2026, docs/decisions-own-drafts.md): a non-expert account
-- that may use Collection Upload now (`can_archive_upload()`, 0043: a pending
-- account inside its dated window) may create, arrange, describe and publish
-- staging drafts — but only the drafts it created itself (`created_by`), and
-- only while its permission lasts. Content experts and administrators keep
-- every draft (0051, unchanged).
--
-- Only policies are added; no grant changes, so a permitted uploader edits
-- exactly the columns an expert does (the arrangement and the descriptions),
-- and creating, copying, Storage, deleting and publishing stay with the
-- service role behind routes that check the same rule. No policy here names
-- another person's draft: ownership is `created_by = auth.uid()`, checked by
-- `owns_staging_draft()` (security definer, so the child tables' policies do
-- not recurse through the drafts' own RLS). Undo SQL is in docs/RUNBOOK.md.

begin;

create or replace function public.owns_staging_draft(p_draft uuid, p_editable boolean default false)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.can_archive_upload() and exists (
    select 1 from staging_drafts d
    where d.id = p_draft and d.created_by = auth.uid()
      and (not p_editable or d.status = 'draft')
  );
$$;
revoke all on function public.owns_staging_draft(uuid, boolean) from public, anon;
grant execute on function public.owns_staging_draft(uuid, boolean) to authenticated;

-- Drafts: read your own; edit your own while it is a draft (never re-owned).
drop policy if exists staging_drafts_owner_read on public.staging_drafts;
create policy staging_drafts_owner_read on public.staging_drafts for select to authenticated
  using (created_by = auth.uid() and public.can_archive_upload());
drop policy if exists staging_drafts_owner_update on public.staging_drafts;
create policy staging_drafts_owner_update on public.staging_drafts for update to authenticated
  using (created_by = auth.uid() and status = 'draft' and public.can_archive_upload())
  with check (created_by = auth.uid() and status = 'draft' and public.can_archive_upload());

-- Folders and items: read your own draft's; arrange them while it is a draft.
drop policy if exists staging_folders_owner_read on public.staging_folders;
create policy staging_folders_owner_read on public.staging_folders for select to authenticated
  using (public.owns_staging_draft(draft_id));
drop policy if exists staging_folders_owner_all on public.staging_folders;
create policy staging_folders_owner_all on public.staging_folders for all to authenticated
  using (public.owns_staging_draft(draft_id, true)) with check (public.owns_staging_draft(draft_id, true));

drop policy if exists staging_items_owner_read on public.staging_items;
create policy staging_items_owner_read on public.staging_items for select to authenticated
  using (public.owns_staging_draft(draft_id));
drop policy if exists staging_items_owner_all on public.staging_items;
create policy staging_items_owner_all on public.staging_items for all to authenticated
  using (public.owns_staging_draft(draft_id, true)) with check (public.owns_staging_draft(draft_id, true));

-- Files: read your own draft's; move them between items while it is a draft.
drop policy if exists staging_files_owner_read on public.staging_files;
create policy staging_files_owner_read on public.staging_files for select to authenticated
  using (public.owns_staging_draft(draft_id));
drop policy if exists staging_files_owner_update on public.staging_files;
create policy staging_files_owner_update on public.staging_files for update to authenticated
  using (public.owns_staging_draft(draft_id, true)) with check (public.owns_staging_draft(draft_id, true));

commit;
