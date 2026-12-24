# Personal space, attribution and contributor edits (0052)

Decided with the project owner for PR 2 of 4 of the museum series
(23.12.2026). It changes who can do what, so it is recorded here
(`AGENTS.md`, rule 5).

## Who owns an item

`coalesce(items.attributed_user_id, items.uploaded_by)`. An upload belongs to
whoever made it, unless an expert attributed it (a Collection Upload made for a
donor), in which case it belongs to the donor's account and appears in the
donor's space, not the expert's. Since 24.12.2026 a standard `/upload` records
any signed-in uploader, not only experts (`docs/decisions-own-duplicates.md`).

## New rights

| Who | May | Where it is enforced |
|---|---|---|
| Any signed-in account (pending included) | read its own items, pending ones included, and their files | RLS `items_owner_select`, `item_files_owner_select`; `/api/files/[fileId]` owner check; `/my-space` server guard |
| The item's owner, while it is `pending` | edit its words (title, notes, period, place, community; not tags, since 24.12.2026); send, change or withdraw a deletion request with a note | `PATCH /api/my-items/[id]` (owner + `pending`, checked again inside the UPDATE); no RLS write policy at all |
| Content experts and administrators | look up registered accounts by name or e-mail (id, name, e-mail only); attribute a Collection Upload, a batch or an item to an account | `GET /api/users/search`, the batch/draft/item routes; the same edit rule as the record (`canEditRecord`) for a single item |

## Unchanged on purpose

- Contributors never change files, status, category, attribution or anything
  after an expert's decision (409); after publication they use the record's
  comments and corrections.
- The category and the archive's tags stay the expert's: a contributor's tags
  are suggestions (`contributor_keywords`), made at upload. Since 24.12.2026 a
  contributor cannot add or edit tags from My Space at all: the edit carries
  only the words, a body with `tags` is refused, and the tags already on the
  item are never written.
- Nothing about one person's items is visible to another non-expert.
- A deletion request is a request: only an expert deletes or rejects. Bulk
  approval skips such items.
- "From item contributor" is computed on the server from `author_id` (readable
  by no client role); an anonymous comment is never marked on the public page.
