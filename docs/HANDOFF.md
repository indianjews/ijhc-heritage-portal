# Handoff — active state (Layer 2)

Short on purpose: at most the **last 5 PRs**. Older ones are compressed into
`docs/CHANGELOG_COMPACT.md`. Static facts are in `docs/ARCHITECTURE.md`.
Maintenance rules: `CLAUDE.md` → "Session Memory & Handoff Protocol".

Updated: 20.12.2026 (PR #24)

## Current status

- **`master`:** PRs #18–#23 are merged. PR #24 (`features/ai-reading-status`)
  is open.
- **Latest migration:** `0049_requeue_failed_readings.sql` (from PR #18),
  **applied** in Supabase. PRs #20–#24 add none.
- **10-minute AI queue trigger:** now a **Supabase `pg_cron` + `pg_net`** job
  calling `/api/cron/process-pending-ai` with the `CRON_SECRET` bearer. The
  GitHub Actions workflow `ai-queue.yml` is **disabled**; the daily Vercel cron
  (23:30 UTC) stays as the fallback. The job is set up in Supabase, not in this
  repository; checks are in `docs/RUNBOOK.md`.
- **Manual steps pending:** none.

## Last 5 PRs

- **PR #24 — AI reading status in plain words: "unavailable" vs "temporary failure"** *(open)*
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
- **PR #22 — RECITATION falls back down the model chain; no Retry AI for video-only failures**
  - `withFallback` (`src/lib/ai/gemini.ts`) asks the next model when one stops
    on `finishReason: RECITATION` (E-KPARNW), once per model, through the
    metered client and the run deadline. A search-grounded first call that
    recites falls through to the plain chain.
  - If every model recites, the `EmptyModelResponse` names them all; RECITATION
    is in `FINAL_FINISH`, so the queue fails the reading at once instead of
    using its two automatic retries.
  - `/review/upload-status`: `retryableFailure()` (`src/lib/batches/progress.ts`)
    mirrors `requeue_failed_readings()` (0049). The per-item button and the batch
    count include only items that function would requeue; the route's 409 stays.
- **PR #21 — Bulk approval: confirmation, two equal choices, AI fill of empty fields**
  - `POST /api/items/bulk-review` takes `adoptAiCategory` / `adoptAiOtherFields`
    (default false). The route re-reads each record and fills only empty fields
    (null or whitespace; tags only when none chosen) from a primary reading that
    `succeeded`, is not `mock` and not `off_topic` (`src/lib/items/bulk-ai-fill.ts`).
  - Tags come only from terms already in the vocabulary (never new terms). Values
    are checked against allowed lists and cut to the review limits. Filled fields
    are recorded as `item_events.changes.ai_filled`, set only through
    `reviewRecord()`, never by a request body.
  - `ReviewBulkTable` ends with an unchecked confirmation checkbox and two
    identical buttons (fill / don't fill other fields); both adopt the AI
    category for rows without one. `GET` returns each row's `suggestedCategory`.
- **PR #20 — Review list: AI confidence, summary and source; framed AI suggestion box**
  - `listReviewQueue` also reads `ai_analyses.confidence` and, as the expert's
    session, each row's contributor name, batch name and folder path in three
    chunked lookups. A refused lookup leaves them null.
  - List view (only): "AI confidence N%" (finished readings above 0), a
    two-line summary, and one deduplicated "Source:" line
    (`src/lib/items/queue-display.ts`). The row stays a plain `<li>`.
  - Workbench `FieldRow`: each suggestion sits in a bordered box with a
    "+ Add" button named for its field; once used it shows "Added", with
    `aria-disabled` so focus stays.
  - The folder-path privacy test now allows exactly two expert reads:
    `getItemDetail` and `listReviewQueue`.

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
- **Unused strings:** `review3.approveRecords` and `wb.noAnalysis` (left in the
  catalogue).
- **Live `/upload` failures are classified by their text only:** the error stored
  there is what the analyze step answered, with no `[ai:…]` tag. Anything the
  text does not name reads as `unknown_failure` (retryable).

## Next planned tasks

1. Confirm the pg_cron runs arrive every 10 minutes (`ai_queue_runs`,
   caller `external`) and pick up requeued readings. Use
   `/manage/problems?code=` to read new empty-answer diagnostics.
2. Watch the `problems` log for RECITATION after PR #22: a scan that every
   model recites is now one clear failure, to be catalogued by hand.
3. Re-check the `GEMINI_PRICE_*` values and the `AI_QUEUE_PER_RUN` setting
   against the observed throughput.
