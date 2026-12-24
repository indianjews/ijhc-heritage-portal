# "You already uploaded this file" — own duplicates, before upload

Decided with the project owner on 24.12.2026. It changes what is recorded about
an upload and what a person is told, so it is recorded here (`AGENTS.md`, rule 5).

## The rule

A file is an **own duplicate** when its SHA-256 matches a file of a record that
belongs to the person uploading it now:

- **owner** = `coalesce(items.attributed_user_id, items.uploaded_by)` (the 0052
  rule): an upload an expert attributed to me is mine; one I made for someone
  else is theirs;
- **live** = status `pending` or `accepted`, and not in the bin
  (`deleted_at` null). Rejected, shadow-gallery and binned records do not count:
  sending a file again after a rejection is a fair second try.

Only the caller's own item ids ever leave the server. Nobody is told that
**someone else** holds the same file (archival decision 25.11.2026: a second
copy brings new context); anonymous visitors are never checked at all.

## What the person sees

Standard Upload (`/upload`) and Quick Upload (`/review/bulk-upload`) hash each
picked file in the browser and ask `POST /api/uploads/own-duplicates` (signed in
only). Each match is marked "You already uploaded this file", with its state and
a link the person may open:

| Record | Contributor | Expert / administrator |
|---|---|---|
| published (accepted, public, categorised) | `/portal/[id]` | `/portal/[id]` |
| otherwise (pending, or approved but not public) | `/my-space` | `/review/[id]` |

A match is **skipped by default**: it is never signed or uploaded, so no
orphan copy reaches Storage. An "Upload it anyway" box (unticked) keeps it.

## The server backstop

`POST /api/items` and `POST /api/items/bulk-upload-item` check again, against
the bytes in storage. When **every** file is an own live duplicate and the body
did not say `allowOwnDuplicates: true`, nothing is created: the route answers
`409 own_duplicate` with the caller's own matches only, and the copies just
uploaded (and their renditions) are removed from storage, best effort. A record
with at least one new file goes ahead as before.

## Who a standard upload belongs to (changed)

Until now `/upload` recorded `uploaded_by` only for experts, so a contributor's
own upload had no owner and never appeared in their My Space. From 24.12.2026
**any signed-in account** is recorded as the uploader. Expert-only behaviour stays
tied to the expert role: the archive-wide duplicate skip (`skipDuplicateFiles`)
and creating vocabulary terms (`ensureKeywords`; a contributor's tags stay
suggestions). Anonymous uploads are unchanged.

**No backfill:** records already stored without an owner stay ownerless.

## Unchanged

Experts' archive-wide duplicate handling (Collection Upload's upfront skip, the
standard upload's skip with `recordDuplicateText`) and `/review/duplicates`.
No migration: the `item_files_checksum` index (0034) serves the lookup.
