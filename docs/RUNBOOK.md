# Runbook — IJHC Heritage Portal

For whoever is holding this at 02:00. No context assumed.

| | |
|---|---|
| Live site | https://archive.indianjews.org |
| Hosting | Vercel, project `ijhc-heritage-portal`, team `indianjews` (deploys every push to `master`; it is the cron home, `CRON_HOME=1`) |
| Legacy (deprecated) | `heritage-portal-snowy.vercel.app` — the original developer's personal deployment. Not production; do not deploy to it or diagnose from it |
| Database + files | Supabase project `llfwnitakmhuyexvqvft` (`ijhc-heritage-portal`), eu-central-1 |
| Code | `heritage-portal/` in this repository. `../project/` is the old demo — **never deploy it** |
| Secrets | `.env.local`, not in git. Vercel holds its own copy in project settings |

---

## Is it actually broken?

Run these before changing anything. All four should answer as shown.

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://archive.indianjews.org/
curl -s -o /dev/null -w '%{http_code}\n' https://archive.indianjews.org/portal
curl -s https://archive.indianjews.org/portal | grep -oE 'href="/portal/[0-9a-f-]{36}"' | sort -u | wc -l
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://archive.indianjews.org/api/analyze -H 'content-type: application/json' -d '{"path":"x"}'
```

Expected: `200`, `200`, `9` or more, `400`. A `500` on the first two, or
anything other than `400` on the last, is a real fault.

The third check counts links to record pages rather than grepping for the
"records published" line. React splits that line across text nodes in the
server-rendered HTML, so a grep for it matches nothing however the site is
behaving — a check that always fails is worse than no check. Counting links
also measures the thing that matters: records a visitor can actually open.

**Most likely cause, in order:** an expired or rotated Supabase key; Gemini
returning 503 (this is common and only breaks the analysis step, not the site);
Supabase paused for inactivity on the free plan.

---

## Roll the code back

The safest action and almost always the right first one. It does not touch data.

```bash
npx vercel rollback --yes --scope indianjews
```

That promotes the previous production deployment. To pick a specific one:

```bash
npx vercel ls ijhc-heritage-portal --scope indianjews
npx vercel promote <deployment-url> --scope indianjews
```

**Verify after:** re-run the four checks above. The site should serve the
previous build within about a minute.

### If you need to rebuild from source instead

```bash
cd heritage-portal
git log --oneline -10            # find the commit you want
git checkout <sha>
npm ci                           # the lockfile is the pinned set — do not npm install
npm run verify                   # typecheck + lint + tests + build, all must pass
npx vercel link --yes --scope indianjews --project ijhc-heritage-portal   # once per checkout
npx vercel --prod --yes --scope indianjews
```

---

## Roll the database back

**A code rollback does not undo a migration.** Migrations are in
`supabase/migrations/`, applied in order. The recent ones and what undoes each:

| Migration | What it did | To undo |
|---|---|---|
| 0049 | `requeue_failed_readings(batch, item)` (SECURITY DEFINER, checks `is_volunteer()`): a batch's failed readings — one item's or all — back to `queued`, `retry_count` reset, videos and decided/binned records excluded, an item event each. **Not applied automatically** — until it is, the "Retry AI" buttons on /review/upload-status answer 503; nothing else changes | `drop function if exists public.requeue_failed_readings(uuid, uuid);` — tested against Postgres 16 |
| 0050 | Google Drive folder import: `archive_batches.skipped_files` (jsonb, the files left out at inspection) and `import_settings` (the batch answers); table `gdrive_import_items` (one row per Drive file: `item_key`, `role` media/text, `drive_file_id`, `folder_path`, `status` pending/processing/imported/failed, `attempts`, `error_reason`, `item_id`, `result`). RLS: experts and administrators read; writes are the service role's only. **Not applied automatically** — until it is, the import routes answer 503 `migration_required` and /review/upload-status shows browser uploads as before | `drop table if exists public.gdrive_import_items; alter table public.archive_batches drop column if exists import_settings; alter table public.archive_batches drop column if exists skipped_files;` — tested against Postgres 16 |
| 0052 | Personal space and attribution: `attributed_user_id` (→ profiles, on delete set null) on `items`, `archive_batches`, `staging_drafts`; owner = `coalesce(attributed_user_id, uploaded_by)`; RLS `items_owner_select` + `item_files_owner_select` (any signed-in account reads its own items and their files, pending included; no owner write policy); `contributor_delete_requested` / `_note` / `_requested_at` on `items` (a note is required) with a partial index, and trigger `items_clear_contributor_delete_request` (function `clear_contributor_delete_request()`) that clears them when the item leaves `pending`, so a note never reaches a published, anon-readable row; `author_id` on `record_comments` and `record_corrections` (no column grant: server-only). **Not applied automatically. Apply it before deploying PR #34**: without it the shared paths keep working (files, the Drive import, the public record page), but My Space, attribution, deletion requests, the contributor badge and signed-in comments fail on the missing columns | `drop policy if exists items_owner_select on public.items; drop trigger if exists items_clear_contributor_delete_request on public.items; drop function if exists public.clear_contributor_delete_request(); drop policy if exists item_files_owner_select on public.item_files; alter table public.record_comments drop column if exists author_id; alter table public.record_corrections drop column if exists author_id; alter table public.items drop constraint if exists items_contributor_delete_note_needed, drop constraint if exists items_contributor_delete_note_len, drop column if exists contributor_delete_requested, drop column if exists contributor_delete_note, drop column if exists contributor_delete_requested_at, drop column if exists attributed_user_id; drop index if exists public.items_uploaded_by_idx; alter table public.archive_batches drop column if exists attributed_user_id; alter table public.staging_drafts drop column if exists attributed_user_id;` — applied after 0001–0051, RLS exercised, undone and re-applied on Postgres 16 |
| 0053 | Family sharing and its permissions: on `profiles`, `sharing_blocked` (no new links, and every existing link stops resolving), `unapproved_sharing_mode` disabled/temporary/permanent with `unapproved_sharing_expires_at` (constraint `profiles_unapproved_sharing_expiry_check`: temporary ⇔ an end date; `profiles_unapproved_sharing_mode_check`), `sharing_updated_at`/`sharing_updated_by`; no new policy on `profiles`, so `profiles_admin_update` (0007) stays the only way to change them (a self-update changes 0 rows); `share_links` (random 43-character base64url `token`, unique; `owner_id` → profiles on delete cascade; `mode` single/selection/tags; `tag_filters` 1–20 only for tags; `tag_match_mode` and/or; `revoked_at`) and `share_link_items` (→ share_links and items, on delete cascade; PK `(share_link_id, item_id)`); anon has no grant at all, signed-in people read only their own (`share_links_owner_select`, `share_link_items_owner_select`) and write nothing — the server routes create and revoke with the service role. **Not applied automatically. Apply it before deploying PR #35**: without it everything else keeps working, `/share/*` answers the calm 404, `/api/my-shares` and the administrators' sharing controls answer 503 `migration_required`, and the accounts screen shows every account as "sharing allowed, pending-item sharing off" | `drop table if exists public.share_link_items; drop table if exists public.share_links; alter table public.profiles drop constraint if exists profiles_unapproved_sharing_expiry_check, drop constraint if exists profiles_unapproved_sharing_mode_check, drop column if exists sharing_updated_by, drop column if exists sharing_updated_at, drop column if exists unapproved_sharing_expires_at, drop column if exists unapproved_sharing_mode, drop column if exists sharing_blocked;` — applied after 0001–0052, constraints and RLS exercised (anon, two owners, an administrator, a self-unblock attempt), undone and re-applied on Postgres 16 |
| 0054 | My Space banner: `profiles.my_space_banner_image text` (null = automatic pick from `public/images/`, `'none'` = no photograph, else a plain file name), constraint `profiles_my_space_banner_image_check` (a plain name: letters, digits, `.`, `_`, `-`, no `..`, no `/` or `\`, ≤ 128). No new policy: written only by `PATCH /api/my-space/banner` (the caller's own row, service role, file checked against `public/images/`). **Not applied automatically. Apply it before (or after) deploying the My Space redesign**: without it `/my-space` shows the automatic photograph, hides the picker, and the route answers 503 `migration_required` | `alter table public.profiles drop constraint if exists profiles_my_space_banner_image_check, drop column if exists my_space_banner_image;` — applied after 0001–0053, constraint checked (paths, `..`, empty, hidden names refused), RLS checked (a non-admin changes 0 rows, own or other), undone and re-applied on Postgres 16 |
| 0055 | My Space banner from the archive: `profiles_my_space_banner_image_check` re-made to allow, besides the plain file names of 0054, exactly `item:` + a lower-case UUID (still no `/`, `\`, `..`). Nothing else changes. **Not applied automatically.** Without it everything works except choosing an archive photograph, which answers 503 `migration_required` | `update public.profiles set my_space_banner_image = null where my_space_banner_image like 'item:%'; alter table public.profiles drop constraint if exists profiles_my_space_banner_image_check; alter table public.profiles add constraint profiles_my_space_banner_image_check check (my_space_banner_image is null or (char_length(my_space_banner_image) between 1 and 128 and my_space_banner_image ~ '^[A-Za-z0-9][A-Za-z0-9._-]*$' and position('..' in my_space_banner_image) = 0));` (the update first: those rows would break the old rule; they fall back to Automatic) — applied after 0001–0054, constraint checked (item:uuid kept; item:../, upper-case, trailing path, other prefixes refused), RLS unchanged (a non-admin changes 0 rows), undone and re-applied on Postgres 16 |
| 0056 | Posters for videos and PDFs: `item_files.thumbnail_path text` (nullable; a browser-made JPEG/WebP ≤ 500 KB under `thumbnails/`), constraint `item_files_thumbnail_path_check` (16–200 characters, no `..`, `^thumbnails(/[A-Za-z0-9][A-Za-z0-9._-]*)+\.(jpg|webp)$`: no leading slash, no empty or dot-led segment); `cancel_archive_batch` re-made (`create or replace`) to also return thumbnails for removal. No new policy or grant. **Not applied automatically.** Without it uploads work as before (a poster is dropped, `createItem` retries the file insert without it), cards show the museum covers, and "Generate preview" answers 503 `migration_required` | `begin;` then re-run 0045's `create or replace function public.cancel_archive_batch(...)` exactly as in `0045_ai_daily_spend.sql` (without the thumbnail union), then `alter table public.item_files drop constraint if exists item_files_thumbnail_path_check; alter table public.item_files drop column if exists thumbnail_path; commit;` (optionally first empty the `thumbnails/` folder of the `heritage` bucket: nothing points at it afterwards) — applied on Postgres 16 over the tables it touches, constraint checked (`/thumbnails/a.jpg`, `thumbnails/../x.jpg`, `thumbnails//a.jpg`, `.png`, `uploads/…`, spaces, dot-led names, trailing `/`, `.JPG` refused; `thumbnails/2026/12/<uuid>.jpg` and `.webp` kept), a cancel returns the pending item's poster and keeps the published one, undone (column and constraint gone, function back) and re-applied, and applying twice is harmless |
| 0057 | AI relevance score, **on `ai_analyses`** (reviewers only by RLS; never on `items`): `ai_relevance_score smallint`, `ai_relevance_decision text`, `ai_relevance_community text`, `ai_relevance_reason text`, `ai_relevance_reason_he text`, one constraint `ai_analyses_relevance_check` (score 0–100; decision ACCEPT/REVIEW/REJECT and always the score's band — ≥70/40–69/<40 — and present exactly when a score is; community one of Bene Israel, Cochin, Baghdadi, Bene Menashe, General, None; reasons ≤ 160 characters). No policy or grant. **Not applied automatically.** Without it: readings save as before (the score is dropped), the /review queue reads without it, no strip, the filter's bands match nothing and "Not assessed yet" matches all | `begin; alter table public.ai_analyses drop constraint if exists ai_analyses_relevance_check; alter table public.ai_analyses drop column if exists ai_relevance_reason_he, drop column if exists ai_relevance_reason, drop column if exists ai_relevance_community, drop column if exists ai_relevance_decision, drop column if exists ai_relevance_score; commit;` — applied on Postgres 16 over `ai_analyses` with its 0002 policy: valid rows kept (92/ACCEPT, the 70/69/40/39/0 edges, all-null), ten bad ones refused (101, -1, 92 REVIEW, 50 ACCEPT, 30 REVIEW, a score without a decision and the reverse, `Bnei Menashe`, lower-case `accept`, a 161-character reason); anon and a non-expert read 0 rows, an expert all; undone (columns gone, rows kept), re-applied, applied twice |
| 0058 | Staging drafts for permitted uploaders (`docs/decisions-own-drafts.md`): a pending account **inside its Collection Upload window** (`can_archive_upload()`) reads and edits only the staging drafts it created. One function `owns_staging_draft(draft, editable)` (security definer) and eight policies beside 0051's: `staging_drafts_owner_read`, `staging_drafts_owner_update`, `staging_folders_owner_read`/`_owner_all`, `staging_items_owner_read`/`_owner_all`, `staging_files_owner_read`/`_owner_update`. No grant changes (owners edit what experts edit; status, copies, re-owning stay service-role). **Not applied automatically.** Without it: the routes still let a permitted uploader create (service role) but their own session reads nothing, so the workbench says the draft was not found — apply it with the deploy | `begin; drop policy if exists staging_drafts_owner_read on public.staging_drafts; drop policy if exists staging_drafts_owner_update on public.staging_drafts; drop policy if exists staging_folders_owner_read on public.staging_folders; drop policy if exists staging_folders_owner_all on public.staging_folders; drop policy if exists staging_items_owner_read on public.staging_items; drop policy if exists staging_items_owner_all on public.staging_items; drop policy if exists staging_files_owner_read on public.staging_files; drop policy if exists staging_files_owner_update on public.staging_files; drop function if exists public.owns_staging_draft(uuid, boolean); commit;` — applied on Postgres 16 over the real 0043 + 0051: two windowed accounts each see only their own draft, folder, item and file; an account whose window closed sees nothing and edits nothing; an expert sees all four and edits any; anon is refused; an owner renames and arranges their own draft but cannot touch another's (0 rows; an insert into another's draft is refused by RLS), cannot re-own, change status or delete (no grant), and cannot edit once it is publishing (still reads it); undone (owners see 0, drafts kept), re-applied, applied twice |
| 0059 | The text in an item and reviewer translations (`docs/decisions-item-text.md`): `items.item_text` + `item_text_lang` (CHECK `items_item_text_check`: non-blank, ≤ 60,000; language ≤ 40 and only with text); `item_translations_field_check` re-created with `'item_text'`; `ai_analyses.translations jsonb` (CHECK `ai_analyses_translations_check`: an object, ≤ 400,000 bytes); `review_item_with_text(...the 13 review_item parameters..., p_item_text, p_item_text_lang)` (security invoker; revoked from public/anon, granted to authenticated). No policy changes. **Not applied automatically.** Safe either side of the deploy: without it readings save without translations, the reviewer card still works from `item_translations`, a decision that carries item text is saved without the text (logged), and the portal shows no "Text in this item" | `begin; drop function if exists public.review_item_with_text(uuid, item_status, text, item_category, text, community, text, text[], text, text, text, access_level, jsonb, text, text); alter table public.ai_analyses drop constraint if exists ai_analyses_translations_check; alter table public.ai_analyses drop column if exists translations; delete from public.item_translations where field = 'item_text'; alter table public.item_translations drop constraint if exists item_translations_field_check; alter table public.item_translations add constraint item_translations_field_check check (field in ('title', 'description', 'provenance', 'period', 'origin_place', 'transcript')); alter table public.items drop constraint if exists items_item_text_check; alter table public.items drop column if exists item_text_lang, drop column if exists item_text; commit;` — applied on Postgres 16 over stubs of 0016/0023/0024: an expert adopts text in the same transaction as the decision (stored trimmed, with its language); a non-expert gets null and the item is unchanged; blank clears text and language; the old `review_item` still works; language without text and text over 60,000 are refused; anon reads a published item's `item_text` and its `item_text` translation but not its `transcript` row, and nothing once unpublished; an unknown field and a non-object `translations` are refused; anon reads no `ai_analyses`; undone (items and transcript rows kept), re-applied, applied twice |
| 0051 | Advanced Archive Upload drafts: `staging_drafts`, `staging_folders`, `staging_items`, `staging_files`, and `staging_save_draft()` (one save = one transaction with a version check; security invoker). RLS: experts and administrators only; column grants keep status, copies and publishing to the service role. **No new bucket or Storage policy**: files live under `staging/` in the private `heritage` bucket. **No new pg_cron job**: `gdrive-import` also copies staging Drive files. **Not applied automatically** — until it is, `/api/staging/*` answers 503 and the Drive worker runs archive imports exactly as before | Remove staged objects first (Storage → heritage → `staging/`, or for each draft `DELETE /api/staging/drafts/[id]`), then `drop function if exists public.staging_save_draft(uuid, integer, text, jsonb, jsonb, jsonb, jsonb); drop table if exists public.staging_files, public.staging_items, public.staging_folders, public.staging_drafts;` — tested against Postgres 16 |
| 0048 | `ai_queue_runs`: a row per queue run that reached the server (caller vercel-cron/external, counts and reasons; 30 days kept); RLS experts read. **Not applied automatically** — until it is, runs are not recorded and /review/upload-status shows no last-run line; the queue itself is unaffected | `drop table if exists public.ai_queue_runs;` — only the trace is lost |
| 0047 | `keywords_admin_update` replaced by `keywords_expert_update` (experts and administrators may update `keywords`, only `branch_key` and `preferred_id`); `merge_keyword(from, into)` (SECURITY DEFINER, checks `is_volunteer()`): links the variant and moves every record from the old spelling to the preferred one in one transaction, with an `edited` event per record. Delete unchanged (administrators). **Not applied automatically** — until it is, a content expert's place/split answer 404 (honestly, instead of the old silent "done") and every merge answers 503 `migration_required`; an administrator's place/split still work | `begin; drop function if exists public.merge_keyword(uuid, uuid); drop policy if exists keywords_expert_update on public.keywords; create policy keywords_admin_update on public.keywords for update to authenticated using (is_admin()) with check (is_admin()); grant update on public.keywords to authenticated; commit;` — tested against Postgres 16; merges already made stay made |
| 0046 | `duplicate_enrichments`: a known file sent again with different text, kept against the existing record for /review/duplicates (status queued_ai / pending_review / auto_dismissed / merged / rejected; AI what's-new, merged and web drafts with sources; `ai_claimed_at` lease; unique per record and normalized-text hash). RLS: experts and administrators only. **Not applied automatically** — until it is, a duplicate with new text on /archive-upload answers 503 `migration_required` (everything else uploads), the queue skips the duplicate check, and /review/duplicates shows the "apply 0046" notice | `drop table if exists public.duplicate_enrichments;` — **loses every text waiting for review; export them first** (`select * from public.duplicate_enrichments where status in ('queued_ai','pending_review');`) |
| 0045 | `ai_daily_spend` (one row per Israel date: tokens, estimated USD, `cap_alert_sent_at`; RLS administrators read, service role writes, nothing for anon/pending/experts), `increment_ai_daily_spend()` (atomic add, service role only) and `cancel_archive_batch()` (SECURITY DEFINER, checks `is_admin()`, deletes a batch's unpublished items and the batch, returns counts and storage paths). **Not applied automatically** — until it is, spend is not recorded and the cap is not enforced (one `[spend]` warning per server instance), `/review/upload-status` tells administrators the ledger is missing, and "Cancel & delete upload" answers 503 | `begin; drop function if exists public.cancel_archive_batch(uuid); drop function if exists public.increment_ai_daily_spend(date, bigint, bigint, numeric); drop table if exists public.ai_daily_spend; commit;` — forgets the spend history (the cap restarts from zero); deleted batches stay deleted |
| 0044 | `archive_batches` (one per `/archive-upload` submission: pause, Israel-time active hours, `last_processed_at`; RLS experts read/update four columns, no anon/pending access), `items.archive_batch_id`, and `item_archive_paths` (each archive item's folder path — its own experts-only table, because every column of a published `items` row is readable by `anon`). **Not applied automatically** — until it is, `/archive-upload` answers 503 `migration_required` when it starts a batch, `/review/upload-status` shows the "apply 0044" notice, and the queue cron reads as before with no batch filter | `begin; drop table if exists public.item_archive_paths; alter table public.items drop column if exists archive_batch_id; drop table if exists public.archive_batches; commit;` — forgets every batch, its hours and pause, and every folder path; items and readings stay. The code then behaves as before 0044 except that `/archive-upload` cannot start a batch: roll the code back too |
| 0043 | `profiles.archive_upload_from` / `archive_upload_until` (date, check: both null or both set with from ≤ until) and `public.can_archive_upload()` (SECURITY DEFINER, authenticated only): experts/admins always, `pending` only when the Israel date is inside the window. **Not applied automatically** — until it is, experts and admins can still use `/archive-upload` and every pending account is refused; saving a window in /manage/accounts fails | `begin; drop function if exists public.can_archive_upload(); alter table public.profiles drop constraint if exists profiles_archive_upload_window, drop column if exists archive_upload_from, drop column if exists archive_upload_until; commit;` — pending accounts lose their windows; items already uploaded stay, as `pending` |
| 0042 | `record_reports` table (private problem reports from record pages): RLS experts read + decide open rows, no anon grant, no view. **Not applied automatically** — until it is, sending a report fails with the ordinary "could not be sent" message; comments and corrections are unaffected | `begin; drop table if exists public.record_reports; commit;` — **destroys received reports; export them first** |
| 0041 | `queued` added to the `analysis_status` enum (bulk upload). Not wrapped in a transaction (ALTER TYPE ADD VALUE). **Not applied automatically** — until it is, `/api/items/bulk-upload-item` answers 503 `migration_required` and saves nothing | An enum value cannot be dropped. Retire it with `update public.ai_analyses set status = 'failed', error = 'Queued reading cancelled.' where status = 'queued';` — then it is unused |
| 0040 | `item_files.backed_up_at` (nullable) + partial index `item_files_not_backed_up` on `created_at` where it is NULL. **Not applied automatically** — run it in the SQL editor before the code; until then the Drive file phase answers `filePhase: "unavailable"` and the table backup still runs | `begin; drop index if exists public.item_files_not_backed_up; alter table public.item_files drop column if exists backed_up_at; commit;` — only loses the "already copied" marks; later runs re-upload every file |
| 0037 | collector credit columns, `keyword_candidates.source/item_id`, `record_comments` (+ public view), `record_corrections` | Drop the two tables and the view; the columns are safe to leave. Code from 20.10 needs them |
| 0036 | `items.uploaded_by`, `can_edit_published`, owner rule on items/item_fields/item_families/item_translations policies, `review_drafts`, `similar_review_terms` | Restore the previous policy bodies from 0007/0012/0023 (`is_volunteer()`), drop `review_drafts`. Code from 20.10 needs them |
| 0035 | `ai_analyses.retry_count`, `last_retry_at`, `claim_reading_retry()` | Drop the function; columns safe to leave |
| 0034 | `item_duplicates`, `item_contributors`, duplicate functions, restore trigger on `items` | Drop trigger `restore_duplicate_files` first, then functions and tables |
| 0022 | `items.contributor_id` → `ON DELETE SET NULL` | Re-add the constraint without `on delete set null`. Safe to leave in place |
| 0021 | Vocabulary gained `branch_key`, `preferred_id`, `external_id` + a trigger | Columns are additive. `drop trigger keywords_variant_flat on keywords;` disables the variant rule without data loss |
| 0020 | `contributors` + `contributor_families` created; `items.contributor_key` dropped | **Not reversible without the backup.** `contributor_key` held HMACs that cannot be recomputed for deleted rows |
| 0018/0019 | The bin: `deleted_at`, `deleted_by`, `deleted_reason` | Additive. Clearing `deleted_at` on every row restores the pre-bin behaviour |
| 0017 | `items.contributor_email` dropped, moved to a table | **Not reversible without the backup** |
| 0015 | Published-record policies widened to `authenticated` | `alter policy items_public_select on items to anon;` and the two siblings |

**0017 and 0020 dropped columns. Those are the ones the backup exists for.**

## Restore data

```bash
cd heritage-portal
ls backups/                            # newest directory is the most recent run
npx tsx scripts/backup.ts --verify     # confirms the newest run is readable and complete
```

Each `backups/<timestamp>/` holds one JSON file per table and a `files/`
directory with every stored object, its storage path flattened with `__` in
place of `/`. `manifest.json` holds the expected row and byte counts.

Restoring is deliberately manual — there is no one-command restore, because a
restore is never routine and should be done by someone reading the data first.
Load a table with the service-role key and the JSON for that table, in the
order they appear in `TABLES` in `scripts/backup.ts` (parents before children).

**Take a fresh backup before restoring anything.** A restore over live data is
itself destructive.

### The quiet-hours AI queue (`/api/cron/process-pending-ai`, every 10 minutes)

Items from `/review/bulk-upload` and `/archive-upload` are saved without
calling the model; each image's and PDF's `ai_analyses` row is `queued`. This
cron reads a few of them each night. Only on the deployment with `CRON_HOME=1`,
only with `CRON_SECRET`. A record with any reading still `queued` (and none
failed) is kept off `/review` until it is read; `/review/upload-status` shows
the waiting ones, batch by batch.

**Archive batches (0044).** A reading in an archive batch is tried only when
the batch is not paused and the Israel hour of the run is inside the batch's
active hours (`09–17` = 09:00–17:59; `22–07` wraps midnight; empty = any
hour). Readings with no batch (bulk upload) are always eligible. The run's
allowance is shared round-robin: no-batch first, then batches by
`last_processed_at`, oldest first. Experts pause, resume and set hours on
`/review/upload-status`.

The schedule is **every 10 minutes**, from a **Supabase `pg_cron` job** that
calls `GET /api/cron/process-pending-ai` through `pg_net` with
`Authorization: Bearer <CRON_SECRET>`, so daytime hours such as 09–17 work.
The job lives in the Supabase project, not in `supabase/migrations`. The
GitHub Actions workflow `.github/workflows/ai-queue.yml` that did this before
is **disabled** (its section below is kept for reference). The daily Vercel
cron (`vercel.json`, 23:30 UTC) stays as a fallback; Vercel's free plan allows
only daily crons. Two runs at once are harmless: each reading is claimed with
a conditional update. `pg_cron` does not wait for a run to finish, so the
claim lease is what keeps overlapping calls apart.

**Google Drive folder import (0050).** Experts and administrators paste a
shared folder at the top of `/archive-upload` (`#drive-import`; the old
`/review/import-drive` redirects there), see what can and cannot be imported
(with a CSV of the files left out), answer the same batch questions as a local
upload and start. A
second `pg_cron` job then calls `GET /api/cron/process-gdrive-import`, which
copies the files into Storage and creates the archive items; their AI reading
is then queued like any archive upload.

*Setting up the Drive API key (once):*

1. Google Cloud Console → the Center's project → "APIs & Services" → "Library"
   → **Google Drive API** → Enable.
2. "Credentials" → "Create credentials" → **API key**. Under "API
   restrictions" choose "Restrict key" → **Google Drive API** only.
   Application restrictions: none (Vercel has no fixed IP); the key reads only
   files shared as "Anyone with the link".
3. Vercel → project `ijhc-heritage-portal` → Settings → Environment Variables
   → `GOOGLE_DRIVE_API_KEY` = the key, Production (and Preview if wanted).
   **Never** with a `NEXT_PUBLIC_` prefix. Redeploy. Without it the screen
   answers "not set up yet" (503 `not_configured`) and the worker skips
   (`stopReason: not_configured`).

*The worker's pg_cron job (once, SQL editor; the secret is read from Vault,
never written here):*

```sql
-- once: store CRON_SECRET in Vault (type the value in the dashboard: Project
-- Settings → Vault, name `cron_secret`), or reuse the secret the AI-queue job reads.
select cron.schedule(
  'gdrive-import',
  '*/5 * * * *',
  $$
  select net.http_get(
    url := 'https://archive.indianjews.org/api/cron/process-gdrive-import',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    timeout_milliseconds := 300000
  );
  $$
);
-- pause / remove it
select cron.unschedule('gdrive-import');
```

Each run takes up to 25 items for at most 220 s. A file Drive answers 403/404
for (unshared, deleted) fails at once; a 5xx, network or Storage error sends
the item back to the queue for the next run, 3 attempts in all. Check it:

```sql
select status, count(*) from public.gdrive_import_items group by status;
select folder_path, file_name, error_reason, attempts from public.gdrive_import_items where status = 'failed' order by updated_at desc limit 50;
```

The details of each failure are in `problems` (place `drive import`).

**Staging drafts (0051).** The Advanced Archive Upload keeps drafts before
publishing. Their files are copied into `staging/{draft_id}/` in the `heritage`
bucket at once (local: signed upload; Drive: the `gdrive-import` job, after
ordinary Drive imports, same budget), so changes in Drive later cannot break a
draft. Publishing moves each included item's pages to the normal archive paths
and then deletes `staging/{draft_id}/`. Check them:

```sql
select status, count(*) from public.staging_drafts group by status;
select copy_status, count(*) from public.staging_files group by copy_status;
-- drafts left in 'publishing' (a call that stopped half-way): publish again to resume
select id, title, updated_at from public.staging_drafts where status = 'publishing';
```

The screens (PR #29): experts and administrators see "Saved staging drafts" on
`/archive-upload` and work in `/archive-upload/workbench/[id]`. Until `0051` is
applied both say so (503) and the rest of the page works. A draft left in
`publishing` reopens with "Retry failed items" / Publish, which resumes it. A
"Someone else saved this draft" banner means two people edited at once: the
later one reloads and redoes their change. PR #29 adds no migration; to undo
it, revert the PR (drafts already created stay and can be deleted from the
list).

**Checking the pg_cron trigger** (SQL editor):

```sql
-- the job, its schedule, and whether it is active
select jobid, jobname, schedule, active from cron.job;
-- recent firings of the job inside the database
select jobid, status, return_message, start_time from cron.job_run_details order by start_time desc limit 20;
-- what the server answered (pg_net keeps responses for a short while only)
select id, status_code, timed_out, error_msg, created from net._http_response order by created desc limit 20;
-- the runs that reached the route (caller 'external' = pg_net)
select ran_at, caller, summary from public.ai_queue_runs order by ran_at desc limit 20;
```

A 401 in `net._http_response` means the `CRON_SECRET` the job sends differs
from Vercel's. A `pg_net` request gives up after its `timeout_milliseconds`;
check that runs still finish (`ai_queue_runs.summary.elapsedMs` up to ~220 s)
rather than assuming it.

**How a run stays inside Vercel's 300 seconds.** Before claiming each next
item — a reading or a duplicate-text check — the run checks the clock: once
`AI_QUEUE_SOFT_LIMIT_MS` (default `220000`, 220 s; allowed 30–260 s) has
passed since it began, it stops claiming and answers
`stopReason: "time_budget_reached"`. Nothing left behind is marked: it stays
`queued` for the run ten minutes later. A reading started just before the
limit still ends by its own deadline, 280 s after the run began, and the
duplicate-text check is bounded by the same deadline — so the function always
answers before 300 s. Because of this guard, `AI_QUEUE_PER_RUN` may go up to
**20** (default 4; **15 recommended** once billing allows): a heavy run is cut
by the clock, not by the function's limit.

| Variable | Default | Allowed | Meaning |
|---|---|---|---|
| `AI_QUEUE_PER_RUN` | `4` | 0–20 | at most this many items per run (0 switches the queue off) |
| `AI_QUEUE_SOFT_LIMIT_MS` | `220000` | 30000–260000 | stop claiming new items this long after the run began |

At 15 a run and a run every 10 minutes, the queue can start up to 90 items an
hour — still within `AI_DAILY_BUDGET` for anonymous and pending uploads, and
within `AI_DAILY_USD_CAP` for everyone.

**Who `AI_DAILY_BUDGET` holds (15.12.2026).** Only readings on records
uploaded by anonymous contributors and pending accounts (including archive
batches a pending account created) count against it and are held by it.
Readings on records a content expert or an administrator uploaded — the bulk
upload, and their archive batches — are neither counted nor held: they may
take the whole `AI_QUEUE_PER_RUN` every run. That cap stays for
everyone: it keeps a run inside the function's five minutes. The busy check
stays too. The live reading (`/api/analyze`) follows the same rule: an
anonymous or pending contributor's reading is refused once today's count
reaches `AI_DAILY_BUDGET` (the upload still goes through, without a reading).

**The hard USD cap (0045).** Every Gemini call — readings, translations, the
web-search background — adds its `usageMetadata` tokens and an estimated
price to today's row of `ai_daily_spend` (Israel date). When today's estimate
reaches `AI_DAILY_USD_CAP` (default `50`), every call is refused until
midnight Israel time: the queue answers `skipped: "cap_reached"`, a live
upload is told the reading resumes tomorrow, and a reading cut off mid-run is
put back in the queue. The administrators (every `admin` profile) get one
email that day, through the archive's ordinary mail (`GMAIL_USER` /
`GMAIL_APP_PASSWORD`); if mail is not configured, nothing is sent and the
next check tries again. `/review/upload-status` shows administrators today's
estimate and the cap.

| Variable | Default | Meaning |
|---|---|---|
| `AI_DAILY_USD_CAP` | `50` | stop calling Gemini for the day at this estimated USD |
| `GEMINI_PRICE_INPUT_PER_M` | `0.5` | USD per million input tokens (prompt, images, PDFs) |
| `GEMINI_PRICE_OUTPUT_PER_M` | `3` | USD per million output tokens, thinking included |
| `GEMINI_PRICE_SEARCH_PER_CALL` | `0.035` | USD per call grounded with Google Search |

The prices are **estimates**: defaults are the Gemini 3 Flash list prices as
of this change, rounded up. Check them against Google's current price list
for `GEMINI_MODEL` and set the variables; the cap is only as good as they
are. The ledger never decreases. To lift the cap for the rest of a day, raise
`AI_DAILY_USD_CAP` and redeploy; to see today's row:

```sql
select * from public.ai_daily_spend order by spend_date desc limit 7;
```

**Former trigger: the GitHub Actions workflow (disabled).** Kept for reference, and as a way back if `pg_cron` ever has to be turned off. **Setting up the workflow (once).** In GitHub: the repository → Settings →
Secrets and variables → Actions → New repository secret, twice:

| Secret | Value |
|---|---|
| `PRODUCTION_URL` | `https://archive.indianjews.org` (no trailing path) |
| `CRON_SECRET` | the same value as `CRON_SECRET` in the Vercel project's environment variables |

