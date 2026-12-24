# Handoff — active state (Layer 2)

Short on purpose: at most the **last 5 PRs**. Older ones are compressed into
`docs/CHANGELOG_COMPACT.md`. Static facts are in `docs/ARCHITECTURE.md`.
Maintenance rules: `CLAUDE.md` → "Session Memory & Handoff Protocol".

Updated: 24.12.2026 (PR #38)

## Current status

- **`master`:** PRs #18–#37 are merged. PR #38 (`features/polish-typography-archive-bar`:
  My Space header flow, the Archive bar, Hebrew typography, archive banner photographs) is open.
- **Latest migration:** `0055_banner_archive_items.sql` (PR #38), after `0054` (PR #37); neither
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

- **PR #38 — Polish: My Space header, Archive bar, Hebrew type, archive banners** *(open)*
  - My Space: "Your items" and its count on one row, the gap under the banner halved, the
    search bar moved above it, collapsed and `inert` until the magnifier tab is clicked
    (never on hover), animated open and closed (grid rows 0fr↔1fr; none under reduced motion).
    The open bar is one compact row (no wrap from `xl`): the search box says "Search your items"
    as its placeholder and the tag select starts with "All tags"; both labels are `sr-only`.
  - Archive bar (`masthead-shell.tsx`): experts/admins only (a pending account's notice is
    a plain strip now); no more 4-second show on arrival or opening on scroll/wheel/pull;
    hover the tab to reveal (folds 300 ms after leaving), click to open and keep, pin,
    × / Escape to close; inert while folded.
  - Hebrew: Frank Ruhl Libre (headings, 500–600) + Heebo (text), Hebrew + Latin subsets,
    only under `html:lang(he)`; no letter-spacing in Hebrew at all; body line-height 1.7.
  - Banner picker: the search icon in its own slot (no overlap, long RTL text fine) with a
    clear button; typing searches every published archive photograph
    (`GET /api/my-space/banner-images`, debounced, ≤ 24); choosing one stores `item:<uuid>`
    (`0055`), re-checked on every view (withdrawn → Automatic), scrim measured from the
    stored file with the same ≥ 4.6:1 guarantee.
- **PR #37 — My Space redesign: banner, side search, selection frame, link cards**
  - `0054`: `profiles.my_space_banner_image` (null automatic / `'none'` / a file name;
    path-like values refused by a constraint); `PATCH /api/my-space/banner` (own row only,
    checked against `public/images/`, 400 path-like/unknown, 401, 503 before 0054).
    Verified on a scratch Postgres 16 (constraint, RLS, undo + re-apply).
  - Banner: the photographs in `public/images/` (read at request time; traced into the
    route by `next.config.ts`), a stable per-account automatic pick, friendly names
    (`KNOWN`, else the file name), and a scrim computed per photograph with sharp
    (indigo over warm, umber over cool, opacity solved so white and gold text are ≥ 4.6:1
    over every sampled pixel; tested). Name at the start side; unframed
    Items:/Approved/Pending counts top-far corner; pencil-only button bottom-far corner →
    picker (search by English/Hebrew/file name, Automatic, No image).
  - Search bar closed on arrival; a magnifier-only tab fixed to the writing-start edge
    (gold dot when filters are on) opens it, scrolling up (reduced motion respected) and
    disappearing; × at the far end or Escape closes it. Select all and Share by tags live
    in the bar.
  - Selection: a framed panel below the list with its own scroll (a focusable region),
    and a far-edge jump tab with the count.
  - My shared links: wide cards with one header row; active links show up to 4 of the
    items they show now (resolved with `resolveShare`, thumbnails via `/api/files`),
    overlapping and darkening, with an open-envelope SVG fifth. Revoked: no pictures,
    and the server sends none (and never reads their items).
- **PR #36 — Family sharing in My Space (PR 4 of 4)**
  - `/my-space` reads the sharing capability and links once on the server
    (`loadMySharing`, shared with `GET /api/my-shares`; unreadable → "not available"),
    then keeps them in the browser (`MySpace` container).
  - Per item: "Share" (one-item link) and "Select to share"; pending items disabled
    with "Available to share once approved" unless the pending-item permission is on
    (then files only, with a reminder and the end date of a temporary grant).
    Blocked accounts get a calm notice and no sharing controls; the rest of My Space
    is unchanged.
  - Basket: selection kept across search/status/tag filters, "Select all in view" /
    "Deselect all in view", 200-item cap; side panel on wide screens, bottom bar with a
    disclosure on phones; "Share selected (N)", then clear or keep it.
  - "Share by tags": the owner's shareable tags (search above 8), AND by default, an
    AND/OR choice from 2 tags, a live count from `src/lib/sharing/preview.ts` (the
    engine's own rules; tested equal to `resolveShare`), the active tag filter chosen.
  - "My shared links": fallback names, mode, dates, Active/Revoked; Copy link (visible +
    announced; manual-copy fallback), Open preview, Revoke (confirmed); new links on top.
- **PR #35 — Family share links and sharing permissions (PR 3 of 4)**
  - `0053`: `profiles.sharing_blocked`, `unapproved_sharing_mode`
    (disabled/temporary/permanent) + `_expires_at` (temporary ⇔ a date),
    `sharing_updated_by/_at`; `share_links` (43-character random token, single /
    selection / tags with AND/OR, `revoked_at`) + `share_link_items`. Anon: no access;
    owners read their own; only the server writes; a self-unblock changes 0 rows.
    Verified on a scratch Postgres 16 (constraints, RLS, undo + re-apply).
  - Pure engine `src/lib/sharing/engine.ts`: `canCreateShareLinks` (any registered
    account, contributors' `pending` ones included, not blocked), `canShareUnapprovedItems` (permanent, or temporary
    before its end), tag AND/OR, `resolveShare` (ownership re-check; published →
    public data; pending + permission → **files only**, "Item N"; else no trace).
  - APIs: `GET/POST /api/my-shares`, `DELETE /api/my-shares/[id]`,
    `GET /api/shares/[token]/files/[fileId]` (re-resolves every time, 2-minute signed
    URL, one 404 for every refusal, `no-store` + `noindex`).
  - `/share/[token]`: museum viewer (images, PDF, audio, video, pages), files-only
    cards, empty state, calm 404; `noindex` metadata + proxy headers + robots.txt.
  - `/manage/accounts`: on every account (contributors included), pills and a "Manage sharing" disclosure (block
    with confirmation and optional revoke-all; Off / Temporary 7·30 days·date /
    Permanent) over `PATCH /api/manage/accounts/[id]/sharing` (admin only).
- **PR #34 — Personal space, attribution, contributor edits (PR 2 of 4)**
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

1. Apply `0053`, `0054` and `0055`, deploy PR #38, check Hebrew pages for the new
   type (headings Frank Ruhl Libre), try the Archive bar as an expert (hover, click, pin, ×), pick an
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
