# Handoff — active state (Layer 2)

Short on purpose: at most the **last 5 PRs**. Older ones are compressed into
`docs/CHANGELOG_COMPACT.md`. Static facts are in `docs/ARCHITECTURE.md`.
Maintenance rules: `CLAUDE.md` → "Session Memory & Handoff Protocol".

Updated: 21.12.2026 (PR #27)

## Current status

- **`master`:** PRs #18–#26 are merged. PR #27 (`features/unified-archive-upload`)
  is open.
- **Latest migration:** `0050_gdrive_import_queue.sql` (PR #26), **not recorded
  as applied yet**. `0049` is applied. PR #27 adds none.
- **10-minute AI queue trigger:** now a **Supabase `pg_cron` + `pg_net`** job
  calling `/api/cron/process-pending-ai` with the `CRON_SECRET` bearer. The
  GitHub Actions workflow `ai-queue.yml` is **disabled**; the daily Vercel cron
  (23:30 UTC) stays as the fallback. The job is set up in Supabase, not in this
  repository; checks are in `docs/RUNBOOK.md`.
- **Manual steps pending (PR #26, Google Drive import; steps in `docs/RUNBOOK.md`):**
  1. Apply `0050` in the Supabase SQL editor (undo SQL in the RUNBOOK). Until
     then the import routes answer 503 and the status page is unchanged.
  2. Set `GOOGLE_DRIVE_API_KEY` in Vercel (Drive API enabled, key restricted
     to it; server-only, never `NEXT_PUBLIC_`).
  3. Schedule the `gdrive-import` pg_cron job (every 5 minutes; reads
     `CRON_SECRET` from Vault).

## Last 5 PRs

- **PR #27 — One archive upload screen: Google Drive folder on top, local files below** *(open)*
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
- **PR #23 — Docs: the AI queue runs on Supabase pg_cron** *(docs only)*
  - `ARCHITECTURE.md`, `CODEBASE-GUIDE.md` and `RUNBOOK.md` name `pg_cron` +
    `pg_net` as the 10-minute trigger and mark the GitHub Actions workflow as
    disabled. The RUNBOOK gains SQL to check `cron.job`,
    `cron.job_run_details`, `net._http_response` and `ai_queue_runs`.
  - `0049` recorded as applied; the manual reminders are gone.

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
- **Unused strings:** `review3.approveRecords` and `wb.noAnalysis` (left in the
  catalogue).
- **Live `/upload` failures are classified by their text only:** the error stored
  there is what the analyze step answered, with no `[ai:…]` tag. Anything the
  text does not name reads as `unknown_failure` (retryable).

## Next planned tasks

1. Complete PR #26's manual steps, then import a small shared test folder from
   `/archive-upload#drive-import` and watch it on `/review/upload-status`.
2. Confirm the pg_cron runs arrive every 10 minutes (`ai_queue_runs`,
   caller `external`) and pick up requeued readings. Use
   `/manage/problems?code=` to read new empty-answer diagnostics.
3. Watch the `problems` log for RECITATION after PR #22: a scan that every
   model recites is now one clear failure, to be catalogued by hand.
4. Re-check the `GEMINI_PRICE_*` values and the `AI_QUEUE_PER_RUN` setting
   against the observed throughput.
