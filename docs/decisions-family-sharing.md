# Family share links and sharing permissions (0053)

Decided with the project owner for PR 3 of 4 of the museum series
(23.12.2026). It changes who can do what, so it is recorded here
(`AGENTS.md`, rule 5). PR #35 built the database, the rules, the APIs, the
public viewer and the administrators' controls; PR #36 the screens in My Space
where people make and manage their links. Neither changed who may share.

## Who may share

| Who | May | Where it is enforced |
|---|---|---|
| **Any registered account** — a contributor's `pending` account, a content expert or an administrator — whose sharing is not blocked | create links to items it owns (`coalesce(attributed_user_id, uploaded_by)`), list and revoke its own | `canCreateShareLinks` in `POST /api/my-shares`; ownership re-checked per item; RLS: owners read only their own links, nobody writes them directly |
| The same, while an administrator's **pending-item permission** lasts (temporary until a date, or permanent) | include its own pending items, shown as files only | `canShareUnapprovedItems`, checked at creation **and on every view and every file** |
| Administrators only | block or unblock an account's sharing (optionally revoking every link), set the pending-item permission | `PATCH /api/manage/accounts/[id]/sharing` (401/403 for everyone else, experts included); `profiles_admin_update` (0007) is the only UPDATE policy on `profiles` |
| Anyone holding a link | see what it resolves to now, and those files | `/share/[token]` and `/api/shares/[token]/files/[id]`, resolved with the service role from the exact token; anon has no access to the tables |

**Contributors share too (decided 23.12.2026, before PR #35 was merged).**
Ordinary contributors keep `pending` accounts, so limiting sharing to roles an
administrator grants would have left them out. Instead every registered
account may create links unless an administrator blocks it. This is safe
because what a link shows is limited separately: the pending-item permission
is off by default, so a contributor's link shows only items already published —
exactly what the public portal shows. Administrators see and manage sharing on
every account on `/manage/accounts`, contributors' included: block someone who
misuses it, or grant a donor temporary or permanent pending-item sharing.

## What a link may show

- **Published** (accepted, public, catalogued, not binned): the public record —
  title, period, place, category, archive tags, files, and a link to
  `/portal/[id]`. Nothing the portal would not show.
- **Pending, with the permission**: an opaque "Item N" and its files (id, type,
  page order). Never the title, words, AI text, tags or tag suggestions,
  category, period, place, file names, deletion note or record link. A pending
  item can be found by a tags link through its own tag suggestions, which are
  still never shown.
- **Pending without the permission, and everything else** (rejected, shadow
  gallery, restricted, binned, reassigned to another owner): left out without a
  trace — no entry, no count.
- **A revoked link, or an owner who is blocked or whose account is gone**: the
  same calm 404 as a link that never existed.

## Unchanged on purpose

- My Space offers only what the server would show: an item that a link would
  leave out (pending without the permission, not public, declined) cannot be
  chosen, and the tags dialog counts with the server's own rules.
- Blocking does not delete links; unblocking brings back those not deactivated.
- An owner removes a link in one of two ways (24.12.2026): **deactivate** —
  the address stops at once, the link stays in their list without pictures,
  and they can **renew** it at the same address (never while an administrator
  has blocked their sharing) — or **delete permanently**, which deletes the row
  and its items so the address can never work again.
- There is no separate admin audit table: who changed an account's sharing last,
  and when, is kept on the account (`sharing_updated_by`, `sharing_updated_at`).
