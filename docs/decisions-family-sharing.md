# Family share links and sharing permissions (0053)

Decided with the project owner for PR 3 of 4 of the museum series
(23.12.2026). It changes who can do what, so it is recorded here
(`AGENTS.md`, rule 5). The screen for making links is PR 4; this PR is the
database, the rules, the APIs, the public viewer and the administrators'
controls.

## Who may share

| Who | May | Where it is enforced |
|---|---|---|
| An **approved** account (content expert or administrator) whose sharing is not blocked | create links to items it owns (`coalesce(attributed_user_id, uploaded_by)`), list and revoke its own | `canCreateShareLinks` in `POST /api/my-shares`; ownership re-checked per item; RLS: owners read only their own links, nobody writes them directly |
| The same, while an administrator's **pending-item permission** lasts (temporary until a date, or permanent) | include its own pending items, shown as files only | `canShareUnapprovedItems`, checked at creation **and on every view and every file** |
| Administrators only | block or unblock an account's sharing (optionally revoking every link), set the pending-item permission | `PATCH /api/manage/accounts/[id]/sharing` (401/403 for everyone else, experts included); `profiles_admin_update` (0007) is the only UPDATE policy on `profiles` |
| Anyone holding a link | see what it resolves to now, and those files | `/share/[token]` and `/api/shares/[token]/files/[id]`, resolved with the service role from the exact token; anon has no access to the tables |

**"Approved" here means a role an administrator granted** (`volunteer` =
content expert, or `admin`): a `pending` account, including one inside an
archive-upload window, cannot share. Ordinary contributors therefore cannot
share their items until an administrator approves their account. **Open
question for the Center before PR 4:** should contributors whose accounts stay
`pending` be able to share their own published items? Changing that is one
line in `canCreateShareLinks` plus this record.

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
- **A revoked link, or an owner who is blocked or no longer approved**: the
  same calm 404 as a link that never existed.

## Unchanged on purpose

- No share-creation screen yet, and no multi-select basket (PR 4).
- Blocking does not delete links; unblocking brings back those not revoked.
  Revoking is permanent.
- There is no separate admin audit table: who changed an account's sharing last,
  and when, is kept on the account (`sharing_updated_by`, `sharing_updated_at`).
