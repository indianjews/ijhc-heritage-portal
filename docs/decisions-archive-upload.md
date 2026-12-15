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
function. The queue runs every hour (GitHub Actions, 09.12.2026; the daily
Vercel cron stays as a fallback), so any batch hours are met by a run; the
daily room still caps how much is read per day.
