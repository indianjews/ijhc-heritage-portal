-- 0052 — Personal space and attribution (PR 2 of 4 of the museum series).
--
-- 1. Attribution. A Collection Upload made by an expert on behalf of a donor
--    can be attributed to the donor's account. `attributed_user_id` on the
--    batch, the staging draft and every item it creates. An item belongs to
--    a person when
--        coalesce(items.attributed_user_id, items.uploaded_by) = that person
--    so ordinary uploads and Quick Uploads stay the uploader's, and attributed
--    Collection Uploads become the donor's (and leave the expert's space).
--
-- 2. Owners can read their own items, pending ones included (and their
--    files), and nothing of anyone else's. They write nothing directly: edits
--    of a pending item's text and deletion requests go through server routes
--    that check ownership and `status = 'pending'`.
--
-- 3. A contributor's critical deletion request on a pending item, for the
--    review queue; cleared by a trigger once an expert decides, so the note
--    never reaches a published (anon-readable) row.
--
-- 4. Comments and corrections remember the signed-in account that wrote them
--    (`author_id`), so a note from the item's own contributor can be marked.
--    No role is granted the column: it is read only by the server.
--
-- Additive only. Undo SQL is in docs/RUNBOOK.md.

-- ── 1. attribution ──────────────────────────────────────────────────────────
alter table public.items
  add column if not exists attributed_user_id uuid references public.profiles(id) on delete set null;
alter table public.archive_batches
  add column if not exists attributed_user_id uuid references public.profiles(id) on delete set null;
alter table public.staging_drafts
  add column if not exists attributed_user_id uuid references public.profiles(id) on delete set null;

create index if not exists items_attributed_user_idx on public.items (attributed_user_id) where attributed_user_id is not null;
create index if not exists items_uploaded_by_idx on public.items (uploaded_by) where uploaded_by is not null;

comment on column public.items.attributed_user_id is
  'The account this item was uploaded for (Collection Upload on a donor''s behalf). Owner = coalesce(attributed_user_id, uploaded_by). Set by experts through server routes only.';

-- ── 2. owners read their own ───────────────────────────────────────────────
-- Any signed-in account, whatever its role: a contributor, a pending account
-- inside an upload window, an expert looking at their own uploads. The bin is
-- excluded: a binned record is an administrator's.
create policy items_owner_select on public.items
  for select to authenticated
  using (deleted_at is null and coalesce(attributed_user_id, uploaded_by) = auth.uid());

create policy item_files_owner_select on public.item_files
  for select to authenticated
  using (exists (
    select 1 from public.items i
    where i.id = item_id and i.deleted_at is null and coalesce(i.attributed_user_id, i.uploaded_by) = auth.uid()
  ));
-- Deliberately absent: any owner UPDATE/DELETE/INSERT policy. The existing
-- volunteer policies are unchanged; a contributor cannot change status,
-- attribution, approval fields or files from the client.

-- ── 3. deletion request ────────────────────────────────────────────────────
alter table public.items
  add column if not exists contributor_delete_requested boolean not null default false,
  add column if not exists contributor_delete_note text,
  add column if not exists contributor_delete_requested_at timestamptz;

alter table public.items
  add constraint items_contributor_delete_note_len
    check (contributor_delete_note is null or char_length(contributor_delete_note) <= 2000),
  add constraint items_contributor_delete_note_needed
    check (not contributor_delete_requested or char_length(btrim(coalesce(contributor_delete_note, ''))) > 0);

-- Every column of a published row is readable by anon (see 0044's note on
-- item_archive_paths), and a deletion note can hold a private reason. So the
-- request ends with the expert's decision: leaving `pending` clears it, in the
-- database, whatever path made the change. The note stays in item_events
-- (experts only), written when the contributor sent it.
create or replace function public.clear_contributor_delete_request()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.status = 'pending' and new.status is distinct from 'pending' then
    new.contributor_delete_requested := false;
    new.contributor_delete_note := null;
    new.contributor_delete_requested_at := null;
  end if;
  return new;
end $$;
revoke all on function public.clear_contributor_delete_request() from public, anon, authenticated;
create trigger items_clear_contributor_delete_request
  before update of status on public.items
  for each row execute function public.clear_contributor_delete_request();

create index if not exists items_contributor_delete_idx
  on public.items (contributor_delete_requested_at)
  where contributor_delete_requested = true and deleted_at is null;

-- ── 4. who wrote a comment or a correction ────────────────────────────────
alter table public.record_comments
  add column if not exists author_id uuid references public.profiles(id) on delete set null;
alter table public.record_corrections
  add column if not exists author_id uuid references public.profiles(id) on delete set null;
-- No grant: the existing column grants (0037) do not include it, so anon and
-- authenticated cannot read it; the server compares it with the item's owner.
