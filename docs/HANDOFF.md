# Handoff — active state (Layer 2)

Short on purpose: at most the **last 5 PRs**. Older ones are compressed into
`docs/CHANGELOG_COMPACT.md`. Static facts are in `docs/ARCHITECTURE.md`.
Maintenance rules: `CLAUDE.md` → "Session Memory & Handoff Protocol".

Updated: 21.12.2026 (PR #28)

## Current status

- **`master`:** PRs #18–#27 are merged. PR #28 (`features/staging-workbench-backend`)
  is open.
- **Latest migration:** `0051_staging_workbench.sql` (PR #28), **not applied yet**.
  `0050` and `0049` are applied.
- **10-minute AI queue trigger:** a **Supabase `pg_cron` + `pg_net`** job calling
  `/api/cron/process-pending-ai` with the `CRON_SECRET` bearer (the GitHub Actions
  workflow is disabled; the daily Vercel cron stays as the fallback).
- **Google Drive import (PR #26): live.** `0050` applied, `GOOGLE_DRIVE_API_KEY`
  set in Vercel, and the `gdrive-import` pg_cron job (every 5 minutes) scheduled —
  confirmed deployed in production.
- **Manual steps pending (PR #28):** apply `0051` in the Supabase SQL editor (undo
  SQL in `docs/RUNBOOK.md`). No new bucket, Storage policy or pg_cron job: staging
  lives under `staging/` in the private `heritage` bucket, and the existing
  `gdrive-import` job also copies staging drafts' Drive files.

## Last 5 PRs

- **PR #28 — Advanced Archive Upload, PR 1 of 2: staging drafts backend (no UI yet)** *(open)*
  - `0051`: shared drafts (`staging_drafts`, version for optimistic locking),
    a virtual tree (`staging_folders`, `staging_items`) and staged files
    (`staging_files`, copy status); experts/admins only; one save =
    `staging_save_draft()` (one transaction, version check, deferred keys).
  - Both sources are snapshotted into `staging/{draft}/` at once: local files by
    signed upload + `…/files/confirm`; Drive files by the existing
    `process-gdrive-import` worker (after archive imports, same budget).
  - Pure engine (`src/lib/staging/tree.ts`): inherited text/tags/category,
    cascading exclusion, moves without cycles, reorder, merge, split, folders.
  - `/api/staging/drafts/*`: list, create, confirm, get, PATCH (409 with who saved
    last), delete (+ Storage), preview (signed Storage URL), CSV, publish
    (resumable, item claims, `createItem` with the expert's category and terms).
- **PR #27 — One archive upload screen: Google Drive folder on top, local files below**
  - `/archive-upload` for experts/admins: `#drive-import` (3-step overview,
    collapsed guide, link → Check folder, results, CSV, "Clear Drive folder"),
    then "Or upload files from this device", then ONE batch form and submit for
    both. A checked folder locks the local picker and local files lock the Drive
    check; the batch answers survive switching.
  - A windowed pending account keeps the local upload only (the Drive routes
    refuse it). `/review/import-drive` is now a guarded redirect to
    `/archive-upload#drive-import`; `/review` and the status page link there.
  - No API, migration or worker change. `drive-import-flow.tsx` was replaced by
    `drive-import-section.tsx`; four strings it alone used were removed.
- **PR #26 — Background Google Drive folder import (experts and admins)**
  - The Drive import screen (now part of `/archive-upload`, PR #27): paste a shared folder link → check (counts, a table
    and CSV of files that cannot be imported, with plain reasons) → batch
    answers → start; the page can then be closed. Items are grouped by the
    archive-upload naming rules.
  - Only `drive.google.com` folder links are accepted and only the id kept;
    only `www.googleapis.com/drive/v3/` is fetched, with the server-only
    `GOOGLE_DRIVE_API_KEY`. Start walks the folder again on the server.
  - `gdrive_import_items` (0050) + `/api/cron/process-gdrive-import`: stream each
    file into Storage, then `createItem` as the archive upload does (AI reading
    queued). 403/404 permanent; 5xx/network back to the queue, 3 attempts, one
    try per item per run.
  - `/review/upload-status`: Drive badge, import progress, skipped/failed CSV;
    an importing batch stays in the main list.
- **PR #25 — Upload status: finished batches older than 3 days fold away**
  - `partitionBatches(batches, now)` (`src/lib/batches/progress.ts`): anything
    still waiting for the AI, or active in the last 72 h, stays in the main
    list; finished batches older than that (including ones with unavailable or
    failed items) go into a collapsed `<details>` "Older completed uploads (N)".
    An unreadable activity time keeps a batch in view.
  - `readUploadStatus` gives each batch a `lastActivityAt` (created, last queue
    run, items added, readings created or claimed). Nothing leaves `/review`.
- **PR #24 — AI reading status in plain words: "unavailable" vs "temporary failure"**
  - `src/lib/ai/reading-status.ts` classifies an item's newest readings and files:
    `unavailable` (video_only, recitation, safety, unsupported_or_unreadable,
    unknown_unavailable) or `retryable_failure` (temporary_error, and
    unknown_failure for older rows with no recorded reason).
  - No migration: the queue tags `ai_analyses.error` with `[ai:<reason>]`
    (`failureText`); untagged rows are read by their text. The full diagnostic
    stays in `problems`; experts never see the raw error or code.
  - `/review/upload-status`, the `/review` rows and the workbench notice show the
    kind and the plain reason. Retry AI (and the retry route, via
    `readRetryableItems`) requeues only retryable failures.

## Known gaps / open items

- **The nightly `/api/cron/reread` still retries RECITATION failures** (≤ 5 a
  night, 3 tries each): it retries any failed reading. Translations
  (`src/lib/translate/reading.ts`) keep their own fallback loop without the
  RECITATION rule.
- **The Turbopack production build can fail in the cloud sandbox** when it
  can't fetch Google Fonts through the TLS-intercepting proxy (it passed on
  20.12). If it fails, verify with `NODE_USE_ENV_PROXY=1 npx next build --webpack`.
  Vercel builds are unaffected.
- **"AI confidence" is the model's self-rating** (ADR-012), not a measured
  accuracy. It clusters near 95%, so treat it as a sorting hint only.
- **USD prices are estimates** (`GEMINI_PRICE_*`), so the $50 cap is only as
  accurate as they are. Check them against Google's price list.
- **Rate limits are in memory, per instance.**
- **The pg_cron job's SQL is not in the repository.** Record it (without the
  secret) in `docs/RUNBOOK.md` so it can be rebuilt. Also confirm that its
  `pg_net` timeout does not cut runs short: `ai_queue_runs.summary.elapsedMs`
  should reach up to ~220 s on busy runs.
- **Bulk approval can publish under the AI's category** once the expert ticks
  the confirmation box. Watch `item_events.changes.ai_filled` after release.
- **Drive import limits:** 50 MB per file, 512 KB per `.txt`, 10 folder levels,
  25,000 entries per folder (import subfolders separately beyond that). Google
  Docs/Sheets/Slides are skipped (export them as PDF first).
- **Staging drafts:** a local draft takes at most 1,000 files per create call
  (one signed upload URL each); signed upload URLs expire after 2 hours. A draft
  published with failures keeps its staged files and can be published again.
- **Unused strings:** `review3.approveRecords` and `wb.noAnalysis` (left in the
  catalogue).
- **Live `/upload` failures are classified by their text only:** the error stored
  there is what the analyze step answered, with no `[ai:…]` tag. Anything the
  text does not name reads as `unknown_failure` (retryable).

## Next planned tasks

1. PR 2 of 2: the 3-pane staging workbench UI on these APIs (tree, preview,
   details; drafts list; publish progress), once `0051` is applied.
2. Confirm the pg_cron runs arrive every 10 minutes (`ai_queue_runs`,
   caller `external`) and pick up requeued readings. Use
   `/manage/problems?code=` to read new empty-answer diagnostics.
3. Watch the `problems` log for RECITATION after PR #22: a scan that every
   model recites is now one clear failure, to be catalogued by hand.
4. Re-check the `GEMINI_PRICE_*` values and the `AI_QUEUE_PER_RUN` setting
   against the observed throughput.
