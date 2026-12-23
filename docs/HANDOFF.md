# Handoff — active state (Layer 2)

Short on purpose: at most the **last 5 PRs**. Older ones are compressed into
`docs/CHANGELOG_COMPACT.md`. Static facts are in `docs/ARCHITECTURE.md`.
Maintenance rules: `CLAUDE.md` → "Session Memory & Handoff Protocol".

Updated: 23.12.2026 (PR #34)

## Current status

- **`master`:** PRs #18–#33 are merged. PR #34 (`features/personal-space-attribution`,
  PR 2 of 4: attribution, My Personal Space, contributor edits) is open.
- **Latest migration:** `0052_personal_space_and_attribution.sql` (PR #34), **not
  applied yet — apply it before deploying PR #34** (undo SQL in `docs/RUNBOOK.md`).
  Without it files, Drive imports and the record page keep working, but My Space,
  attribution, deletion requests and signed-in comments fail.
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

- **PR #34 — Personal space, attribution, contributor edits (PR 2 of 4)** *(open)*
  - `0052`: `attributed_user_id` on items/batches/drafts (owner =
    `coalesce(attributed_user_id, uploaded_by)`); owner-read RLS on items and their
    files; `contributor_delete_*` on items, cleared by trigger on the expert's
    decision; `author_id` on comments/corrections (server-only). Verified on a
    scratch Postgres 16 (RLS as two contributors, an expert and anon; undo + re-apply).
  - Attribution: `GET /api/users/search` (experts; id/name/e-mail); the picker in
    the Collection Upload form and the workbench's Batch details; carried by local
    upload (from the batch row), the Drive worker and the staging publish; changed
    later per batch (upload status) or per item (top of `/review/[id]`).
  - `/my-space` (header link "My Space"): name, counts, own + attributed items,
    search/status/tag filters, "Uploaded for you"; pending items: words-only edit or
    a deletion request (`PATCH /api/my-items/[id]`, 403/409/400 rules).
  - Experts: crimson deletion strip + "Deletion requests (N)" filter in `/review`,
    banner at the top of `/review/[id]`, bulk approval skips them (client and
    server). "From item contributor" badge on comments and corrections.
- **PR #33 — Museum design for everyone (PR 1 of 4) + upload names**
  - The admin preview is gone: `POST /api/ui-preview`, `src/lib/ui-preview*.ts`,
    the switch strip, `preview.*` strings, and the classic home and `/portal`
    (`time-passage`, `front-door`, `item-card`, `portal-filters` and their tests).
    `RedesignFrame` wraps every page; `routes.ts` (`isMuseumRoute`) themes `/`,
    `/portal` and `/portal/[id]`; the work areas keep the working look and footer.
  - `PrimaryNav` always starts with **Home / דף הבית** (`aria-current` on `/`).
  - `/portal/[id]`: breadcrumb (Home / search / this record) with "Back to search",
    white framed viewer, white metadata cards with gold hairlines, indigo category
    badge → `/portal?category=`, tag chips that always link to `/portal?keyword=`;
    every existing feature kept (tests).
  - Names: **Quick Upload / העלאה מקוצרת** (was Bulk upload / העלאה מרוכזת) and
    **Collection Upload / העלאת אוסף** (was Archive upload / העלאת ארכיון) in all
    15 strings and the generated batch/item names; routes and code names unchanged.
    36 dead strings removed from en/he/hi/mr/ml.
- **PR #32 — Hero photograph: renamed to `hero-synagogue.jpg` and sized for the web**
  - The upload committed straight to `master` (`hero-synagogue.jpeg`, 2688×1512,
    quality 100, 3.3 MB) becomes `public/images/hero-synagogue.jpg`, the path
    `HeroImage` already uses: 1920×1080, quality 72, progressive, sRGB, metadata
    stripped, 380 KB. No code change.
- **PR #31 — Admin-only public redesign preview, PR 2 of 2: `/portal`**
  - `REDESIGN_ROUTES` = `/` and `/portal` (exactly; record pages stay classic). The
    same server gate; non-admins get the classic `/portal` byte for byte (tested).
  - Redesigned search: "Back to Home", an explicit Home link in the header (via
    `useRedesign()` in `PrimaryNav`), a faceted sidebar (Category, Media type,
    Period, Tags, Community; counts from `getPortalFacetOptions`, folding behind
    one toggle below `lg`), a search combobox with tag suggestions, saffron
    filter pills with "Clear all", a 3/2/1-column grid of uniform 4:3 cards
    drawn per media type with tag chips that toggle, pagination and an empty
    state. The URL is the state; classic parameter names.
  - `FacetFilters.keywords` (several tags ANDed via repeated `keyword`), sent only
    by the redesign. Hero photograph is now an `<img>` (`object-cover`, high
    priority, fades in; missing → gradient).
- **PR #30 — Admin-only public redesign preview, PR 1 of 2: shell + home page**
  - Gate: `isRedesignActive = role === 'admin' && cookie ijhc_ui_preview === 'redesign'`,
    resolved on the server per request (`resolveUiPreview`); `POST /api/ui-preview`
    (admin only: 401/403) sets the HttpOnly cookie. Everyone else gets the classic
    markup byte for byte, even with the cookie (tested).
  - Admins get a slim strip above the header: "Try new design" / "Back to classic
    design" (`role="status"` announcement, `router.refresh()`), on every page.
  - With the preview on, `/` gets `data-ui-theme="redesign"` (parchment, indigo,
    saffron, gold hairlines; tokens scoped in `redesign.css`, contrast asserted in
    tests), the same header in the new palette, an indigo footer with all the
    classic links, and the new home: hero with a GET search to `/portal?q=`, an
    arch-card row of the 4 fixed categories (→ `/portal?category=`), the newest
    published records, three featured categories. Other pages stay classic until
    PR 2 (search and record pages).

## Known gaps / open items

- **Personal space (PR #34):** no share links or share blocking yet (PRs 3–4).
  A contributor edits a pending item's words, not its category (the expert's) or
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

1. Apply `0052`, deploy PR #34, and try it as a contributor (My Space, edit, deletion
   request) and as an expert (attribute a Collection Upload, see the request in
   `/review`). Then PRs 3–4: family share links and share blocking.
2. Apply `0051`, then try Advanced Upload end to end on production with a small
   Drive folder and a small local folder (organize, save from two browsers to see
   the 409 banner, publish, check `/review/upload-status`).
3. Confirm the pg_cron runs arrive every 10 minutes (`ai_queue_runs`,
   caller `external`) and pick up requeued readings. Use
   `/manage/problems?code=` to read new empty-answer diagnostics.
4. Watch the `problems` log for RECITATION after PR #22: a scan that every
   model recites is now one clear failure, to be catalogued by hand.
5. Re-check the `GEMINI_PRICE_*` values and the `AI_QUEUE_PER_RUN` setting
   against the observed throughput.
