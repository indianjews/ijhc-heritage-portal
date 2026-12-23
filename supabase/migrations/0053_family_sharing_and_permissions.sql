-- 0053 — Family sharing and its permissions (PR 3 of 4 of the museum series).
--
-- 1. Per-account sharing permissions, set by administrators only:
--    `sharing_blocked` stops new links AND every existing link at once (the
--    viewer checks the owner on every request); `unapproved_sharing_mode`
--    (disabled | temporary | permanent, temporary with an expiry) lets an
--    account show its pending items as files-only previews. Who changed them
--    last, and when, is kept on the row (there is no separate admin audit log).
--    The only UPDATE policy on profiles is `profiles_admin_update` (0007):
--    nobody edits these on their own account.
--
-- 2. `share_links` (a random, unguessable token; single item, a selection,
--    or every owned item matching tags) and `share_link_items`.
--    Anon has no access at all: /share/[token] and its files are resolved on
--    the server with the service role after matching the exact token, and the
--    owner reads their own links. Nobody writes them directly: creating and
--    revoking go through server routes that check ownership and permissions.
--
-- Additive only. Undo SQL is in docs/RUNBOOK.md.

-- ── 1. permissions on the account ──────────────────────────────────────────
alter table public.profiles
  add column if not exists sharing_blocked boolean not null default false,
  add column if not exists unapproved_sharing_mode text not null default 'disabled',
  add column if not exists unapproved_sharing_expires_at timestamptz,
  add column if not exists sharing_updated_at timestamptz,
  add column if not exists sharing_updated_by uuid references public.profiles(id) on delete set null;

alter table public.profiles
  add constraint profiles_unapproved_sharing_mode_check
    check (unapproved_sharing_mode in ('disabled', 'temporary', 'permanent')),
  add constraint profiles_unapproved_sharing_expiry_check
    check ((unapproved_sharing_mode = 'temporary') = (unapproved_sharing_expires_at is not null));

comment on column public.profiles.sharing_blocked is
  'Administrators only (profiles_admin_update). True: no new share links, and every existing link stops resolving.';

-- ── 2. share links ─────────────────────────────────────────────────────────
create table if not exists public.share_links (
  id uuid primary key default gen_random_uuid(),
  token text not null unique check (char_length(token) between 40 and 64 and token ~ '^[A-Za-z0-9_-]+$'),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text check (title is null or char_length(title) <= 120),
  mode text not null check (mode in ('single', 'selection', 'tags')),
  tag_filters text[] not null default '{}',
  tag_match_mode text not null default 'and' check (tag_match_mode in ('and', 'or')),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint share_links_tags_need_filters check (mode <> 'tags' or cardinality(tag_filters) between 1 and 20),
  constraint share_links_only_tags_filter check (mode = 'tags' or cardinality(tag_filters) = 0)
);
create index if not exists share_links_owner_idx on public.share_links (owner_id, created_at desc);

create table if not exists public.share_link_items (
  share_link_id uuid not null references public.share_links(id) on delete cascade,
  item_id uuid not null references public.items(id) on delete cascade,
  sort_order integer not null default 0,
  primary key (share_link_id, item_id)
);
create index if not exists share_link_items_item_idx on public.share_link_items (item_id);

alter table public.share_links enable row level security;
alter table public.share_link_items enable row level security;

-- Anon: nothing, not even a policy to fall through (no enumeration of tokens).
revoke all on public.share_links from anon;
revoke all on public.share_link_items from anon;
-- Signed in: read only, and only their own; every write is the server's.
revoke insert, update, delete on public.share_links from authenticated;
revoke insert, update, delete on public.share_link_items from authenticated;

create policy share_links_owner_select on public.share_links
  for select to authenticated using (owner_id = auth.uid());
create policy share_link_items_owner_select on public.share_link_items
  for select to authenticated using (exists (
    select 1 from public.share_links l where l.id = share_link_id and l.owner_id = auth.uid()
  ));
