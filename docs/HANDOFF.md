# Handoff — active state (Layer 2)

Short on purpose: at most the **last 5 PRs**. Older ones are compressed into
`docs/CHANGELOG_COMPACT.md`. Static facts are in `docs/ARCHITECTURE.md`.
Maintenance rules: `CLAUDE.md` → "Session Memory & Handoff Protocol".

Updated: 25.12.2026 (PR #53)

## Current status

- **`master`:** PRs #18–#52 are merged. The next PR (`features/backfill-relevance`: a one-time CLI that
  scores older readings for 0057; no UI, route or migration) is not opened yet.
- **After 0057 is applied:** run `scripts/backfill-relevance.ts` once (dry run, then `--limit=5`, then the
  rest; `docs/RUNBOOK.md`) so older records get relevance scores on `/review`.
- **`0058` (PR #50) needs applying** (Supabase SQL editor; undo in `docs/RUNBOOK.md`) with the deploy:
  without it a permitted (windowed) uploader can start a draft but cannot open it; staff are unaffected.
- **`0057` (PR #49) needs applying** (Supabase SQL editor; undo in `docs/RUNBOOK.md`). Safe either side of
  the deploy: without it readings save as before and no score shows.
- **`0056` (PR #46) needs applying** (Supabase SQL editor; undo in `docs/RUNBOOK.md`). Safe either side
  of the deploy: without it uploads work, posters are dropped, covers show, "Generate preview" answers 503.
- **Latest migration:** `0058_own_staging_drafts.sql` (PR #50), after `0057_item_relevance_score.sql` (PR #49) and `0056_file_thumbnails.sql` (PR #46). Before it `0055_banner_archive_items.sql` (PR #38) and `0054` (PR #37); neither
  applied yet, both safe either side of the deploy (without 0054: automatic photograph, no
  picker; without 0055: choosing an archive photograph answers 503).
- **`0053` (PR #35) still needs applying** before sharing works (undo SQL in `docs/RUNBOOK.md`).
  Without it everything else works; `/share/*` answers the calm 404 and the sharing
  APIs and admin controls answer 503 `migration_required`.
- **`0052` (PR #34)** must be applied first if it is not yet (My Space, attribution,
  deletion requests and signed-in comments need it; undo SQL in the RUNBOOK).
  `0051` was not yet confirmed applied; `0050` and `0049` are applied.
- **10-minute AI queue trigger:** a **Supabase `pg_cron` + `pg_net`** job calling
  `/api/cron/process-pending-ai` with the `CRON_SECRET` bearer (the GitHub Actions
  workflow is disabled; the daily Vercel cron stays as the fallback).
- **Google Drive import (PR #26): live.** `0050` applied, `GOOGLE_DRIVE_API_KEY`
  set in Vercel, and the `gdrive-import` pg_cron job (every 5 minutes) scheduled —
  confirmed deployed in production.
- **Manual steps pending (PR #28, still needed for PR #29's screens):** apply `0051`
  in the Supabase SQL editor (undo SQL in `docs/RUNBOOK.md`); until then the drafts
  list and the workbench say so calmly (503) and the rest of `/archive-upload` works. No new bucket, Storage policy or pg_cron job: staging
  lives under `staging/` in the private `heritage` bucket, and the existing
  `gdrive-import` job also copies staging drafts' Drive files.
- **Museum design: public for everyone (PR #33).** `/`, `/portal` and `/portal/[id]`;
  hero photograph `public/images/hero-synagogue.jpg` (1920×1080, 380 KB). Still to
  do: look at all three in English and Hebrew, phone and desktop, once deployed
  (`docs/RUNBOOK.md` → "The museum design (public pages)").

## Last 5 PRs

- **PR #53 — One-time backfill of the AI relevance score for older readings** *(not opened yet)*
  - `scripts/backfill-relevance.ts` (+ pure `backfill-relevance-lib.ts`, unit-tested): `--status=pending|all`,
    `--dry-run`, `--limit=N`, `--delay-ms=N`. Scores only the reading the screens show (newest of the primary
    file), only a finished real one without a score; writes the five `ai_relevance_*` columns guarded by
    `is null`; never `items`, never a new row (records with none are counted and left).
  - Reuses `RELEVANCE_RUBRIC`, the schema fragment, `normalizeRelevance`, `relevanceColumns`, `GEMINI_MODEL`
    and `meteredClient` (spend cap stops the run). Little text → a small picture from Storage. 429/5xx retried.
  - Loads `server-only` modules from plain Node through `scripts/server-only-shim.cjs` (resolved for this
    process only). Not run against production from here: no credentials in this environment.
- **PR #52 — /review cards: small white decision tiles, full-width list, Approve with or without AI suggestions**
  - Cards (list and grid): Reject, bin and Approve are one 52×44 white tile each (`CARD_TILE`: 1 px #6f8bbf edge,
    3.43:1 on white / 3.04:1 on the card; `rounded-md`; colour on the icon/label only — #166534, #1b2a4a,
    #9f1239, all ≥ 6:1). Approve stacks a small check over a `text-xs` label. Still ≥ 44 px targets; the
    `/review/[id]` workbench keeps its larger buttons.
  - List: no `max-w-4xl` cap — cards fill the row (measured: 1232/1232 px at 1280, 358/358 at 390); the picture
    grows to 360 px from `xl`; from `lg` the summary and source sit side by side (378 px each at 1280).
  - Approve opens `approve-dialog.tsx`: the server's `aiPreview` (GET bulk-review, `aiPreviewFor` = exactly what
    the fill would write — empty fields only, known tags only) → "Approve with AI suggestions" (adoptAi flags
    true; the server fills from a fresh read) or "Approve without AI suggestions" (flags false; the record as it
    stands); none to add → one "Approve item". A record with no category gets a picker in the dialog ("with AI"
    may use the reading's). Same POST, same checks; the deletion-request rule unchanged. No AI title exists to
    suggest (`ai_analyses` has none). `/review/[id]` unchanged: it already adopts per field.
- **PR #51 — Advanced Upload workbench: keyboard folders, enlarged previews, "None (AI will decide)", free bilingual tags**
  - Pane 1: no Move up/down (order means nothing; the engine's `reorder` op stays). Arrow keys on a row (never in
    a field): ↓ next, ↑ previous but not out of a folder from its first item, toward the folder (→ rtl / ← ltr)
    closes it and returns to it, away on a folder opens it and goes to its first item; each move selects and
    scrolls into view. From `lg` each pane is a sticky, viewport-high box that scrolls on its own.
  - Pane 2: "Enlarge / הגדלת התצוגה" in the frame's corner and double-click (one click still plays a video) open
    a wide `Modal` (~90%) for images, videos, PDFs and audio; Escape closes; focus returns; the trap reaches players.
  - Pane 3: the inherit option reads "Inherit from parent / <the parent's category>" and names its folder; "None (AI
    will decide) / ללא (ה-AI יחליט)" is its own value (`AI_DECIDES`, stored in the existing text column, stops an
    inherited category, publishes none). Tags: any text, as a combobox with similar existing terms in Hebrew and
    English as you type (`lib/vocabulary/similar.ts`: exact/prefix/typo over all names and translations + curated
    bilingual concept groups; in the browser, no model call). Saves keep new tags as typed; on publish an expert's
    new tags join the vocabulary (`ensureKeywords`, as on `/review`), a permitted uploader's become their own words
    + suggestions for experts (no new permission).
- **PR #50 — Collection Upload tidied; staging drafts split by role ("Draft uploads" / My Space)**
  - `/archive-upload`: no intro under the h1; ONE "Add files" window (experts: two pressed buttons —
    this device / a Google Drive link — both panels mounted, `#drive-import` opens Drive); the year and
    "Date unknown" on one row; the compact attribution beside the consent (2 columns from md); the
    filename-grouping rules moved out of the intro and the panels into a closed `<details>` at the bottom.
    The grouping itself is untouched.
  - Drafts split by role (owner's decision, `docs/decisions-own-drafts.md`; **0058**): staff see every draft
    on `/archive-upload/drafts` ("Draft uploads / העלאות טיוטה", archive menu); anyone who may use
    Collection Upload sees their own in My Space (`#my-drafts`). A pending account inside its window may
    now organise ITS OWN drafts (local files only; no attribution; no Drive), and publish them into
    `/review` as pending. Anyone else's draft is 404 on every route and in the workbench page; the staff
    page redirects them to My Space. RLS (owner policies, no grants), routes (`stagingActor`, `mayUseDraft`,
    `draftCreator` before service-role work) and pages agree. Tested on scratch Postgres 16.
- **PR #49 — AI relevance score for reviewers (advisory), from the existing reading**
  - Stored on **`ai_analyses`, not `items`** (owner's decision, `docs/decisions-relevance.md`: AGENTS rule 1, and
    anon reads every column of a published `items` row). `0057`: five `ai_relevance_*` columns + one CHECK (score
    0–100, decision = the score's band, 6 communities, reasons ≤ 160). Tested on scratch Postgres 16.
  - Same Gemini call: `RELEVANCE_RUBRIC` in the system instruction, an optional `relevance` object in the response
    schema; `normalizeRelevance` clamps, derives the decision from the score, defaults the community to None,
    and returns null (logged) when missing/malformed — the reading never fails for it; `raw` never holds it.
  - Saved by `readInBackground` (queue, send-without-waiting, Read again; refreshed or cleared each reading) and by
    `createItem` for the live `/upload` reading, which crosses the browser only sealed (`relevance-seal.ts`).
    Before 0057 both drop the score and keep the reading; the queue query retries without the columns.
  - UI: a strip on `/review` cards (score · band with icon — green/amber/crimson ≥ 7.9:1 — community, reason in the
    reader's language), an "AI Relevance Assessment" card on `/review/[id]` (quiet note when none), and an
    "AI relevance" filter (Suitable / Needs check / Low relevance / Not assessed yet). Never decides anything.
## Known gaps / open items

- **Family sharing (PR #35):** every registered account can share unless blocked,
  contributors included; without the administrators' pending-item permission (off by
  default) a link shows published items only (`docs/decisions-family-sharing.md`). Blocking hides
  links without deleting them (unblocking brings back those not revoked). No separate
  admin audit table: the last change is on the account (`sharing_updated_by/_at`).
  A tags link scans all the owner's items on each view (fine at today's sizes).
  Not yet seen in a browser.
- **Polish (PR #38):** the Archive bar no longer shows itself on arrival — experts open it
  from its tab (decided with this PR; it replaces the 21.09/25.09 behaviour). A pending
  account's "awaiting approval" notice moved to a strip under the bar on wide screens.
  Archive banner scrims are measured once per server instance (first view downloads the
  file). The archive search's tag match is exact (as typed). Not seen in a browser yet.
- **My Space redesign (PR #37):** on screens wider than 1280 px the search bar is flush
  with the page's content edge, not the window edge (the window edge would need a
  full-bleed trick that can cause sideways scrolling). Adding a photograph to
  `public/images/` can move some "Automatic" accounts to another one. Banner
  photographs are measured once per server instance (32 px sample). Not yet seen in
  a browser, on a phone or with a screen reader.
- **My Space sharing (PR #36):** the selection lives in the page only (a reload
  empties it); a link cannot be edited after creation (revoke and make a new one);
  "Copy link" needs a secure context (the fallback selects the address). Not yet
  seen in a browser, on a phone or with a screen reader.
- **Personal space (PR #34):** A contributor edits a pending item's words, not its category (the expert's) or
  files; an approved item goes through comments/corrections. An item uploaded
  anonymously through `/upload` (no account) has no owner and appears in nobody's
  space. `attributed_user_id` of a published item is readable by anon, like
  `uploaded_by` (a profile id, no name).

- **Museum design:** public on `/`, `/portal`, `/portal/[id]`. Other public pages
  (`/upload`, `/guides`, `/handling`, legal pages, sign-in, receipts) still use
  the working look (PRs 2–4 of this series). The home category cards read each
  category's count and newest 12 public records (8 queries per home page view).
  `/portal` has no sort order (neither had the old page); several tags are ANDed.
  The rebranded English strings are stale in hi/mr/ml (their translations still
  name the old screens until they are retranslated). Not yet seen by eye.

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
  A local file whose upload fails is confirmed as missing (`upload_missing`) and
  shows as failed; there is no in-workbench re-upload yet (start a new draft).
  The workbench has no keyboard shortcuts and no drag-and-drop: every change is
  a toolbar button (by design, for keyboard users).
- **Unused strings:** `review3.approveRecords` and `wb.noAnalysis` (left in the
  catalogue).
- **Live `/upload` failures are classified by their text only:** the error stored
  there is what the analyze step answered, with no `[ai:…]` tag. Anything the
  text does not name reads as `unknown_failure` (retryable).

## Next planned tasks

1. Apply `0053`, `0054` and `0055`, deploy PR #39, check Hebrew pages for the new
   type (headings Rubik, text Assistant), try the Archive bar as an expert (hover, click, pin, ×), pick an
   archive photograph as a banner; and look at `/my-space` in English and
   Hebrew, on a phone and with a keyboard only: the banner (pick each photograph, No
   image, Automatic), the side search tab, the selection frame and jump tab, and the
   link cards. Then add a few Indian landscapes to `public/images/` (RUNBOOK → "My Space
   banner photographs").
2. Earlier: apply `0052` (if not yet) and `0053`, deploy PR #35, and try it: as an
   administrator, block/unblock an account and grant a 7-day pending-item permission
   on `/manage/accounts`; as a contributor, check pending items stay unshareable
   until granted. Then deploy PR #36 and try every flow in My Space: one item, a basket
   across two filters, tags with AND and OR, copy/open/revoke — in English and Hebrew,
   on a phone and with a keyboard only; open each link in a private window.
3. Apply `0051`, then try Advanced Upload end to end on production with a small
   Drive folder and a small local folder (organize, save from two browsers to see
   the 409 banner, publish, check `/review/upload-status`).
4. Confirm the pg_cron runs arrive every 10 minutes (`ai_queue_runs`,
   caller `external`) and pick up requeued readings. Use
   `/manage/problems?code=` to read new empty-answer diagnostics.
5. Watch the `problems` log for RECITATION after PR #22: a scan that every
   model recites is now one clear failure, to be catalogued by hand.
6. Re-check the `GEMINI_PRICE_*` values and the `AI_QUEUE_PER_RUN` setting
   against the observed throughput.
