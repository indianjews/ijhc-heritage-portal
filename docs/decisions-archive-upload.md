# Archive upload — the permission decision (26.11.2026)

Rule 5 of `AGENTS.md`: who can do what is decided per stage and recorded here.
This records the request that introduced `/archive-upload` and migration 0043.

## Who may use `/archive-upload`

| Account | Access |
|---|---|
| Anonymous | Never. Sent to sign in. |
| `pending` with no window | Never. The no-access page says so. |
| `pending` with a window (`archive_upload_from` ≤ today ≤ `archive_upload_until`, Israel calendar, both ends inclusive) | Yes, for this screen only. |
| `pending` before or after the window | Never. The no-access page names the dates. |
| `volunteer` (content expert), `admin` | Always. |

Only administrators set, change or clear a window (`/manage/accounts`, pending
accounts only). The check constraint keeps both dates set or both empty, with
from ≤ until.

## What a window does **not** open

A window is not a role. The account stays `pending`, so every guard built on
`getCurrentVolunteer()` / `getCurrentAdmin()` still refuses it:
`/review`, `/review/bulk-upload`, `/review/corrections`, `/manage`, and every
other person's item. Whatever it uploads enters as `pending`, with no category
— never public until a content expert catalogues and approves it in the
workbench. The windowed account gets a receipt link per item, as any
contributor does.

## Where it is enforced (three places)

1. **Database:** `public.can_archive_upload()` (0043, `SECURITY DEFINER`,
   `authenticated` only). The columns are covered by the existing
   admin-only update policy on `profiles` (0007).
2. **Route:** `POST /api/items/archive-upload` calls `getArchiveUploader()`,
   which asks the database. The window columns are written only through
   `PATCH /api/manage/accounts/[id]` (admin).
3. **Render:** the proxy rewrites a refused visit to `/archive-upload/no-access`
   (403). The page checks again. The navigation shows the link only to experts
   (Archive menu) and to pending accounts whose window is open (main bar, after
   Contribute).

Until 0043 is applied, the function does not exist: experts and admins keep
access and every pending account is refused.

## AI

A `.txt` beside the media means the person has already described the item: no
AI reading is created for it. Without one, images and PDFs are `queued` for the
quiet-hours reader (0041). Videos are never read. Nothing calls Gemini while the
person waits.

---

# Archive batches and the background reading (09.12.2026, migration 0044)

The request that introduced archive batches (מאגרים) and `/review/upload-status`.

## Who may do what

| | Anonymous | `pending` (with or without a window) | `volunteer` | `admin` |
|---|---|---|---|---|
| Upload to `/archive-upload` (starts a batch) | no | only inside its window (0043) | yes | yes |
| See batches, their progress, items and folder paths | no | **no** | yes | yes |
| Pause/resume a batch, set its active hours, rename it | no | **no** | yes, any batch | yes, any batch |

Enforced three times: RLS on `archive_batches` / `item_archive_paths`
(`is_volunteer()`, column grants for the four changeable columns, no anon
grant), the routes (`getArchiveUploader` to create, `getCurrentVolunteer` to
change), and the render (`/review/upload-status` refuses a pending account; the
Archive menu link is shown to experts only).

## A .txt no longer skips the reading

Superseding 26.11.2026: images and PDFs are **always** queued for the
background reading. A `.txt` beside them is kept, unchanged, as the item's
`contributor_description` (what experts see as the source text) and is given to
the reading as context, with the folder path. Videos are still never read.

## The folder path is internal

`internal_folder_path` lives in `item_archive_paths`, not on `items`: the anon
key is public, and `items_public_select` lets anyone read every column of a
published row through PostgREST. The path is shown in the expert workbench and
on the status screen, sent to the model, and nowhere else.

## /review waits for the reading

A record with a `queued` reading and no failed one is left out of `/review`
until it is read; a banner says how many wait and links to the status screen.
A failed reading, or none at all (a video), always shows — nothing is left
invisible.

## Throughput is the system's, not the batch's

A batch chooses *when* it may be read; the run decides *how much*:
`AI_QUEUE_PER_RUN` (default 4), the daily room `AI_DAILY_BUDGET − AI_QUEUE_RESERVE`
(20 − 8), the busy check, and a 200-second start budget inside the 300-second
function. The queue runs every 10 minutes (GitHub Actions; hourly from 09.12.2026, every 10 minutes from 22.12.2026, with a 220 s soft time guard; the daily
Vercel cron stays as a fallback), so any batch hours are met by a run; the
daily room still caps how much is read per day.

---

# Spend cap, AI budget by role, duplicates, cancelling a batch (15.12.2026, migration 0045)

## AI_DAILY_BUDGET by role

| Whose record | Counted against `AI_DAILY_BUDGET` | Held by it |
|---|---|---|
| Anonymous contributor | yes | yes — live reading refused at the budget; queued readings only in the room above the reserve |
| `pending` account (an archive batch in its window) | yes | yes |
| `volunteer` (content expert), `admin` | no | no — the bulk upload and their archive batches may use the whole per-run cap |

`AI_QUEUE_PER_RUN` stays for everyone: it is the function's time limit.
Before this change the live reading had no budget at all; it now has one for
anonymous and pending contributors, as asked. "Whose record" is
`items.uploaded_by`'s role; no uploader means anonymous.

