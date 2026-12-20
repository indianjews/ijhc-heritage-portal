# Handoff — active state (Layer 2)

Short on purpose: at most the **last 5 PRs**. Older ones are compressed into
`docs/CHANGELOG_COMPACT.md`. Static facts are in `docs/ARCHITECTURE.md`.
Maintenance rules: `CLAUDE.md` → "Session Memory & Handoff Protocol".

Updated: 20.12.2026 (PR #22)

## Current status

- **`master`:** PRs #18–#21 are merged. PR #22
  (`fixes/recitation-fallback-and-video-retry`) is open.
- **Latest migration:** `0049_requeue_failed_readings.sql` (from PR #18). PRs
  #20–#22 add none.
- **Manual steps pending:**
  1. If it isn't applied yet, apply `0049` in the Supabase SQL editor (undo SQL
     in `docs/RUNBOOK.md`). Until it is, Retry AI answers 503
     `migration_required`; the automatic retries don't need it.
  2. Confirm that the GitHub Actions secrets `PRODUCTION_URL` and `CRON_SECRET`
     are set and that `ai-queue` runs are green. `/review/upload-status` warns
     when no 10-minute run has arrived in 30 minutes.

## Last 5 PRs

- **PR #22 — RECITATION falls back down the model chain; no Retry AI for video-only failures** *(open)*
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
- **PR #19 — Four-tier session memory (docs only)**
  - `ARCHITECTURE.md`, `HANDOFF.md`, `CHANGELOG_COMPACT.md`, `MILESTONES.md`,
    and the end-of-PR protocol in `CLAUDE.md`.
- **PR #18 — Empty Gemini answers explain themselves; auto-retry; Retry AI**
  - An empty answer throws `EmptyModelResponse` (`src/lib/ai/model-errors.ts`),
    which carries finishReason, blockReason, safety categories, candidates and
    tokens into the `problems` log. `MAX_TOKENS` is checked before "empty".
  - Queue readings with transient errors are requeued to the next run, up to
    3 attempts (`retry_count`), so every budget and guard still applies.
  - Retry AI buttons (per item, and per batch when more than one failed) on
    `/review/upload-status`, for experts and admins only. They go through
    `POST /api/archive-batches/[id]/retry` → `requeue_failed_readings()` (0049).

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
- **Bulk approval can publish under the AI's category** once the expert ticks
  the confirmation box. Watch `item_events.changes.ai_filled` after release.
- **`review3.approveRecords`** is no longer used (left in the string catalogue).

## Next planned tasks

1. Make sure 0049 is applied, and confirm the next queue runs pick up
   requeued readings. Use `/manage/problems?code=` to read new empty-answer
   diagnostics.
2. Watch the `problems` log for RECITATION after PR #22: a scan that every
   model recites is now one clear failure, to be catalogued by hand.
3. Re-check the `GEMINI_PRICE_*` values and the `AI_QUEUE_PER_RUN` setting
   against the observed throughput.