**Testing it.** Actions → "AI queue (every 10 minutes)" → Run workflow (on
`master`). The run's log and summary show the route's answer — `attempted`,
`stopReason`, `elapsedMs`, `skipped`, `remainingPending`, `enrichments`,
`israelHour`, `batches` — never the secret.
**If the queue looks stuck** (items waiting for days, `/review/upload-status`
warns that the 10-minute run "has not reached the server"): open Actions →
"AI queue (every 10 minutes)". Runs failing at "Check the secrets are set"
mean `PRODUCTION_URL` / `CRON_SECRET` are not set in the repository — the
case on 15–17.12.2026, when only the nightly Vercel fallback read the queue,
`AI_QUEUE_PER_RUN` files a night. The e-mails about failed runs come from
GitHub, not from the archive. Each run that reaches the server is recorded
in `ai_queue_runs` (0048):

```sql
select ran_at, caller, summary from public.ai_queue_runs order by ran_at desc limit 20;
```

A missing secret fails the first step and names it; a wrong `CRON_SECRET`
fails with `unauthenticated` (401); `skipped: "not the cron home"` means
`PRODUCTION_URL` points at a deployment without `CRON_HOME=1`.

GitHub's own limits: a scheduled workflow runs only from the default branch
(`master`), so nothing runs on this schedule until this is merged;
scheduled runs are often a few minutes late at busy times (and GitHub may
skip one when it is overloaded — the next one picks up); and in a public repository
GitHub disables schedules after 60 days with no commits — re-enable it under
Actions if that happens.