## The hard USD cap

Every Gemini call is metered (`meteredClient`). At `AI_DAILY_USD_CAP`
(default $50) of estimated spend for the Israel date, every call stops —
everyone's, experts' included — until midnight, and the administrators get one
email. The ledger is readable by administrators only (RLS), shown to them on
`/review/upload-status`; content experts see only that AI is paused.

## Duplicates on the archive upload

A file whose SHA-256 the archive already holds — on any record not binned or
rejected, or queued for reading — is not uploaded and is reported as skipped.
This is archive-wide, unlike the contributor's upload (PR #6), which warns about
the uploader's own duplicates only. A pending account with a window learns no
more than that its own file is already here: the check answers checksums, never
which record or whose. Administrators — only they — may tick "Allow duplicate
uploads (test mode)"; the route ignores the flag from anyone else.

## Cancelling a batch

Administrators only (the page, the route, and `cancel_archive_batch()`).
Deletes the batch's unpublished items — every status but `accepted` — with
their files, readings and folder paths, and the batch itself; a published item
is never deleted: it stays, detached from the batch. Two confirmations: the
dialog opens on "Don't cancel", and deleting needs an explicit tick.

---

# Duplicates with new text (21.12.2026, migration 0046)

A file the archive already holds (by SHA-256: on a live record, or queued for
reading) arrives again. Unless an administrator ticked the archive upload's
test mode:

| Stage | What came with it | What happens | Cost |
|---|---|---|---|
| 1 | no text | skipped | no record, no AI call; on /archive-upload no upload either |
| 2 | the same text as the record's (`contributor_description` or `description`), or as any text already sent for it — compared after normalization (NFC, line endings, trailing spaces, blank lines) | skipped, reported as already there | no record, no AI call |
| 3 | different text | no record and no second copy of the file; one `duplicate_enrichments` row on the existing record | archive upload: `queued_ai`, one background AI call; standard: `pending_review`, none |

**Who it applies to.** `/archive-upload`: everyone who may use it (the answer
names no record, so a pending account learns only that its own file is
there). `/upload`: **content experts and administrators only** — the
Center's choice of 21.12.2026, keeping PR #6's rule that anonymous and
pending contributors never query the archive; their duplicates still become
records that the existing duplicate flag shows to experts. On `/upload` the
file is already uploaded and read live before it is submitted, so stage 1–2
there save the record and the second copy (removed), not the upload or the
live reading.

**When every file of an archive item is known**, the text is all that is
kept. When only some are, the new files make a record as before and the
text goes with it.

**Who sees and decides.** `/review/duplicates`, the routes and RLS: content
experts and administrators. "Approve & update item" writes the expert's text
to `items.description` — a human decision, so allowed by rule 1 — and on a
published record only for someone who may edit it (an administrator, or the
expert who uploaded or approved it). Every AI action is metered under the
daily USD cap; the background check also obeys batch pause/hours, the role
budget and the per-run cap.

---

# The vocabulary: experts place, merge and split (22.12.2026, migration 0047)

Content experts (`volunteer`) as well as administrators may place a term in
a branch, merge one term into another as a spelling of it, and split a
spelling off again. Deleting a term stays an administrator's. This is what
`/api/manage/keywords` and `/manage/vocabulary` always offered; the database
(`keywords_admin_update`, 0007) let only administrators do it, so an
expert's change matched no row and was reported as done. Now enforced in
three places alike: RLS (`keywords_expert_update`, and only the
`branch_key` and `preferred_id` columns), the route, and the page (delete
shown to administrators only).

**A merge moves every record**, published ones included, in one transaction
with linking the variant (`merge_keyword()`): a change of spelling, not of
content, so it is not limited to the records the expert could otherwise edit
— that limit is what made the old two-step merge stop halfway. Each record
moved gets an `edited` event naming the merge and who made it. A merge the
0021 trigger refuses (a chain of variants, or a term that has variants of
its own) changes nothing.

---

# Upload pacing and the queue's trace (17.12.2026, migration 0048)

**Signing uploads.** 12 a minute per IP address stays for anonymous visitors
and pending accounts without a window: the limit exists against scripts on a
public page. Content experts, administrators and pending accounts inside an
archive-upload window — people the archive already let upload in bulk — get
300 per 10 minutes each, so a folder is not cut into 12-file pieces. When any
limit is reached, the screens wait for the time the server gives and carry on.

**The queue's trace.** Every run of the background reading that reaches the
server is recorded (experts can read it); `/review/upload-status` warns every
expert when the 10-minute run has not arrived for 30 minutes, so a scheduler
that stopped is seen on the archive's own screen, not discovered days later.

---

# Failed readings: automatic retries and "Retry AI" (17.12.2026, migration 0049)

A queued reading that fails for a transient reason (an empty answer with no
stated reason, 429, 5xx, the network, a timeout) is tried again by the queue,
twice, before it is marked failed. Content experts and administrators — the
people who already see `/review/upload-status` — may send failed readings back
to the queue themselves, one item or a whole batch: checked by the route,
by `requeue_failed_readings()` (is_volunteer()), and shown only on that
screen. A requeued reading is read by the queue, never on the spot, so every
budget and limit applies to it.
