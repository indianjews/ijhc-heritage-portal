# Handoff — active state (Layer 2)

Short on purpose: at most the **last 5 PRs**. Older ones are compressed into
`docs/CHANGELOG_COMPACT.md`. Static facts are in `docs/ARCHITECTURE.md`.
Maintenance rules: `CLAUDE.md` → "Session Memory & Handoff Protocol".

Updated: 24.12.2026 (PR #46)

## Current status

- **`master`:** PRs #18–#45 are merged. The next PR (`features/media-previews`: browser-made posters for
  videos and PDFs, "Generate preview", museum cover cards; migration **0056**) is not opened yet.
- **`0056` (PR #46) needs applying** (Supabase SQL editor; undo in `docs/RUNBOOK.md`). Safe either side
  of the deploy: without it uploads work, posters are dropped, covers show, "Generate preview" answers 503.
- **Latest migration:** `0056_file_thumbnails.sql` (PR #46). Before it `0055_banner_archive_items.sql` (PR #38) and `0054` (PR #37); neither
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

- **PR #46 — Posters for videos and PDFs; "Generate preview"; museum cover cards** *(not opened yet)*
  - `0056`: `item_files.thumbnail_path` (nullable, CHECK: `thumbnails/…(.jpg|.webp)`, no `..`); `cancel_archive_batch`
    also returns posters. Tested on scratch Postgres 16 (apply, 9 bad paths refused, cancel, undo, re-apply).
  - Browser-only maker `src/lib/files/make-thumbnail.ts` (lazy `import()`): video frame at min(1 s, 15%), 5 s
    guard; PDF page 1 with `pdfjs-dist` 6.5.438 (worker copied to `/vendor/`, `useWasm: false`); ≤ 960 px,
    WebP/JPEG ≤ 500 KB; never throws. Wired into `/upload`, Quick Upload and Collection Upload (`posterFor`).
  - Server: `POST /api/uploads/thumbnail` (sign, JPEG/WebP ≤ 500 KB); upload routes take `thumbnail` claims
    (grant), `createItem` reads bytes back (signature + size) before storing, else deletes; `POST
    /api/items/[id]/thumbnail` (expert/admin, `reviewGuard`). `?poster` on `/api/files` and the share route
    under the file's own checks. Destroy, refused/skipped duplicates and batch cancel remove posters.
  - `/review/[id]`: "Generate preview / צור תמונה מקדימה" and "Use the paused frame" for a video/PDF without one.
  - Cards: poster + "Video"/"PDF" badge; else `MediaCover` (parchment, gold frame, indigo medal, "Audio
    recording / הקלטת שמע", "Video / סרטון", "PDF document / מסמך PDF", "Document / מסמך"); portal, home cover
    pick and share pages use posters too.
- **PR #45 — Identical files on /review/duplicates; "Duplicate file" badge on /review**
  - Cause: every upload path already pairs identical files (`createItem` → `flag_item_duplicates`,
    0034, `same_content`), but `/review/duplicates` read only the 0046 text enrichments, so the same
    file sent twice with no words (e.g. "Upload it anyway") showed only inside one workbench.
  - `/review/duplicates` now has "Identical files" first: every open pair whose two records are live
    (pending/accepted, not binned; rejected and shadow-gallery records raise nothing), original = the
    older, "identical file only" or "new text to compare" (the copy's words shown). Actions: bin the
    copy (reason "Duplicate of <id>") or reject it (#43's reject-as-stored), each after a dialog; or
    keep both (resolves `not_duplicate`). Then the text section as before (headings one level down).
  - `/review`: a "כפילות קובץ / Duplicate file" badge on each card in a live pair, linking to it, and a
    banner with the count. The lookup is a hint: if it fails, the queue shows without it.
  - Pure rules `src/lib/duplicates/file-pairs.ts`; read `listFilePairs`. No migration.
- **PR #44 — /review cards: source frame, decision column, "Show all"; Hebrew search boxes**
  - Outer `/review` cards (grid and list): the source/provenance in its own frame ("מקור", deep-blue
    start edge; a dash read as "Not recorded" when empty) beside the summary's (ochre edge); the
    decisions stacked in a `flex-col` column at the writing end (Approve, Bin, Reject; 44px; the
    dialogs and the deletion-request lock unchanged).
  - "הצג הכל / Show all" ↔ "הצג פחות / Show less" in the summary frame (`aria-expanded`,
    `aria-controls`, 44px), shown only when the clamp really hides text (measured).
  - New `SearchInput` for every search/filter box: no `dir` while empty (placeholder and caret on
    the right in Hebrew), `dir="auto"` once typed, `text-start rtl:text-right`. The root cause was
    `dir="auto"` on empty inputs (resolves to LTR); no `text-left`/`pl-`/`pr-` was found.
  - Label guard now checks `<SearchInput>` call sites. Strings `review5.showAll/showLess`. No migration.
- **PR #43 — Review decisions with a reject dialog; framed summaries; a smaller homepage**
  - `/review` cards and the `/review/[id]` workbench share `review-decision-buttons.tsx`: Approve is a
    green text button; Move to bin an icon-only button; Reject a red X (6.3:1). Both icons are named
    (`aria-label` + `title`), 44px, and open a `role="dialog"` naming the item (Cancel focused, Escape
    closes, focus returns); the bin no longer uses `confirm()`. Errors stay in the dialog (`role=alert`).
  - Cards now decide too (owner's choice): Approve opens the one-item approval table (category checks
    kept; disabled for deletion-requested cards); Reject → new `POST /api/items/[id]/reject`, which
    rejects the record **as stored** (body ignored); bin → existing DELETE. The outcome is announced
    and focused.
  - Each card's content summary sits in a framed panel (paper on the card surface, ochre start rule,
    "Content summary" label), in grid and list views.
  - Home: hero `py-20/sm:py-28` → `py-10/sm:py-14`, headline `text-4xl/6xl` → `text-3xl/5xl`; gates
    `w-60/sm:w-64` → `w-36/sm:w-44`, label `text-xl` → `text-base`; featured cards `p-5`, 4:3, `text-2xl`
    → `p-3.5`, 16:9, `text-lg`. Strings: `review4.*`; removed `wb.publish`, `wb.reject`,
    `wb.moveToBin*`. No migration.
- **PR #42 — "You already uploaded this file": own duplicates before upload**
  - Rule (`src/lib/files/own-duplicates.ts`): the caller's **own live** records only — owner
    `coalesce(attributed_user_id, uploaded_by)`, status pending/accepted, not binned; never
    anyone else's item ids. The `/api/uploads/sign` hint uses the same rule now.
  - `POST /api/uploads/own-duplicates {checksums ≤ 200}` (signed in, 401 otherwise, 60/10 min,
    `no-store`). Standard and Quick Upload hash the picked files, mark matches with their state
    and a safe link (published → `/portal/[id]`; else experts `/review/[id]`, others
    `/my-space`), and skip them unless "Upload it anyway" is ticked: skipped files are never
    signed or uploaded. Quick Upload also notes the same file twice in one upload.
  - Backstop: `createItem` throws `OwnDuplicateRefused` when every stored file is an own live
    duplicate and `allowOwnDuplicates` is unset; both routes answer `409 own_duplicate` (own
    matches only) and the uploaded copies are removed, best effort.
  - `/upload` now records `uploaded_by` for **any signed-in account** (was experts only), no
    backfill; expert-only: vocabulary writes, archive-wide skip. Decision:
    `docs/decisions-own-duplicates.md`. No migration.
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