Each reading is **one file**, not one item: a ten-page letter is ten readings.
A long `.txt` is given to the model cut at 20,000 characters; the stored text
is never shortened.

It answers with one of:

| Answer | Meaning | What to do |
|---|---|---|
| `attempted: N` | read N queued images or PDFs (each one model call) | nothing |
| `batches: { eligible, paused, outOfHours, read }`, `israelHour` | how the batch windows were judged this run | if `outOfHours` stays high, the batches' hours miss 01:30/02:30 Israel time |
| `skipped: "busy"` | ≥ `AI_QUEUE_BUSY_THRESHOLD` (default 2) live readings in the last 20 minutes — people come first | nothing; tomorrow's run tries again |
| `skipped: "quota_reserve"` | today's usage (US Pacific day, counted from `ai_analyses` like `npm run quota`) plus this run would eat into `AI_QUEUE_RESERVE` (default 8) of `AI_DAILY_BUDGET` (default 20) | nothing, or raise `AI_DAILY_BUDGET` once billing is on |
| `skipped: "disabled"` | `AI_QUEUE_PER_RUN=0` | — |
| `enrichments: { dismissed, forReview, failed }`, `remainingEnrichments` | duplicate texts (0046) checked this run: one Gemini call each, in the same plan and caps as readings; `dismissed` = nothing new, never shown to an expert | if `failed` repeats, look for `[duplicates] background check failed` in the logs; a failed row is retried two hours later |
| `stopReason: "time_budget_reached"` (`elapsedMs`) | the run passed `AI_QUEUE_SOFT_LIMIT_MS` and stopped claiming; the rest waits for the next run | nothing; if every run says so, the readings are slow — lower `AI_QUEUE_PER_RUN`, or leave it: the clock paces it |
| `stopReason: "per_run_cap"` / `"plan_done"` / `"cap_reached"` | stopped at `AI_QUEUE_PER_RUN`; nothing more eligible this run; the daily USD cap was reached mid-run | nothing |
| `skipped: "cap_reached"` | today's estimated Gemini spend reached `AI_DAILY_USD_CAP`; `spend: { usd, capUsd }` | nothing — it resumes after midnight Israel time; the administrators were mailed once |
| `budgetRoom: N` | of the run's readings, how many anonymous/pending ones the budget still allowed | experts' readings are not limited by it |

`remainingPending` is how many queued readings are left. At the default
limits (12 a day), 120 queued files take about ten days; raise
`AI_DAILY_BUDGET` (and `AI_QUEUE_PER_RUN`, max 20) once billing allows, or
run it by hand — "Run workflow" in Actions, or:

```bash
curl -s -H "Authorization: Bearer $CRON_SECRET" https://archive.indianjews.org/api/cron/process-pending-ai
```

- **Automatic retries (17.12.2026).** A queued reading that fails for a
  transient reason — Gemini's empty answer with no stated reason, 429, 5xx,
  a network error, a timeout — goes back to `queued` for the next run instead
  of failing, up to **2 times (3 attempts)**, counted in `retry_count`; its
  `error` says "A temporary failure; trying again in the next run (attempt N
  of 3, E-…)". Each retry goes through the plan again, so batch hours, the
  budgets, the 220 s guard and the USD cap all apply. A blocked or unsafe
  answer, an answer too long to hold (`MAX_TOKENS`) or a bad request fails at
  once. Every failure, retried or not, is in `problems` with its code.
- **"Retry AI" (0049).** On `/review/upload-status`, experts and
  administrators can send a failed item — or every failed item of a batch —
  back to the queue; the next 10-minute run reads it with the archive context
  and three fresh attempts. Videos are never requeued.
- **Looking up an `E-…` code.** `select created_at, place, path, message,
  detail from public.problems where code = 'E-…';` or, as an administrator,
  `/manage/problems?code=E-…`. An empty Gemini answer now reads like
  `Gemini returned an empty response (model …; finishReason …; blockReason
  …; candidates …; tokens prompt … / output … / thinking …)`. No
  `maxOutputTokens` is set: the model's own maximum applies, and an answer
  that fills it is reported as "longer than one answer can hold", with its
  tokens — no longer as an empty answer.
- A claimed reading becomes `pending` with `last_retry_at` as its lease. A run
  that dies mid-read leaves it `pending`; after two hours the ordinary retry
  (`/api/cron/reread`) reads it as abandoned. A failed queued reading is an
  ordinary failed reading from then on (retry button, nightly retry).
- Video files are never sent to the model and get no reading. A record with a
  video file or a YouTube link is read from its images/PDFs and the expert's
  notes, with an `<attached-media>` note telling the model the recording
  exists and must not be described.
- A YouTube-only item (no image) has nothing to read; it waits for an expert.

### Upload pacing (`/api/uploads/sign`)

Every file is signed before it goes to storage. Anonymous visitors (and
pending accounts without an archive-upload window) may sign 12 a minute per
IP address; content experts, administrators and pending accounts inside
their window 300 per 10 minutes, per person. When the limit is reached the
route answers 429 with `Retry-After`, and the upload screens wait that long
and carry on by themselves, saying so on screen ("carrying on in N
seconds…"). Until 17.12.2026 the 12-a-minute limit applied to everyone and
an archive upload stopped every 12 files. The limiter is in memory, per
server instance.

### The nightly off-site copy (`/api/cron/backup`, 21:45 UTC)

It runs only on the deployment with `CRON_HOME=1` and only with the
`CRON_SECRET` bearer token. Where it writes depends on the environment:

| Set | Destination | What it writes |
|---|---|---|
| `BACKUP_GDRIVE_WEBHOOK_URL` + `BACKUP_GDRIVE_SECRET` | private Google Drive folder, via the Apps Script bridge (wins over S3) | `<date>/tables/<table>.json` for every table, then `<date>/manifest.json`; media files once each under `files/<storage path>` (needs migration 0040) |
| `BACKUP_S3_*` | S3-compatible bucket | `<prefix>/<date>/database.json.gz`, plus `<prefix>/files/<path>` once per file |
| neither | nothing | answers `configured: false` |
| only one of the two Drive variables, or a URL that is not `https://script.google.com/macros/s/…/exec`, or a secret under 32 characters | nothing | answers **500 `backup_misconfigured`** and logs a problem |

Every table is counted with `count: 'exact'` before it is read in 1000-row
pages. A table that reads short is listed under `database.short` and logged.

**Drive specifics.**
- `manifest.json` is written last, and only when every table uploaded and
  none read short. **A dated folder without `manifest.json` is an incomplete
  run — do not restore from it.**
- After a complete run the oldest run folders (named `YYYY-MM-DD`) beyond the
  newest 14 are trashed (Drive's bin, recoverable for 30 days). Other folders
  in the backup folder are never touched. A failed run never prunes.
- **Media files** (images, PDFs, audio, video from the `heritage` bucket) go
  to a permanent `files/` folder that mirrors the bucket
  (`uploads/2026/08/<uuid>-scan.jpg` → `files/uploads/2026/08/<uuid>-scan.jpg`).
  It is never inside a dated folder, so pruning never reaches it; restore a
  file from `files/` + its `storage_path`.
- Files go **incrementally**: `item_files.backed_up_at` is set only after the
  bridge confirms the upload. Each run takes the oldest unmarked files, at
  most 20, with whatever budget the tables left, and starts no file with
  under 8 s left (under 20 s for one over 8 MB). A failed file stays NULL
  and is retried on a later night. Only masters are copied, not
  `preview_path` renditions, which can be rebuilt from them.
- **Size limit: 25 MB per file.** An Apps Script Web App takes a request body
  of about 50 MB, and base64 adds a third. Larger files are never
  downloaded; they are listed under `filesSkippedOversize`, and one problem
  per run names them. Back those up with `scripts/backup.ts` or the S3
  destination. They stay in `filesRemaining`, so that number does not reach
  0 while any exist.
- File-phase fields in the response: `filesBackedUp`, `filesFailed`,
  `filesSkippedOversize`, `filesRemaining` (exact count of files with no
  off-site copy yet), and `filePhase`: `done`, `budget` (time ran out;
  tomorrow continues), or `unavailable` (migration 0040 not applied).
- At 20 files a night the first pass over an existing bucket takes
  (number of files ÷ 20) nights. Run the cron by hand (below) to speed it up;
  each call continues where the last stopped.
- **Re-uploads:** a file whose upload timed out on our side may still have
  reached Drive. It is not marked, so it is sent again on a later night.
  Whether that replaces or duplicates the Drive copy depends on the Apps
  Script's `upload` (it should replace a file of the same name in the same
  folder).
- A failed upload is logged in `/manage/problems` with the bridge's reason.
  The secret and the deployment id are redacted from every message.
- The response's `stopped: "budget"` means the 45-second budget ran out
  before every table was sent; tomorrow's run starts again from the first
  table.

Check it by hand (from a machine with the secret, never in a chat):

```bash
curl -s -H "Authorization: Bearer $CRON_SECRET" https://archive.indianjews.org/api/cron/backup
```

**Rotating the bridge secret:** set the new value in the Apps Script's
properties and in Vercel's `BACKUP_GDRIVE_SECRET` together, then redeploy;
one run fails in between if they disagree.

---

## The museum design (public pages)

Since PR #33 the home page `/`, the archive search `/portal` and every record
`/portal/[id]` use the museum design for everyone (it began as an
administrators' preview in PRs #30–#31; the preview switch, its cookie
`ijhc_ui_preview` and `POST /api/ui-preview` are gone, and a leftover cookie
in a browser does nothing). The work areas and the other pages keep the
working look in the same header, which always has a Home link.

**Hero photograph.** `public/images/hero-synagogue.jpg` (1920×1080, about
380 KB). It is an `<img>` (`object-cover`, centred, requested first,
decorative) in a frame whose size never depends on it; it fades in once
loaded, and if it is missing or fails the indigo arch gradient shows with no
broken-image icon. A dark scrim keeps the white headline readable on any
picture. To replace it, keep the name and stay under ~400 KB (for example
`convert in.jpg -strip -resize 1920x -interlace JPEG -quality 72 out.jpg`).

**The search URL** keeps its parameter names (`q`, `category`, `kind`, `period`,
`community`, `keyword`, `page`, …); repeated `keyword` params mean several tags,
all required.

**Roll back the design:** revert the PR (`npx vercel rollback` for an immediate
fix). No data is involved.

**Upload names.** The screens are called **Quick Upload / העלאה מקוצרת**
(`/review/bulk-upload`) and **Collection Upload / העלאת אוסף**
(`/archive-upload`); the URLs, API paths and code names did not change. New
batches without a folder name are called "Collection Upload <date>"; older
batches keep their saved names.

## Personal space, attribution and deletion requests (0052)

- **My Space** (`/my-space`): any signed-in account sees what belongs to it,
  `coalesce(attributed_user_id, uploaded_by)`: its own uploads, and Collection
  Uploads an expert attributed to it. Pending items can be edited (words only:
  title, notes, period, place, community; never tags, files, status, category
  or attribution — the item's tags stay as they are) or flagged for deletion with a note, through
  `PATCH /api/my-items/[id]`.
- **Attribution**: experts pick the account in the Collection Upload form (all
  three paths: local, Drive, Advanced Upload), or change it later on
  `/review/upload-status` (a whole batch and its items) or at the top of
  `/review/[id]` (one item). Clearing it gives the items back to the uploader.
- **Deletion requests** show as a crimson strip on the `/review` card, a
  "Deletion requests (N)" filter, and a banner at the top of the review screen.
  Bulk approval never approves them (the server answers 409 per item). The
  request is cleared by the database when the item is decided; its note stays in
  the item's history (`item_events`).

```sql
-- open deletion requests, oldest first
select id, title, contributor_delete_requested_at, left(contributor_delete_note, 80)
from public.items where contributor_delete_requested and deleted_at is null order by 3;
-- whose space an item is in
select id, title, coalesce(attributed_user_id, uploaded_by) as owner from public.items where id = '<item id>';
```

## My Space banner photographs (0054, 0055)

- **Adding a landscape:** put a `.jpg`, `.jpeg`, `.png` or `.webp` in
  `public/images/` (a plain file name: letters, digits, `-`, `_`, `.`), commit
  and deploy. It appears in every person's picker at once, and accounts on
  "Automatic" may get it (the pick is a stable hash of the account over the
  sorted files, so adding a file can move some accounts to another photograph).
  Its name is the file name made readable (`kerala-backwaters.jpg` → "Kerala
  backwaters"); give it a proper English and Hebrew name in `KNOWN` in
  `src/lib/my-space/banner.ts`. Files named like a logo, icon or favicon are
  left out. Keep each photograph web-sized (~1920 px wide, < 500 KB).
- **Legibility:** the scrim over each photograph is computed on the server from
  the photograph itself (indigo over warm, umber over cool; as dark as needed
  for white and gold text to reach 4.6:1 over every sampled pixel). Nothing to
  tune by hand.
- **Removing a photograph:** accounts that chose it fall back to the gradient,
  those on Automatic to another photograph. Nothing breaks.
- **Archive photographs (0055):** anyone can also pick any published archive
  photograph from the picker's search (stored as `item:<uuid>`). It is checked
  every time the banner is drawn: if the item is later unpublished, binned or
  loses its picture, that person's banner quietly returns to Automatic. Its
  scrim is measured from the stored file the first time (per server).

```sql
-- who chose which banner (archive choices grouped)
select case when my_space_banner_image like 'item:%' then '(an archive photograph)' else coalesce(my_space_banner_image, '(automatic)') end as banner, count(*)
from public.profiles group by 1 order by 2 desc;
```

## Family share links and sharing permissions (0053)

- **What a link shows.** One item, a selection (up to 200) or every item of the
  owner's matching tags (AND or OR). Published items show their public record
  and a link to it. Pending items appear only while the owner holds the
  pending-item permission, and then as **files only** ("Item 3", its pages; no
  title, words, tags or link). Anything else (rejected, binned, given to
  someone else) disappears by itself. Each visit and each file is checked again.
- **Who can share.** Every registered account whose sharing is not blocked,
  contributors' `pending` accounts included. Without the pending-item
  permission (off by default) a link shows published items only. Links are
  made in My Space (`/my-space`, PR #36): "Share" on an item, the selection
  basket ("Share selected (N)", kept across filters, up to 200), or "Share by
  tags" (AND by default, OR from two tags, with a live count). "My shared
  links" lists them with Copy link, Open preview and "Remove link", which offers
  **Deactivate** (the address stops at once; the link stays listed, without
  pictures, and "Renew link" brings it back at the same address — not while the
  account is blocked) or **Delete permanently** (the row and its items are
  deleted; the address never works again; it leaves the list). A deactivated
  link can also be deleted permanently from its card.
- **Administrators** (`/manage/accounts` → "Manage sharing" on every account, waiting contributors included):
  block or unblock sharing (blocking switches every link off at once; with
  active links it asks, and can also revoke them for good), and set the
  pending-item permission: Off, Temporary (7 or 30 days, or a date; at most a
  year) or Permanent. An expired temporary permission shows as "expired" and
  needs no action.
- **Privacy.** `/share/*` and its files are `noindex, nofollow`, `private,
  no-store`, `no-referrer`, and disallowed in `robots.txt`. Files are 2-minute
  signed URLs behind `/api/shares/[token]/files/[id]`; a revoked link's files
  stop at once.

```sql
-- an account's sharing, and who changed it last
select email, role, sharing_blocked, unapproved_sharing_mode, unapproved_sharing_expires_at, sharing_updated_at,
       (select email from public.profiles a where a.id = p.sharing_updated_by) as changed_by
from public.profiles p where email = '<e-mail>';
-- active links per account
select p.email, count(*) from public.share_links l join public.profiles p on p.id = l.owner_id
where l.revoked_at is null group by 1 order by 2 desc;
-- revoke one link at once (by the path's token), or every link of an account
update public.share_links set revoked_at = now(), updated_at = now() where token = '<token>' and revoked_at is null;
update public.share_links set revoked_at = now(), updated_at = now() where owner_id = '<profile id>' and revoked_at is null;
```

## "You already uploaded this file" (own duplicates, 24.12.2026)

No migration, no setting, nothing to apply. Standard and Quick Upload ask
`POST /api/uploads/own-duplicates` which picked files the signed-in person
already has among their own live records, and skip those unless "Upload it
anyway" is ticked. `POST /api/items` and `/api/items/bulk-upload-item` refuse
(409 `own_duplicate`) a record whose every file is already theirs, and remove
the just-uploaded copies. Rule and reasons: `docs/decisions-own-duplicates.md`.

- **Check after deploy:** signed in as a contributor, upload a photograph on
  `/upload`; pick it again → "You already uploaded this file", link to My Space,
  file skipped; tick "Upload it anyway" → a second record. Signed out → no
  notice. The new record now shows in that contributor's My Space (standard
  uploads record any signed-in uploader since this change; older ownerless
  records are not backfilled).
- **Undo:** revert the PR. Nothing in the database depends on it; records
  created meanwhile keep their `uploaded_by`, which is correct.
- **If the check misbehaves** (e.g. a slow `item_files` lookup): the browser
  treats any failure of the route as "no matches" and uploads as before; the
  server backstop throws only when every file matched.

## Posters for videos and PDFs (0056)

The uploader's browser draws a poster — a video's opening frame (about 15% in,
at most 1 s) or a PDF's first page — and sends it beside the file: a JPEG or
WebP, at most 960 px wide and 500 KB, under `thumbnails/` in the private
`heritage` bucket (`src/lib/files/make-thumbnail.ts`, loaded only when a video
or PDF is uploaded; pdf.js's worker is served from `/vendor/`, copied by
`scripts/copy-opencv.mjs`). Nothing runs on the server but checks.

- **Apply 0056** in the Supabase SQL editor (undo in the table above). Before
  it: uploads are unaffected, posters are simply not kept.
- **Check after deploy:** upload a short MP4 and a PDF on `/upload` → their
  cards on `/review` show a picture with a "Video"/"PDF" mark; an audio file
  shows the parchment "Audio recording" cover. On an older video, `/review/[id]`
  → "Generate preview" (or "Use the paused frame" after pausing) → "Preview
  saved". Signed out, open `/api/files/<id>?poster` of a pending item → 403.
- **Where it can fail quietly:** a browser that cannot decode a codec (HEVC in
  Chrome/Firefox), an encrypted PDF, or a slow disk (5 s video, 10 s PDF
  guards): no poster, the upload goes on; the cover card shows instead.
- **Privacy:** `/api/files/<id>?poster` runs every check the file itself runs
  (published, owner, expert, bin = admin) and only then signs the poster; the
  share route serves `?poster` only for a file the link shows now.
- **Clean-up:** a record destroyed from the bin, a refused own duplicate, an
  archive-wide duplicate skip and a cancelled batch all remove posters too.
  A poster that fails its read-back (not JPEG/WebP, over 500 KB) is deleted.

## AI relevance score (0057)

The reading that already runs for every file (one Gemini call: `src/lib/ai/gemini.ts`) now also returns a
`relevance` object judged by the IJHC rubric (`src/lib/ai/relevance.ts`): a score 0–100, its band
(ACCEPT ≥ 70, REVIEW 40–69, REJECT < 40 — always computed from the score), the community and a reason
of up to ten words in English and in Hebrew. No extra call. **Advisory only:** nothing reads it to decide.

- **Apply 0057** (undo in the table above). Before it, everything works without the score.
- **Where it shows:** `/review` cards (a strip: score · band, community, reason) and the relevance filter;
  `/review/[id]` ("AI Relevance Assessment"). Experts and administrators only.
- **Check after deploy:** read a new item (upload, Quick Upload, or "Read again" on `/review/[id]`) → its
  card shows the strip; signed out, nothing anywhere carries it; the `/api/analyze` response a contributor's
  browser receives holds only `relevanceSeal`, an opaque string.
- **The live reading on /upload:** the score leaves `/api/analyze` only sealed (AES-256-GCM, key derived from
  the service-role key, bound to the file's path, 24 h) and `/api/items` opens it; a score sent in the clear
  is ignored. Rotating the service-role key only voids seals of uploads in flight (they save without a score).
- **Older items** have no score until read again.

### Backfilling the score for older readings (one time, manual)

`scripts/backfill-relevance.ts` scores readings made before 0057. Needs `NEXT_PUBLIC_SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY` and `GEMINI_API_KEY` in the shell (or `.env.local`, which never overrides them).

```bash
npx tsx scripts/backfill-relevance.ts --dry-run      # counts only: no model call, no write
npx tsx scripts/backfill-relevance.ts --limit=5      # a small real run; check the five cards on /review
npx tsx scripts/backfill-relevance.ts                # the review queue (--status=all adds approved records)
```

- Scores only the reading the screens show, only when it finished, by the real model, with no score; the
  update is guarded by `ai_relevance_score is null`, so a rerun or a parallel reading never overwrites.
- Writes the five `ai_relevance_*` columns only: never `items`, never another column, never a new row.
  Records with no reading row, a queued/running or failed reading, or a simulated (`mock`) one are counted
  and left alone (a reading scores itself when it runs).
- One small call per record (the same rubric, schema, normaliser and model as the reading), through the
  metered client: the daily spend cap applies and stops the run. `--delay-ms` (default 1200) spaces the
  calls; 429/5xx are retried after 2, 4 and 8 s; other failures are logged by id and the run goes on.
- A record with almost no text also sends a small picture of itself (poster, preview, or an original image
  ≤ 4 MB) from Storage.
- Undo (scores only, nothing else is touched): `update public.ai_analyses set ai_relevance_score = null,
  ai_relevance_decision = null, ai_relevance_community = null, ai_relevance_reason = null,
  ai_relevance_reason_he = null where item_id in (…);` with the record ids the run printed (one per
  `[n/N] <id> →` line; keep the output: `… | tee backfill-relevance.log`).

#### From GitHub Actions (no local setup)

Workflow **"Backfill AI relevance (manual)"** (`.github/workflows/backfill-relevance.yml`) runs the same script.
It only ever runs when started by hand.

1. Repository secrets (Settings → Secrets and variables → Actions → New repository secret):
   `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (always), `GEMINI_API_KEY` (for a real run; a
   dry run works without it). A missing one fails the run at once, naming it.
2. Actions → "Backfill AI relevance (manual)" → **Run workflow**, on `master`. The defaults are safe:
   `dry_run` ticked, `status` pending, `limit` 5, `delay_ms` 1200.
3. Run it three times, as locally: the dry run (defaults); then untick `dry_run` with `limit` 5 and check
   those cards on `/review`; then untick `dry_run` and **empty** `limit` for everything (`status` all adds
   approved records).
4. Each run's counts or closing line are in its summary; the full log — one `[n/N] <id> →` line per record
   updated, and the id of every failure — is the artifact `backfill-relevance-log-<run id>`, kept 30 days.
   Download it before undoing (the undo above takes those ids).

Inputs are checked before anything runs (limit empty or a whole number; delay 0–60000) and reach the shell
only as environment variables. Two runs never overlap (concurrency group `backfill-relevance`; a second one
waits). Permissions: read the repository only. The job stops after 180 minutes; a run cut short is safe to
start again (scored readings are skipped).

## Draft uploads and permitted uploaders (0058)

Collection Upload (`/archive-upload`) now has one "Add files" window (this device, or a Google Drive link for
experts), the year and "Date unknown" on one row, the attribution beside the consent, and how files become
items in a closed disclosure at the bottom. The saved drafts moved off it:

- **Staff:** "Draft uploads / העלאות טיוטה" (`/archive-upload/drafts`, in the archive menu) lists every draft.
- **Anyone who may use Collection Upload:** "My draft uploads" in My Space (`/my-space#my-drafts`), their own only.
- **Apply 0058** with this deploy (undo in the table above). Before it, a permitted uploader can start a draft
  but their workbench says it was not found; staff are unaffected.
- **Check after deploy:** as a pending account inside its window, choose files → "Organize in Advanced Upload"
  → the workbench opens with no "attribute to user" and no `/review` links; My Space lists the draft; another
  account's draft URL answers "not found"; `/archive-upload/drafts` sends them to My Space. As an expert,
  "Draft uploads" lists both, with who started each.

## Text in this item and reviewer translations (0059)

- **Apply 0059** in the Supabase SQL editor (undo in the table above). It is safe either side of the deploy.
- **What changes for reviewers:**
  - `/review/[id]` shows "In your language / בשפה שלך" with no button: the reading's own Hebrew or English at
    once, and the rest made once per item and language, metered.
  - Below it, "Text in this item (published)" fills only when the reviewer presses "Use the text read from
    the file" or types. It is saved with the decision.
  - The `/review` Approve dialog's "with AI suggestions" previews and adopts the text read when the record
    has none. "Without AI" never does.
- **What changes for visitors:** `/portal/[id]` shows "Text in this item / טקסט מתוך הפריט" when a reviewer
  adopted text. It leads with the visitor's language once translated on publication (the nightly sweep does
  not cover the item text; republishing the record translates it again), and keeps the text as written in a
  disclosure.
- **Check after deploy:**
  1. As an expert, open a pending record that has OCR text: Hebrew lines appear (or "Translating…", then
     lines); "הצג מקור" swaps back.
  2. Press "Use the text read from the file" and approve. On `/portal/[id]`, in Hebrew and in English, the
     section shows, and the disclosure holds the original.
  3. Signed out, `/portal/[id]` of a record without adopted text shows no section.
- **Cost:** the reading asks for two short translations in the same call (no extra call). Opening a record
  adds at most one translation call per item and language, ever, under the daily cap.

## Rollback triggers

Roll back if any of these is true:

| Trigger | Measured how |
|---|---|
| `/` or `/portal` returns 5xx | the checks above |
| The portal shows fewer published records than the day before | the third check above |
| Any file on a published record 404s or 403s | open a record page, check the image loads |
| A contributor's upload fails at submit | the browser console on `/upload` |
| The review screen is reachable without signing in | `curl -o /dev/null -w '%{http_code}' …/review` must be `307` |

Gemini returning 503 is **not** a rollback trigger. It breaks the analysis step
only; contribution still works and the archive still serves.

---

## Who to call

Inon. There is no on-call rota and no second maintainer — which is itself worth
fixing and is recorded in the go-live report.

---

## What has no rollback

- **Purging a record from the bin** destroys the row and its file in storage.
  Only the backup brings it back, and only as far as the last run.
- **Erasing a contributor** is permanent. Their records survive and are
  unlinked; the person's name and address are gone.
- **Removing a vocabulary term** leaves the word on records already catalogued
  but makes it unchoosable, so the next review saved on one of those records
  drops it.

Each of these asks for confirmation and names what will be lost before it acts.
