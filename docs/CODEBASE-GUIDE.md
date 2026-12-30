# IJHC Heritage Portal — a guide to the code for AI coding tools

Tag selection update (21.10.2026): review, bulk review and upload share
`src/components/tag-picker.tsx`. Experts create terms through the guarded
`/api/manage/keywords` route; review saves also resolve/create explicitly chosen
terms through `ensureKeywords` in vocabulary mutations. Contributors only propose.
The full paginated vocabulary includes translations and variants across communities.
There is no tag-count cap; selected terms are trimmed and limited to 80 characters.
Migration `0038_open_tag_lengths.sql` is required for the new length range and was
written but **not applied** in this task. Decisions and verification are in
`docs/tags-open-2110.md`.

Read this file first, then `AGENTS.md`. AGENTS.md holds the rules that are not negotiable; this file holds the map. Where they disagree, AGENTS.md wins.

Last written: 20.10.2026, after phases 1–3 of Inon's request list (search, filters, review FIFO, password reset, duplicates, AI retry queue, roles, drafts, bulk review, public comments and corrections, collector credit).

---

## 1. What this system is

A digital archive for the **Indian Jewish Heritage Center** (IJHC): photographs, documents, recordings and links from four communities (Bene Israel, Cochin, Baghdadi, Bnei Menashe, plus "General India"). The users are mostly volunteers in their seventies; half work in Hebrew (RTL).

The life of an item:

```
contribute (/upload) ──► AI reads it (Gemini, suggestions only) ──► contributor checks the suggestions
        │                                                                │
        └────────────── "send without waiting" ──────────────────────────┤
                                                                         ▼
                                     pending in the review queue (/review, oldest first)
                                                                         ▼
                      a content expert verifies field by field, chooses a category, publishes
                                                                         ▼
                      public record (/portal/[id]) — searchable, filterable, translatable,
                      commentable; corrections from the public wait for an expert
```

Stack: **Next.js 16 (App Router, `src/proxy.ts` instead of middleware), React 19, TypeScript, Tailwind, Supabase (Postgres + RLS + Storage + Auth), Gemini, nodemailer over Gmail SMTP, Vercel (hosting + crons), Vitest, Playwright.**

> This Next.js is newer than most training data. Before writing Next code, read the relevant page in `node_modules/next/dist/docs/`. `params`/`searchParams` are Promises; `cookies()` is async.

---

## 2. The five boundaries you must not cross

1. **AI output never lands in `items`.** It goes to `ai_analyses` and `item_fields` rows with `source = 'ai'`. Only a human decision in the workbench (or bulk review, or an accepted correction) writes to `items`.
2. **Never invent technical metadata.** Size, dimensions and duration are measured from the bytes; unknown is `null` and the UI says "not measured".
3. **No React component talks to Supabase.** Reads go through `src/lib/items/queries.ts` (and the other `queries.ts`/`load.ts` files); writes go through `src/lib/items/mutations.ts` (and `src/lib/vocabulary/mutations.ts`).
4. **Permission is enforced three times** — RLS in `supabase/migrations`, the route handler, and the render. A feature that changes who can do what needs all three, plus the Center's explicit approval, recorded in `docs/`.
5. **Secrets are server-only.** `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `GMAIL_APP_PASSWORD` never get a `NEXT_PUBLIC_` prefix, never appear in logs, and `.env*` files are never printed.

Also: the site is **light only** (no dark mode, anywhere); every user-facing string is in `src/lib/i18n/messages.ts` (English) and `src/lib/i18n/locales/he.json` (Hebrew, written by hand); Gemini's free tier is **20 calls a day** — never spend them on tests or reproduction.

---

## 3. Map of the repository

```
src/app/                      pages and API routes (App Router)
  page.tsx                    home, in the museum design for everyone: RedesignHome (see components/redesign/)
  layout.tsx                  lang/dir, skip link, the one <main>; header, <main> and footer go through
                              RedesignFrame for every visitor: the museum look and indigo footer on the public
                              pages (/, /portal, /portal/[id]), the working look and footer elsewhere
  portal/page.tsx             public archive: search (every term ANDed; "quoted words" = one phrase;
                              a quote inside a word, as in ד"ר, is kept) + advanced filters (all in the URL);
                              `?person=` = every published record naming that contributor (`source`)
                              or collector (`collector_name`), whole name, case-insensitive; drawn by
                              RedesignPortal (museum design) for everyone
  my-space/page.tsx           My Personal Space (0052), any signed-in account (else /login?next=): name, counts,
                              everything coalesce(attributed_user_id, uploaded_by) = them (listMyItems on their
                              session), MySpaceList (search, status, tag; "Uploaded for you"; pending → MyItemEditor:
                              words only, or a deletion request; approved → /portal/[id]). A museum route.
                              Also reads the sharing capability + links (loadMySharing; failure → "not available")
                              and renders MySpace (list + "My shared links").
  share/[token]/page.tsx      family share viewer (0053), public with the token: loadShare on the server (service role,
                              exact token) → ShareViewer; robots noindex + the proxy's X-Robots-Tag, no-store,
                              no-referrer; not-found.tsx beside it = the calm "no longer available" for every refusal.
                              A museum route.
  portal/[id]/page.tsx        public record (museum design: breadcrumb with "Back to search" and Home, framed
                              viewer, indigo category badge, tag chips → /portal?keyword=): media, fields (linked when shared), credit line (names
                              linked to ?person=; the Center is "the archive", never "©" owner, plus
                              the Terms' rights sentence), approver name, comments, "suggest a
                              correction", edit link for owners
  upload/page.tsx             the contribution flow (component: upload-flow.tsx)
  review/page.tsx             queue: My drafts → ready (oldest first) → reading incomplete;
                              grid/list toggle, multi-select, bulk approve; "published without a category"
                              search (title, description, notes, names, community) + community/category
                              filters, derived from the queue, order unchanged (review-filter.ts). List view
                              adds, per row: the reading's self-rating as "AI confidence N%" (succeeded and > 0
                              only; experts only, ADR-012), a 2-line summary (reading summary, else the
                              contributor's words) and one deduplicated "Source:" line (source, collector,
                              contributor name, batch name, folder path; src/lib/items/queue-display.ts)
  review/[id]/page.tsx        the workbench (component: review-workbench.tsx)
  review/bulk-upload/         Quick Upload / העלאה מקוצרת (code name "bulk upload") (component: bulk-upload-flow.tsx): many items, each with
                              media (allow-listed images, PDFs, videos and/or a YouTube link), notes, required dating or
                              "Date unknown", required copyright yes/no; sent one item per request; the
                              AI reading is queued (0041), never run while the expert waits; linked
                              from /review and from the Archive menu (site-nav.tsx, experts/admins only)
  review/corrections/         private problem reports (0042: resolve/dismiss) and public corrections
                              awaiting a decision (from → to diff); linked from /review and the Archive menu
  review/duplicates/          two sections (24.12.2026). "Identical files": every open item_duplicates pair (0034,
                              reason same_content) whose two records are live (pending/accepted, not binned), with or
                              without text — FileDuplicatePair: original and copy side by side, "identical file only" or
                              "new text to compare", bin the copy / reject the copy (both ask first) / keep both
                              (resolves not_duplicate). Then duplicate texts (0046): a known file sent again with different text. Card: the
                              record's media on top; its text at inline-start; the new text, "what's new",
                              and an editable draft at inline-end; Scan & Merge (AI), Merge & Enrich from
                              Web (AI + Search grounding), Approve & update item (→ items.description,
                              audited), Reject. Experts/admins only; linked from the Archive menu (badge)
                              and a /review banner
  review/upload-status/       background reading by archive batch (0044): counters, each batch's
                              progress, pause/resume and Israel-time hours (batch-controls.tsx),
                              its items with folder path and AI state; linked from the Archive menu,
                              /review and its "N waiting for AI" banner. Experts/admins only.
                              An item without a reading shows WHY, in plain words, never the raw error or
                              its code (src/lib/ai/reading-status.ts, readingOutcome in batches/progress.ts):
                              "AI reading unavailable" (video, recitation, safety, unreadable file: neutral,
                              no Retry AI) or "Temporary AI failure" (Retry AI), each with an "Open for manual
                              review" link. "Retry AI" (per item, and per batch when > 1) is offered only for a
                              retryable failure that requeue_failed_readings() would requeue (retryableFailure);
                              the route requeues only those items (readRetryableItems). Batches with nothing
                              waiting and no activity for 72 h (lastActivityAt: created, processed, a reading
                              created or claimed) fold into a collapsed "Older completed uploads (N)"
                              <details> below the main list (partitionBatches in batches/progress.ts);
                              their items stay in /review
  review/import-drive/        old address of the Drive import: a guarded redirect to /archive-upload#drive-import
  archive-upload/             Collection Upload / העלאת אוסף (code name "archive upload"), by name (component: archive-upload-flow.tsx; rules:
                              src/lib/upload/archive-pairing.ts): `x__1.jpg`, `x__2.jpg` = one item,
                              pages in numeric order; `x.txt` = its description, and context for the
                              reading; images/PDFs are always `queued` (0041), videos never read;
                              each submission is one archive batch (0044) and each item keeps its
                              folder path (internal);
                              orphan .txt files warned beside the button. Experts/admins always;
                              a `pending` account only inside its admin-set window (0043). Linked from
                              the Archive menu (experts) or the main bar after Contribute (windowed
                              pending). `no-access/` = the 403 page the proxy rewrites to.
                              One screen (PR #50): the h1 (no intro; staff get a "Draft uploads" link, a
                              windowed account "My draft uploads"), then (1) ONE "Add files" window — for
                              experts/admins two pressed buttons in a named group (this device / a Google
                              Drive link; both panels stay mounted, `hidden`; `#drive-import` opens on Drive)
                              — the dropzone, or drive-import-section.tsx (a 3-step overview, a collapsed
                              guide, the folder link → Check folder → counts, the skipped table and CSV,
                              "Clear Drive folder"); (2) ONE batch form: dating with "Date unknown" on one
                              row, copyright/collector, the attribution (experts, compact) beside the
                              consent in a 2-column grid from md; (3) submit; (4) a closed <details> at
                              the very bottom, "How several files become one item" (the pairing rules,
                              no longer in the intro or the upload panels). A checked folder locks the
                              local picker and local files lock the Drive check; answers survive switching.
                              Beside the submit, "Organize in Advanced Upload": for anyone on the page from
                              local files (≤ 1,000; a windowed account's draft is its own, 0058), and for
                              experts from a checked Drive folder. The saved drafts are NOT on this page.
  archive-upload/drafts/      "Draft uploads / העלאות טיוטה" (staff only; in the archive menu): every
                              staging draft (staging/drafts-list.tsx scope="staff": who started and last
                              saved each, Continue, Delete with an alert dialog; 503 → 0051 not applied).
                              Anyone else → /my-space#my-drafts; signed out → /login.
  archive-upload/workbench/[id]/  the Advanced Upload workbench (staging/workbench.tsx) for one shared draft;
                              server-guarded like the API (signed out → /login; no Collection Upload
                              permission → ArchiveNoAccess; not a uuid → 404; a windowed account and a draft
                              it did not create → 404, 0058). `staff` decides the back link (Draft uploads
                              vs My Space), the attribution picker and the /review links. Top bar: back (confirm if unsaved; beforeunload while
                              unsaved or publishing), title, source/status, copy pill + Refresh (polls every
                              15 s while files copy and the page is visible), skipped/failed CSV, Save
                              (PATCH with expectedVersion), Batch details (dialog, "incomplete" badge),
                              Publish, Delete. 409 → an alert naming who saved last and when, edits locked,
                              "Reload latest version". Three panes (one at a time below `lg`, picked by
                              aria-pressed buttons; from `lg` each pane is its own sticky, viewport-high box
                              with `overflow-y-auto`, so scrolling the folders never hides the other two):
                              tree-pane.tsx (nested lists with disclosure buttons, not an ARIA tree; a toolbar
                              for the selected row: new folder/subfolder, rename, move (MoveDialog disables the
                              folder and its descendants), exclude/restore, delete empty folder, split — no
                              move up/down since PR #51, item order means nothing; checkboxes + a merge bar;
                              arrow keys on a row, never in a field: ↓/↑ next/previous, ↑ stops at a folder's
                              first item, toward the folder (→ rtl, ← ltr) closes it and returns to it, away on
                              a folder opens it and goes to its first item; each move selects and
                              scrollIntoView({block:'nearest'})), preview-pane.tsx (signed Storage URL per
                              page, cached until 30 s before expiry; image/PDF iframe/video/audio/file card;
                              "Enlarge" button in the frame's corner + double-click → a wide Modal ~90% of
                              the screen with the player's controls; pages, page order; copying and failed
                              states; a folder's breadcrumb and counts), details-pane.tsx (note dir=auto;
                              category: "Inherit from parent / <the parent's category>" naming its folder, a
                              separate "None (AI will decide)" = AI_DECIDES, then the categories; tags: any
                              text in a combobox — similar existing terms in Hebrew and English from
                              lib/vocabulary/similar.ts as you type, ↓/↑/Enter/Escape, "Add … as a new tag"
                              and an Add button; exclude; and the live effective result from view.ts/tree.ts). Edits run through applyOperation in the browser and are
                              queued as operations (client.ts coalesce); the server re-applies them at save.
                              Publish loops POST …/publish until nothing remains; failures listed + Retry
  manage/                     admin: accounts (incl. the archive-upload window editor for pending
                              accounts, archive-window-editor.tsx), bin, families, vocabulary, problems
  login/, login/forgot, login/reset   sign-in, account request, password reset
  receipt/[id]                contributor's private link (edit while pending)
  corrections/[id]/objection  uploader's "please don't apply this change" page
  api/…                       every server write; see §5

src/components/               presentational components; data arrives as props
  upload-flow.tsx             3-step upload; step indicator jumps back; edits survive going back
  file-preview.tsx            FilePreview (every card and record picture): a made poster (?poster, 0056) with a
                              "Video"/"PDF" MediaBadge; MediaCover — the parchment, gold-framed museum cover naming
                              the medium — for audio, text and a video/PDF without a poster (never an empty box)
  generate-preview.tsx        "Generate preview" on /review/[id] for a video/PDF without a poster (opening frame, or
                              the frame the workbench player is paused on); attach via POST /api/items/[id]/thumbnail
  pre-review.tsx              contributor's check of the AI reading; TagPicker searches the whole
                              vocabulary and can propose a new term
  review-workbench.tsx        the expert's screen; each AI field suggestion sits in a framed box under its
                              field (FieldRow) with a "+ Add" button named for the field, which turns into a
                              focus-keeping "Added" (aria-disabled) once the field holds the value;
                              new features are mounted as small components:
                              review-draft-*, review-candidates, review-read-only,
                              review-server-actions (duplicates, re-read), collector-credit-editor
  review-queue.tsx, review-bulk-table.tsx   list view and bulk approval table; the selection bar holds Approve
                              selected (the table), Reject selected and Move selected to the recycle bin (PR #55,
                              bulk-decision-dialog.tsx → POST /api/items/bulk-decide; succeeded cards leave, the
                              selection clears, exact counts and each failure announced in the status line); one
                              pager rendered twice, above and below the cards, on the same page state (labels
                              "Pagination (top)" / "(bottom)"); each card: the picture leads (shrink-0,
                              4:3; list 112 px on phones, 240/288/320/360 px at sm/md/lg/xl in its own grid track;
                              since PR #52 list cards span the whole row (w-full, no max-w cap); grid full width), a
                              compact middle (SummaryFrame and SourceFrame — side by side from lg in the list,
                              `data-frames`, so lines stay short) and
                              a full-height rail at the writing end — Select pinned to its top, the Reject → bin →
                              Approve group anchored to its bottom (mt-auto)
  search-input.tsx            SearchInput: every search/filter box (home, /portal, My Space, banner picker, /review,
                              tag and attribution pickers, staging tags, find & replace). No `dir` while empty, so the
                              placeholder and caret follow the page (right in Hebrew); `dir="auto"` once typed;
                              `text-start rtl:text-right`; never text-left/pl-/pr-. The label guard checks its call sites
  relevance-indicator.tsx     RelevanceStrip (on /review cards: score · band with icon, community, reason in the
                              reader's language; nothing without a score) and RelevanceAssessment (/review/[id],
                              advisory card). Band colours ≥ 7.9:1; the Hebrew reason when `review6.reasonLang` is he
  bulk-decision-dialog.tsx    "Reject N items?" / "Move N items to the recycle bin?" (PR #55): the count and the first
                              8 titles, an optional shared reason for the bin only (Reject takes none, as on the
                              card), Cancel focused, Escape closes, a failed request stays as role=alert
  approve-dialog.tsx          the card's Approve (PR #52): GET /api/items/bulk-review?id= → the server's `aiPreview`
                              (what "with AI" would fill: empty fields only, known tags only); "Approve with AI
                              suggestions" / "Approve without AI suggestions" (or one "Approve item" when there is
                              nothing to add), a category picker when the record has none; POST bulk-review with one
                              item and the adoptAi flags — the browser never sends AI values. Modal: Cancel focused,
                              Escape closes, focus back on Approve; a refusal stays inside, role=alert
  review-decision-buttons.tsx  ApproveButton (text; `compact` on cards), BinIconButton (RecycleBinIcon: a bin with
                              recycling arrows, drawn here — lucide has none) and RejectIconButton (icon-only, 44px),
                              DecisionDialog (role=dialog naming the item; Cancel focused, Escape closes) — shared
                              by the queue cards and the workbench; Reject and the bin always ask first. On cards
                              (`compact`, PR #52) all three are one CARD_TILE: 52×44, white, 1 px #6f8bbf edge (≥ 3:1),
                              rounded-md; colour on icon/label only (#166534, #1b2a4a, #9f1239). The workbench keeps
                              the larger solid buttons
  redesign/                   the museum design (PRs #30–#31 as an admin preview; everyone's since #33):
                              routes.ts (isMuseumRoute: /, /portal, /portal/[id]), redesign-frame.tsx (client;
                              usePathname → data-ui-theme="redesign" + the indigo footer on museum routes, the
                              working footer elsewhere; one Masthead everywhere),
                              redesign.css (palette, every selector scoped under [data-ui-theme="redesign"],
                              re-points the shared Tailwind tokens), redesign-footer.tsx, redesign-home.tsx
                              (hero + GET search to /portal?q=, category arch cards, newest records, three
                              featured categories), category-slider.tsx (RTL-aware Previous/Next, below the cards, each disabled at its edge; the home's
                              recently added is six compact cards, one row of six from lg; since 24.12.2026 the hero, the gates (w-36/sm:w-44)
                              and the featured cards (16:9, p-3.5) are scaled to that row), home-model.ts
                              (pure: pickCover, featuredCategories, mediaKind), hero-image.tsx (the optional
                              public/images/hero-synagogue.jpg, object-cover, fades in, gone if missing)
    portal/                   /portal: portal-model.ts (pure: the URL is the state; the original
                              param names, repeated `keyword` = several tags ANDed; hrefWith/toggleHref/
                              toggleKeywordHref/pageHref/activePills), redesign-portal.tsx (server: same
                              queries as the classic page; facet counts from getPortalFacetOptions; "Back to
                              Home", h1, sidebar of Category/Media type/Period/Tags/Community, search, saffron
                              pills, status, grid, pagination, empty state), portal-search.tsx (ARIA combobox
                              with ↓/↑/Enter/Escape; tag suggestions from the results' own tags; a GET form
                              without JS), facet-section.tsx (h3 + disclosure, option links with counts, "Show
                              all"), filter-drawer.tsx (one toggle below `lg`), result-card.tsx + result-media.tsx
                              (4:3 frame per kind: photo mat, document page or parchment, audio waveform, video
                              plate; metadata, indigo category pill, up to 3 tag chips that toggle)
  staging/                    the Advanced Upload screens: drafts-list.tsx (scope staff → Draft uploads, mine →
                              My Space #my-drafts), workbench.tsx, tree-pane.tsx,
                              preview-pane.tsx, details-pane.tsx, dialogs.tsx (name, move, confirm, batch
                              details), modal.tsx (focus in, Tab trapped, Escape, focus back to the opener)
  dropzone.tsx                drag-and-drop panel around the real picker buttons (not a control
                              itself: no role, no tab stop); used by archive-upload-flow (files and
                              whole folders, paths kept) and each bulk-upload card's media area;
                              a drop goes through the same handler, allow-list and messages as the button
  record-feedback.tsx         public comments + correction form
  record-edit-link.tsx        server component: shows "Edit" only to who may edit
  my-space/                   my-space-banner.tsx (0054: photograph + computed scrim or gradient; name at the start;
                              unframed Items/Approved/Pending; pencil-only → picker: a flex search field with a clear
                              button, presets, Automatic, No image, and (0055) debounced archive results);
                              my-space.tsx (client container: holds the links so new ones appear on top, revoked
                              ones change in place; with `collectionUpload` it adds "My draft uploads", the
                              person's own staging drafts, 0058); my-space-list.tsx (filters + cards; sharing on top: Select to
                              share / Share per card, pending disabled with a hint unless permitted, blocked notice,
                              files-only reminder, "Select all in view", "Share by tags"; the selection is a list of
                              ids kept across filters, ≤ 200; search bar above "Your items" (heading + count on one row),
                              collapsed and inert by default, opened only by clicking the fixed magnifier tab at the
                              writing-start edge (never on hover), animated grid rows 0fr↔1fr over 500 ms, × /
                              Escape to close; above it "Upload item" + (getArchiveUploader) "Collection upload",
                              beside "Your items" while closed; a far-edge jump tab with the count);
                              share-basket.tsx (framed panel below the list, own scroll region; remove ×, Clear,
                              "Share selected (N)"); share-dialog.tsx (single /
                              selection / tags: title, what the family will see, tag chips + AND/OR from 2 tags +
                              live count, POST /api/my-shares, then URL + Copy + Open); my-shared-links.tsx (list,
                              Copy / Open preview / "Remove link" → alertdialog with two choices: Deactivate (DELETE) or Delete
                              permanently (DELETE ?permanent=true); a deactivated card: Renew (PATCH; hidden when blocked) and
                              Delete permanently (confirmed); wide cards, one header
                              row, up to 4 overlapping darkening previews + OpenEnvelope SVG; revoked: no pictures);
                              my-item-editor.tsx (dialog: (A) words, (B) crimson deletion request; PATCH
                              /api/my-items/[id], 409 explained)
  sharing/                    share-viewer.tsx (header, files-only notice, published cards → /portal/[id], files-only
                              cards "Item N", empty state) and share-media.tsx (image / PDF frame / audio / video /
                              file card, Previous/Next with "Page 2 of 5", only ever /api/shares/[token]/files/[id])
  sharing-controls.tsx        on every account on /manage/accounts, waiting contributors too (admin): pills (blocked, pending-item sharing
                              off/until/expired/permanent, active links), a "Manage sharing" disclosure: block/unblock
                              (confirm dialog when links are active, optional revoke-all), Off/Temporary (7, 30 days,
                              a date; role=alert + aria-invalid)/Permanent → PATCH /api/manage/accounts/[id]/sharing
  attribution-picker.tsx      "Attribute to user": search /api/users/search, results as buttons, chip + remove
                              (no ARIA combobox claimed); in the Collection Upload form and the workbench's
                              Batch details. attribution-editor.tsx: the same, after the fact (upload-status
                              batch card, top of /review/[id]) → PATCH …/attribution
  deletion-request.tsx        DeletionRequestBanner (top of /review/[id], whole note, link to #review-decision)
                              and DeletionRequestStrip (queue card); crimson with white text
  contributor-badge.tsx       "From item contributor" on comments (record page) and corrections (/review/corrections)
  related-value.tsx           a record's field value, linked to /portal when another record shares it
  site-nav.tsx                PrimaryNav (Home, explicit on every page, current on /; Explore, Contribute,
                              Guides), ArchiveNav (experts: Quick Upload, Collection Upload, …), AccountNav
  masthead-shell.tsx          the bar; for experts/admins only, the Archive row under it: closed until asked
                              (no timer, scroll, wheel or pull opens it), hover the tab to reveal (folds
                              HOVER_CLOSE_MS after leaving), click the tab to open and keep, pin, × / Escape to
                              close; inert while folded. A pending account gets its notice in a plain strip.

src/lib/
  sharing/engine.ts           pure: canCreateShareLinks, canShareUnapprovedItems, unapprovedSharingState, matchesTags
                              (AND/OR, case-free), resolveShare (ownership re-check; published → public data;
                              pending + permission → files only; else nothing), tokens (32 bytes base64url)
  sharing/schema.ts           CreateShareBody (strict single | selection ≤ 200 | tags ≤ 20), AdminSharingBody, expiryProblem
  sharing/server.ts           withPreviews (≤ 4 per ACTIVE link via resolveShare; revoked: [] and never read),
                              loadShare (service role; null for unknown/revoked/blocked/missing 0053), loadMySharing
                              (capability + links; available:false before 0053), createShareLink, listMyShares,
                              revokeShareLink, revokeAllShareLinks, countActiveShareLinks
  sharing/preview.ts          pure, for the browser: shareEligibility (published / files-only / none),
                              notShareableReason, matchableTags, shareableTagList, previewTagMatch — the engine's
                              rules, tested equal to resolveShare
  my-space/banner.ts          pure: bannerPool (photographs only, safe names), friendly names (KNOWN / humanize),
                              automaticPick (FNV-1a of the account), resolveBanner, contrast maths, scrimFor
                              (family by temperature, opacity solved for ≥ 4.6:1 over every pixel), SAFE_SCRIM
  my-space/banner-server.ts   listBannerImages (reads public/images/, sharp 32 px sample, cached per mtime),
                              loadMyBanner (editable only once 0054 exists), saveBannerChoice (23514 → 503: 0055
                              missing), readArchiveBanner (0055: published + a picture, scrim measured from the
                              stored file, cached per file), resolveChoice, searchArchiveImages (published items
                              with a picture, matched in every stored language: the record, item_translations
                              (not transcripts), exact tag, translated tag labels; titles in the reader's language; ≤ 24)
  sharing/client.ts           SharePreview, MyShareLink (previews), MySharing, createShare / revokeShare (fetch), shareUrl
  users/queries.ts            searchUsers / getUserSummaries / userExists (service role; id, name, e-mail only)
  items/my-items.ts           MyItemPatch (strict: edit | deleteRequest | cancelDeleteRequest), itemOwner, myItemState
  items/my-space.ts           filterMyItems, rowTags, myCounts (pure)
  items/queries.ts            ALL item reads (search/facets in portal-facets.ts — FacetFilters.keywords: several
                              tags ANDed, sent only by the museum /portal; queue order in
                              review-order.ts, duplicates/retry reads re-exported; listCategoryShowcase for the
                              redesign home: per fixed category, its public count and newest records;
                              readItemOwnership, listMyItems, readContributorFeedback (0052)); listReviewQueue also reads
                              `confidence` and, as the expert's session, each row's contributor name, batch name
                              and folder path in three chunked lookups (a refused lookup leaves them null)
  items/mutations.ts          ALL item writes (create, review decision, drafts, bulk, collector,
                              corrections, duplicates merge, re-read)
  items/status.ts             allowed status transitions
  items/edit-permission.ts    the "uploaded or approved" rule in TypeScript (mirrors SQL)
  items/review-handler.ts     the single review decision path used by single AND bulk review
  items/background-reading.ts / retry-*.ts   reading after "send without waiting"; nightly retries
  ai/spend*.ts, ai/live-gate.ts   the daily USD cap (0045): meteredClient wraps EVERY GoogleGenAI client
                              (gemini.ts, translate/*): checks the cap before each call, records
                              usageMetadata after; one admin email a day; live-gate = cap + role budget
                              for /api/analyze
  ai/reading-status.ts        why there is no reading, for experts: classifyReading() → kind unavailable |
                              retryable_failure and a reasonKey (aiStatus.reason.*). The queue tags a failed
                              reading's `error` with `[ai:<reason>]` (failureText/reasonFromError); older rows
                              are read by their text. Used by /review/upload-status, the /review rows
                              (listReviewQueue → aiReading) and the workbench notice (AiReadingNotice)
  ai/                         provider interface; gemini.ts, mock.ts (no key = labelled simulator),
                              prompt.ts (the reading prompt, incl. the community-terms rule)
  fields/registry.ts          the catalogue tree (every field, its group, its type)
  translate/                  machine translation of record text into he/hi/mr/ml (render.ts = present());
                              translateRecordInto (one language, for the reviewer), translateItemText (the
                              adopted item text into every language but its own, on publication; PR #56)
  vocabulary/                 keywords, variants, translations (load.ts also gives each term `labels`
                              {he, en}), candidates (AI or contributor); similar.ts (PR #51, pure, browser):
                              suggestTags — exact/prefix/contains/typo over every name and translation, plus
                              curated bilingual concept groups (CONCEPTS: weddings, synagogue, prayer, Torah,
                              family, music, food, festivals, Mumbai/Konkan/Cochin/Kolkata/Manipur…); no model
  mail/                       nodemailer + templates (receipt, published, notices, recovery, feedback)
  files/                      paths, validation, measuring, renditions, SHA-256 (hash.ts browser,
                              server-hash.ts server — the server one is the source of truth); posters (0056):
                              thumbnails.ts (pure rules: path, types, 500 KB, sniffing), thumbnails-server.ts
                              (grant check, read-back, removal), make-thumbnail.ts (browser only: video frame with a
                              5 s guard, PDF page 1 with pdf.js from /vendor/, never throws), poster-on-upload.ts
                              (posterFor: the one call the three upload screens make, importing the maker lazily)
  i18n/                       messages.ts (en), locales/*.json; .sources.json = hash of the English
                              source per key, used by `npm run i18n` to know what is stale
  supabase/                   server.ts (session client, getCurrentVolunteer/getCurrentAdmin),
                              admin.ts (service role — server only)
  backup/                     off-site backup destinations: s3.ts (SigV4 by hand), drive-files.ts
                              (incremental media copy to Drive files/, 25 MB limit), gdrive-bridge.ts
                              (Apps Script Web App; secret in the JSON body, redacted from every error)
  upload/                     archive-pairing.ts (pure grouping), archive-access.ts (pure mirror of
                              can_archive_upload(), Israel date; decides nav only), archive-access-server.ts
                              (getArchiveUploader: asks the DB), archive-item.ts (route body, Zod), batch-schedule.ts (Israel-hour windows, round-robin,
                              folder-path sanitising, default batch name), drop.ts (files from a drop; walks dropped
                              folders with webkitGetAsEntry so relativePath matches <input webkitdirectory>)
  duplicates/                 duplicate texts (0046): record.ts (the three stages, service role), background.ts
                              (the cron's check: claim, one compare call, auto_dismissed or pending_review),
                              queries.ts / mutations.ts (the review screen, as the expert), guard.ts; file-pairs.ts (pure:
                              live identical-file pairs, original = older, text kind, card marks) read by listFilePairs
  gdrive/                     Google Drive import (0050): url.ts (parseDriveFolderUrl: only drive.google.com
                              folder links, only the id kept), client.ts (Drive API v3 on www.googleapis.com
                              with GOOGLE_DRIVE_API_KEY; nothing pasted is fetched), walk.ts (walkDriveFolder:
                              paginated, cycle- and depth-safe; classifyDriveFile; planDriveImport groups with
                              archive-pairing.ts), report.ts (CSV, UTF-8 BOM, formula-safe), import.ts (inspect,
                              queue), worker.ts (processDriveImports: claim an item's rows, stream each file
                              into Storage, createItem like the archive upload), storage.ts, queries.ts, guard.ts
  staging/                    Advanced Archive Upload drafts (0051; UI in src/components/staging/): tree.ts (pure:
                              effectiveFor — text root→item, tag union, closest category, cascading exclusion;
                              applyOperation — move without cycles, reorder, merge, split, folders;
                              validateTree; AI_DECIDES = "None — the AI decides", stops an inherited category,
                              publishes none), vocabulary.ts (categories must be real or AI_DECIDES; known tags
                              → preferred spelling, new tags KEPT as typed — PR #51), seed.ts (a
                              new draft from a local manifest or a Drive plan, archive-pairing rules),
                              schema.ts (bodies; metadataErrors), server.ts (load, create, confirm, save via
                              staging_save_draft, delete + Storage, preview, CSV rows), publish.ts
                              (resumable publish with item claims), guard.ts (stagingActor: staff, or a windowed
                              account working on its own drafts — 0058; mayUseDraft; 409 answer)
                              client.ts (browser-safe: response types, call(), saveDraftRequest,
                              publishRequest, withConcurrency, coalesce), view.ts (pure, for the panes:
                              nodeEffective with where the category comes from and which folder excludes,
                              folderCounts, publishSummary, moveTargets); seed.ts exports folderPathOf so the
                              browser matches signed uploads (which answer fileName + folderPath) the same way
  text/normalize.ts           normalizeText / normalizedTextHash / duplicateStage (pure)
  ai/model-errors.ts          EmptyModelResponse (finish/block reason, safety, tokens), isTransientAiError,
                              QUEUE_AUTO_RETRIES (2): the queue requeues transient failures (background-reading.ts)
  ai/duplicate-merge.ts       compareTexts (one structured call) and enrichFromWeb (Search grounding; sources
                              from the grounding record); both through meteredClient
  ai/relevance.ts             the relevance score (0057), pure: RELEVANCE_RUBRIC (in buildInstructions), the
                              optional `relevance` schema fragment of the SAME reading (no extra call),
                              normalizeRelevance (clamp 0–100, decision = band of the score, community of 6 or
                              None, reasons ≤ 120; missing/malformed → null + warning), columns, relevanceOf, filter
  ai/relevance-seal.ts        server-only: the live reading's score crosses the contributor's browser only as an
                              AES-256-GCM seal bound to the file path (24 h); /api/items opens it, ignores anything else
  batches/                    archive batches (0044): queries.ts (upload-status reads, as the expert),
                              mutations.ts (create = service role; update = expert session), progress.ts
  items/ai-queue-plan.ts      which queued readings a run tries: batch windows + fair round-robin (pure)
  rate-limit.ts               in-memory limiter (per instance; good enough against casual spam)

supabase/migrations/          0001…0049, applied in order. Never edit an applied migration.
tests/unit/                   Vitest (≈900 tests). tests/e2e/ Playwright (permissions, admin).
.github/workflows/ai-queue.yml  DISABLED: the former every-10-minutes trigger. The queue is now called by a Supabase pg_cron + pg_net job (set up in Supabase, not in this repo; RUNBOOK)
scripts/                      deploy, backup, seed, translate-ui, backfill-checksums, backfill-relevance (PR #53: one-time
                              0057 scores for older readings; pure helpers in backfill-relevance-lib.ts; RUNBOOK), guides/capture
docs/                         RUNBOOK (incidents), decisions-2010 (Inon's decisions), phase reports
```

---

## 4. Data model in one screen

| Table | What | Who reads / writes |
|---|---|---|
| `items` | the record. `archive_batch_id` (0044) = the archive batch it came in; `status` pending/accepted/rejected/shadow_gallery; `category` (NULL = not catalogued → never public); `deleted_at` = in the bin; `reviewed_by`, `uploaded_by`; `collector_name`, `collector_credit_required`. `attributed_user_id` (0052) = the account it was uploaded for (owner = `coalesce(attributed_user_id, uploaded_by)`); `contributor_delete_requested`/`_note`/`_requested_at` = the owner's deletion request on a pending item, cleared by trigger when the item is decided. `item_text`/`item_text_lang` (0059) = the words written in the item, adopted by a reviewer (`review_item_with_text`), shown on `/portal/[id]` as "Text in this item" | public reads accepted+public+not binned+catalogued; experts write via policies (0036 rule for accepted rows) |
| `item_files` | files of an item; `checksum` = SHA-256; `backed_up_at` = when the Drive backup copied the bytes (NULL = not yet; 0040); `thumbnail_path` = a browser-made poster of a video/PDF under `thumbnails/` (0056; CHECK on the path) | via items |
| `ai_analyses` | the machine reading per file; `status` succeeded/failed/pending/queued (`queued` = bulk upload, read at quiet hours; 0041); `retry_count`, `last_retry_at` (also the queue's claim lease); `ai_relevance_score`/`_decision`/`_community`/`_reason`/`_reason_he` (0057: the advisory relevance score from the same reading; decision always the score's band); `translations` (0059: `{he, en}` of the summary and OCR text from the same call, with `sourceHash` fingerprints; `src/lib/ai/reading-translations.ts`) | experts only |
| `item_fields` | catalogue values, `source` contributor/ai/expert | experts write (0036) |
| `keywords`, `keyword_translations`, `keyword_candidates` (`source` ai/contributor, `item_id`) | vocabulary; `preferred_id` makes a row a variant (spelling) of another (0021) | public reads keywords; experts add, place (`branch_key`) and merge/split (`preferred_id`) — only those two columns (0047); merging goes through `merge_keyword()`, which moves every record's spelling in one transaction (published ones too) and logs an `edited` event each; **delete is administrators only**; experts judge candidates |
| `families`, `item_families`, `contributors`, `item_contributors` | people | contributors are experts-only |
| `item_translations` | machine translations of record text; field `item_text` (0059) is public like the others, `transcript` stays experts-only | public reads for public items |
| `item_duplicates` | suspected duplicate pairs, resolution; written by `flag_item_duplicates` from `createItem` on every upload path. Identical-checksum pairs (`same_content`) of two live records show on /review/duplicates and as a "Duplicate file" badge on /review cards | experts |
| `review_drafts` | an expert's unsaved review work | own rows only |
| `record_comments` (+ view `public_record_comments` without email) | public comments | public reads the view; writes only via route |
| `record_corrections` | proposed corrections, objections | experts only; writes only via route |
| `record_reports` | private "report a problem" from a record page (reason, details, reporter); open/resolved/dismissed (0042) | experts read and decide; writes only via route; **never** shown publicly, no anon grant |
| `archive_batches` | one per `/archive-upload` submission (מאגר): name, `source` browser/google_drive, `created_by`, `is_paused`, `active_from_hour`/`active_until_hour` (Israel time, inclusive, NULL = any hour, wraps midnight), `last_processed_at` (0044) | experts read; experts update name/pause/hours only (column grants); created by the upload route as the service role; **no** anon or pending access |
| `duplicate_enrichments` | a known file's new text, against the existing record (0046): `source` standard/archive_upload, `status` queued_ai → pending_review / auto_dismissed → merged / rejected; AI `ai_whats_new`, `ai_merged_draft`, `ai_web_enriched_draft` + `ai_web_sources`; unique (record, normalized-text hash) | experts and administrators only (RLS); written by the upload routes and the cron as the service role |
| `ai_queue_runs` | one row per call of `/api/cron/process-pending-ai` that passed the secret (0048): `caller` vercel-cron/external, the run's counts and reasons; kept 30 days. `/review/upload-status` warns when no external (10-minute) run arrived in 30 minutes | experts read; written by the route as the service role |
| `staging_drafts` | an Advanced Archive Upload draft (0051): `attributed_user_id` (0052) = the donor its items will belong to, `title`, `source` browser/google_drive, `status` draft/publishing/published/failed, `version` (optimistic locking), `metadata` (the batch answers), `drive_folder_id`, `drive_skipped`, `published_batch_id`, `created_by`/`updated_by` | experts read and save (only `title`, `metadata`, `version`, `updated_*`, via `staging_save_draft()`); created, published and deleted by the routes as the service role |
| `staging_folders`, `staging_items` | the draft's virtual tree: `parent_id`/`folder_id` (deferred keys, never cascading), `name`/`label`, `sort_order`, `note_text`, `category`, `tags`, `excluded`; items also `published_item_id`, `publish_status` (claimed/published/duplicate/failed) | experts edit through `staging_save_draft()` while the draft is `draft` |
| `staging_files` | a staged page (`role` media) or .txt (`role` text, Drive only, read into the note): `original_file_name`/`_folder_path`, `mime_type`, `size_bytes`, `storage_path` (`staging/{draft}/…`), `drive_file_id`, `copy_status` pending/processing/ready/failed, `copy_attempts`, `copy_error` | experts read, move between items; copies are the service role's |
| `gdrive_import_items` | one row per Drive file of a Drive import (0050): `batch_id`, `item_key`/`item_name`/`role` (media or text) /`position` (the archive item it becomes), `drive_file_id`, `folder_path`, `file_name`, `mime_type`, `size_bytes`, `md5_checksum`, `status` pending/processing/imported/failed, `attempts` (≤ 3), `error_reason` (a `gdrive.reason.*` key), `item_id`, `result` created/duplicate, `claimed_at` (lease). The batch keeps `skipped_files` and `import_settings` | experts read; written by the start route and the worker as the service role |
| `ai_daily_spend` | one row per Israel date: input/output tokens, `estimated_usd`, `cap_alert_sent_at` (0045); added to only by `increment_ai_daily_spend()` | administrators read; service role writes; **never** anon, pending or experts |
| `item_archive_paths` | an archive item's sanitised folder path ("1954/Bombay/Wedding") (0044). Not a column of `items` on purpose: every `items` column of a published row is readable by `anon` through PostgREST | experts read (workbench, status screen); written by the service role; **never** public |
| `profiles` | `my_space_banner_image` (0054: null automatic / 'none' / a file in public/images/; 0055: or item:<uuid> of a published archive photograph; written only by PATCH /api/my-space/banner); `role` pending/volunteer(=content expert)/admin; notify prefs; `archive_upload_from`/`archive_upload_until` (dates, both or neither, Israel calendar, inclusive; 0043); `sharing_blocked`, `unapproved_sharing_mode` disabled/temporary/permanent + `unapproved_sharing_expires_at` (temporary ⇔ a date), `sharing_updated_by`/`_at` (0053) | only admins update (`profiles_admin_update`); `can_archive_upload()` reads the window |
| `share_links` / `share_link_items` | family share links (0053): `token` (43-character base64url, unique), `owner_id`, `title`, `mode` single/selection/tags, `tag_filters` (tags only, 1–20), `tag_match_mode` and/or, `revoked_at`; items with `sort_order` | anon: nothing; owners read their own; written only by the server (service role) |
| `problems` | error log with codes (E-XXXXXX) | admins |

Roles (owners of items — 0052 — whatever their role, read their own items and edit a pending item's words: `docs/decisions-personal-space.md`; family share links — 0053 — any registered account unless blocked, published items only without the administrators' pending-item permission: `docs/decisions-family-sharing.md`): `pending` (no rights — no archive batches either — except `/archive-upload` while an administrator's dated window is open; it never opens `/review`, `/manage`, bulk upload or anyone's items, and what they upload enters as `pending`; see `docs/decisions-archive-upload.md`), `volunteer` (shown as **Content expert / מומחה תוכן**), `admin` (= "super admin"; there is no separate role — Inon's decision 20.10.2026).

---

## 5. Request paths worth knowing

| Path | What it does | Guard |
|---|---|---|
| `POST /api/uploads/sign` | signed upload URL into the private `heritage` bucket; for a **signed-in** uploader, also a non-blocking "you already uploaded this" hint, matched by SHA-256 against their **own live** records only (owner `coalesce(attributed_user_id, uploaded_by)`, status pending/accepted, not binned; the hint carries a safe `href`); anonymous uploads are never checked against the archive, and nobody is told someone else sent the same file (archival decision 25.11.2026: a second copy brings new context). Same-file-twice-in-one-upload is found in the browser. Experts' archive-wide duplicates in /review are unchanged (`src/lib/files/duplicate-hint.ts`). Rate limit (`src/lib/files/sign-limit.ts`): 12 a minute per IP for anonymous and pending callers; 300 per 10 minutes per person for experts, administrators and pending accounts inside an archive-upload window; a 429 carries `Retry-After`, which every upload screen waits out by itself (`src/lib/files/request-signature.ts`) | public, validated, size/type limited |
| `GET /api/users/search?q=` | registered accounts by name or e-mail (≥ 2 characters, ≤ 10, `id`/`name`/`email` only) for the attribution picker (0052) | experts and admins: 401 signed out, 403 others |
| `PATCH /api/my-items/[id]` | the owner's pending item: `edit` (title, notes, period, place, community — never tags: a body with `tags` is 400 and the item's tags are never written), `deleteRequest {note}`, `cancelDeleteRequest`; anything else in the body is 400 | owner (`coalesce(attributed_user_id, uploaded_by)`): 401/403/404; 409 once reviewed (checked again in the UPDATE) |
| `PATCH /api/my-space/banner` `{image: null \| 'none' \| file \| 'item:<uuid>'}` | the caller's own My Space banner (0054, 0055); a file in `public/images/` now, or a published archive item with a picture | signed in (401); path-like or unknown 400; before 0054 (or 0055 for an item) 503 |
| `GET /api/my-space/banner-images?q=` | published archive photographs for the banner picker (≥ 2 characters, ≤ 24, `private, no-store`) | signed in (401) |
| `GET /api/my-shares` / `POST /api/my-shares` `{mode: single\|selection\|tags, …}` | the caller's sharing capability and links; a new link (every item theirs: 404/403; only pending items without the permission: 403 `unapproved_needs_permission`) | signed in (401); creating: any registered account not blocked (403 `sharing_blocked`) |
| `DELETE /api/my-shares/[id]` | deactivate one's own link at once (`revoked_at`; stays listed, no previews, renewable); `?permanent=true` deletes it for good (row + items, active or deactivated) | signed in; 404 unknown, 403 not theirs |
| `PATCH /api/my-shares/[id]` `{action: 'renew'}` | renew one's own deactivated link (same token); answers the link with its live previews | signed in; 403 `sharing_blocked` when blocked; 404 unknown, 403 not theirs |
| `GET /api/shares/[token]/files/[fileId]` | 302 to a 2-minute signed URL (`?rendition` = the preview), after resolving the link again | anyone with the token; every refusal the same 404, `no-store`, `noindex` |
| `PATCH /api/archive-batches/[id]/attribution` / `PATCH /api/items/[id]/attribution` `{attributedUserId \| null}` | who a batch and all its items, or one item, belong to; null clears (0052) | experts and admins; an item under `canEditRecord`; unknown account 422 |
| `POST /api/analyze` | Gemini reading (counts against the daily quota) | public, rate limited |
| `POST /api/uploads/own-duplicates` | `{checksums}` (1–200 SHA-256, strict) → the caller's **own** live matches `{checksum, itemId, state, href}`; `href` is `/portal/[id]` when published, else `/review/[id]` for experts and `/my-space` for everyone else (`src/lib/files/own-duplicates.ts`, `findOwnDuplicates` in `src/lib/items/duplicate-queries.ts`); `private, no-store`; 60 per 10 minutes. Called by Standard and Quick Upload before uploading (`src/components/own-duplicate-panel.tsx`): matches are skipped unless "Upload it anyway" is ticked (`docs/decisions-own-duplicates.md`) | signed in (401 otherwise) |
| `POST /api/items` | creates an item: forces `pending`, stores checksums, flags duplicates, records contributor tag proposals, sets `uploaded_by` for **any signed-in account** (since 24.12.2026; expert-only: vocabulary writes and the archive-wide duplicate skip). Own-duplicate backstop: when every stored file is already one of the caller's own live records and `allowOwnDuplicates` is not set, `createItem` throws `OwnDuplicateRefused`, removes the uploaded copies and the route answers `409 own_duplicate` with own matches only | public, Zod |
| `POST /api/items/[id]/reject` | reject from a /review queue card after the confirmation dialog: reads the stored record (`getItemDetail`) and passes it unchanged to `reviewItem` with status `rejected` (`rejectStoredRecord` in `src/lib/items/review-handler.ts`); the body is ignored; 401/403 as the review route, 409 on a refused transition | approved expert (`getCurrentVolunteer` + `reviewGuard` + RLS) |
| `POST /api/items/[id]/review` / `POST /api/items/bulk-review` | the decision (same handler, `reviewRecord`); publishing needs a category. `GET /api/items/bulk-review` also answers each row's `aiPreview` (PR #52: what the fill would write, `aiPreviewFor`, null when nothing; never takes the answer down). Bulk takes `adoptAiCategory` / `adoptAiOtherFields` (default false): the route re-reads each record and fills only **empty** fields (null or whitespace; tags only when none chosen) from its primary reading when it `succeeded`, is not `mock` and not `off_topic` (`src/lib/items/bulk-ai-fill.ts`): category; then description, community, language, period, origin, tags already in the vocabulary (never new terms), and the AI's catalogue rows. What was filled is recorded as `item_events.changes.ai_filled`. The screen asks for an explicit confirmation checkbox, then offers two equal buttons (fill / don't fill other fields); `GET` gives each row's usable `suggestedCategory` | expert; accepted records need the 0036 rule |
| `GET/POST /api/items/[id]/reviewer-translation` | PR #56: GET `?lang=he\|en` = what is stored and still current for that language, and what is missing (never the model); POST `{lang}` = make what is missing for that language only (`translateRecordInto`, one metered call, cached), answering `cap`/`unavailable`. Called by `ReviewerTranslation` on `/review/[id]` at most once per tab | expert (`reviewGuard`) |
| `POST /api/items/bulk-decide` | PR #55: `{ action: 'reject' \| 'bin', ids (1–50, unique), reason? (bin only, ≤ 300) }` → per record exactly the single decisions: `rejectStoredRecord` (the stored record, status rejected, `review_item` transitions and events) or `binStoredRecord` (`deleted_at`/`deleted_by`/`deleted_reason`), each with `reviewGuard`; one failure never stops the rest; answers `results[]` with each id's ok/status/error, and the counts | expert (route + RLS; 401 signed out, 400 malformed) |
| `PUT/DELETE /api/items/[id]/draft` | review drafts | expert, own |
| `/api/items/[id]/duplicates` | not-a-duplicate / merge into older | expert (+0036 rule for published) |
| `/api/items/[id]/reread`, `/api/cron/reread` | retry a failed reading (cron daily 01:15 UTC, ≤ `AI_RETRY_DAILY`, 3 tries max) | expert / cron secret |
| `POST /api/archive-batches` | starts the archive batch for one `/archive-upload` submission (name = chosen folder, or "Collection Upload YYYY-MM-DD HH:mm") | whoever may archive-upload (`getArchiveUploader`); service role writes |
| `POST /api/items/archive-upload/enrichment` | an archive item whose files the pre-check found already in the archive: its .txt only, no upload — the three stages; answers the stage, never the record; 409 `not_duplicate` → the browser uploads as usual | whoever may archive-upload, into their own batch |
| `POST /api/duplicates/[id]/scan-merge`, `/web-enrich`, `/approve`, `/reject` | the expert's actions on a duplicate text: one metered compare call; one metered Search-grounded call; the edited text onto `items.description` (canEditRecord + RLS, audited `edited`); set aside | expert (`getCurrentVolunteer`): 401 signed out, 403 pending; AI routes 429 `cap_reached` at the daily cap |
| `PATCH /api/manage/keywords` `{action: place \| merge \| split}` / `DELETE` | place a term in a branch, merge it into another (`merge_keyword()`, answers `{merged: {from, into, records}}`), split a variant off; 404 when nothing changed (never a silent OK), 409 with the 0021 trigger's reason, 403 if the database refuses, 503 before 0047 | PATCH: expert (`getCurrentVolunteer`) + RLS `keywords_expert_update` (0047); DELETE: admin + `keywords_admin_delete` |
| `DELETE /api/archive-batches/[id]` | cancel & delete a batch: its unpublished items (and their files, readings, folder paths) are deleted, published ones kept and detached; answers `{deleted, kept, storageLeft}` | admin (`getCurrentAdmin`) + `cancel_archive_batch()` checks `is_admin()` (0045) + page shows the button to admins only |
| `POST /api/items/archive-upload/duplicates` | which of up to 500 SHA-256 checksums the archive already holds (live records' files, or queued readings) — checksums only, never which record | whoever may archive-upload |
| `POST /api/archive-batches/[id]/retry` `{itemId?}` | "Retry AI": a failed item's readings, or every failed one in the batch, back to the queue (`requeue_failed_readings()`, 0049); 409 when nothing is left to retry | expert (`getCurrentVolunteer`): 401 signed out, 403 pending; the function checks `is_volunteer()` |
| `PATCH /api/archive-batches/[id]` | pause/resume, rename, or set active hours (`hours: {from, until}`, both or neither, 0–23) | expert (`getCurrentVolunteer`) + RLS `archive_batches_expert_update` + column grants |
| `POST /api/items/archive-upload` | one paired item of an archive upload: Zod (`src/lib/upload/archive-item.ts`), granted files only, forces `pending`, no category; must name the caller's own batch (`batchId`); folder path sanitised into `item_archive_paths`; files the archive already holds are left out (checked on the stored bytes) unless an **admin** sends `allowDuplicates`; when every file is known, the three stages run on its text (0046) and the answer is `{ duplicate: no_text | identical | enrichment }`; the .txt kept as `contributor_description`; images/PDFs always `queued` (the .txt and folder go to the reading as context), videos none; windowed accounts are recorded as the contributor and get a receipt link; 503 `migration_required` until 0041 | `getArchiveUploader()` → DB `can_archive_upload()` (0043); proxy rewrites `/archive-upload` to 403 no-access |
| `PATCH /api/manage/accounts/[id]` `{archiveUploadFrom, archiveUploadUntil}` | set or clear a pending account's archive-upload window; both dates or neither, from ≤ until; 409 if the account is not pending | admin |
| `PATCH /api/manage/accounts/[id]/sharing` `{sharingBlocked?, revokeLinks?, unapprovedMode?, unapprovedExpiresAt?}` | block/unblock sharing (optionally revoking every link), pending-item permission off / temporary (future, ≤ 1 year) / permanent; stamps `sharing_updated_by`/`_at` | administrators only: 401 signed out, 403 everyone else |
| `POST /api/items/bulk-upload-item` | one item of an expert bulk upload: Zod (`src/lib/items/bulk-upload.ts`, shared with the screen), granted files only, forces `pending`, no category, `uploaded_by` = expert, period/credit from the expert; images and PDFs get a `queued` reading, videos none; 503 `migration_required` until 0041; the same own-duplicate backstop as `/api/items` (`allowOwnDuplicates`, 409 `own_duplicate`) | expert (`getCurrentVolunteer`) |
| `GET /api/cron/process-pending-ai` | reads queued analyses every 10 minutes (a Supabase `pg_cron` + `pg_net` job; the GitHub Actions workflow is disabled; stops claiming after `AI_QUEUE_SOFT_LIMIT_MS`, 220 s → `stopReason: time_budget_reached`; `AI_QUEUE_PER_RUN` up to 20; `vercel.json` 23:30 UTC as a daily fallback); archive-batch readings only when the batch is unpaused and the Israel hour is in its window, shared round-robin across batches (`ai-queue-plan.ts`), `last_processed_at` stamped; archive items get an `<archive-context>` block (folder path, .txt marker) and the .txt, cut at 20,000 characters, as the note; skips if ≥ `AI_QUEUE_BUSY_THRESHOLD` live readings in 20 min (`busy`) or if today's Pacific-day usage would eat into `AI_QUEUE_RESERVE` of `AI_DAILY_BUDGET` (`quota_reserve`); ≤ `AI_QUEUE_PER_RUN` per run; sends the expert's notes and an `<attached-media>` note for video/YouTube, never video bytes (`src/lib/items/ai-queue*.ts`) | cron secret + `CRON_HOME=1` |
| `POST /api/import/gdrive/inspect` / `start` | inspect: walk a shared Drive folder (metadata only) and answer counts, the items and every file left out with its reason (Google Docs, unsupported type, too large, shortcut/unreadable, too deep, orphan .txt); 422 when the folder is not shared with "anyone with the link"; 503 `not_configured` without `GOOGLE_DRIVE_API_KEY`. start: walks again **on the server** (never a list from the browser), creates the batch (`source google_drive`) and queues every file `pending`; 409 when nothing can be imported | expert (`getCurrentVolunteer`): 401 signed out, 403 pending (also with an archive window) |
| `GET /api/import/gdrive/[batchId]/report` | the batch's skipped and failed files as CSV (UTF-8 BOM; Path, File Name, Reason in the reader's language) | expert + RLS |
| `GET/POST /api/staging/drafts` | list drafts (counts, copy progress, who started / saved, when; `?mine=1` = the caller's own); create one from a local manifest (≤ 1,000 files; answers signed upload URLs into `staging/{draft}/`) or a Drive folder (walked again on the server; files queued for the worker) | `stagingActor`: experts every draft; a pending account inside its window (0058) lists only its own, creates only from local files and never with an attribution (403); 401 signed out, 403 anyone else; RLS 0051 + 0058 |
| `POST /api/staging/drafts/[id]/files/confirm` | each local upload checked in Storage (present, right size) → `ready` / `failed` | expert, or the draft's creator inside its window (0058); anyone else's draft 404 |
| `GET/PATCH/DELETE /api/staging/drafts/[id]` | the whole draft with each item's effective text/tags/category/exclusion and the vocabulary; edits applied to the stored draft, checked (no cycles, vocabulary only) and saved with `expectedVersion` — **409 with the current version and who saved last**, never a silent overwrite; delete removes every `staging/{draft}/` object (409 while publishing); an attribution change is staff only (403) | expert, or the draft's creator inside its window (0058); anyone else's draft 404 |
| `GET /api/staging/drafts/[id]/files/[fileId]/preview` / `skipped-report` | a 5-minute signed Storage URL for a ready page (never Drive); the CSV of Drive skips and failed copies | expert, or the draft's creator (0058); anyone else's 404 |
| `POST /api/staging/drafts/[id]/publish` | `expectedVersion`; refused while an included file is still copying (409), answers incomplete (422) or version moved (409); creates the batch once, publishes included items in time-boxed, claimed, idempotent steps via `createItem` (pending, AI queued, the expert's category and terms), then deletes `staging/{draft}/` | expert, or the draft's creator inside its window (0058: ownership checked before the service role publishes); anyone else's 404 |
| `GET /api/cron/process-gdrive-import` | the Drive import worker, every 5 minutes from a Supabase pg_cron + pg_net job: per item, stream each file from Drive into Storage and `createItem` (pending, AI reading queued, duplicates filtered); 403/404 = permanent failure, 5xx/network = back to the queue, 3 attempts; one run takes an item once, ≤ 25 items, stops claiming at 220 s | cron secret + `CRON_HOME=1` |
| `GET /api/cron/backup` | nightly off-site copy (21:45 UTC): Google Drive via the Apps Script bridge (`src/lib/backup/gdrive-bridge.ts`) when `BACKUP_GDRIVE_*` is set, else S3 (`src/lib/backup/s3.ts`); every table live-counted and read in 1000-row pages; Drive gets a manifest last and keeps 14 runs, then copies media files incrementally to a permanent `files/` folder (`item_files.backed_up_at`, migration 0040; ≤ 20 files and 25 MB each per run; `src/lib/backup/drive-files.ts`) | cron secret + `CRON_HOME=1` |
| `/api/records/[id]/feedback` | public comment, correction, or private problem report (`reason`, 0042; mailed to the approving expert only, never the uploader) (honeypot, timing, rate limit) | public |
| `/api/reports/[id]/decision` | resolve/dismiss a private report | expert (+ RLS: open rows, decided_by = caller) |
| `/api/corrections/[id]/decision`, `/objection` | accept/decline; uploader's objection via signed link | expert / signed token |
| `/api/auth/forgot`, `/api/auth/reset` | password reset by our own email; always a neutral answer | public, rate limited |
| `GET /api/files/[fileId]` | serves files through short signed URLs; public files inline, no download. `?poster` (0056): the file's poster, after every check the file itself gets (published / owner / expert / bin = admin) — experts get the poster too (unlike `?rendition`); 404 when there is none | visibility checked with service role |
| `POST /api/uploads/thumbnail` | signs a poster upload: `{mimeType: image/jpeg|image/webp, byteSize ≤ 500 KB}` strict → a fresh `thumbnails/YYYY/MM/<uuid>.(jpg|webp)` + grant; the upload routes accept `thumbnail: {path, grant, expiresAt}` per file, and `createItem` reads the bytes back (JPEG/WebP signature, ≤ 500 KB, video/PDF only) before storing `thumbnail_path`, else deletes it | as /api/uploads/sign (same rate limit) |
| `POST /api/items/[id]/thumbnail` | attach a poster to one of the record's video/PDF files ("Generate preview"): grant + read-back checks, replaces and removes an older poster; 503 before 0056 | expert/admin who may edit the record (`reviewGuard`) |

---

## 6. How to work here

```bash
npm install
npm run dev               # localhost:3000 — talks to the REAL Supabase project in .env.local; be careful
npm run verify            # typecheck + lint + vitest + build — must be green before any commit
npm run test:e2e          # Playwright permission suite (needs test accounts)
```

- **Production is https://archive.indianjews.org**: Vercel project `ijhc-heritage-portal` in the Center's team `indianjews`. It deploys every push to `master` on its own and is the cron home (`CRON_HOME=1`: backup, translate, reread); its environment variables are managed from the Center's Vercel account. To deploy from the CLI, link first (`npx vercel link --scope indianjews --project ijhc-heritage-portal`); never run the CLI unlinked or from a worktree such as `../ijhc-autofix`, which creates a new project.
- **Legacy (deprecated):** `heritage-portal-snowy.vercel.app`, project `heritage-portal` in the original developer's personal Vercel account, was the main site until the move to the Center. It is not production. If it is still running against the same Supabase project, make sure it does not set `CRON_HOME=1`, and check which deployment a failure came from before diagnosing it (the two can hold different `GEMINI_API_KEY` values).
- **Migrations are applied by hand** in the Supabase dashboard SQL editor (project `llfwnitakmhuyexvqvft`), each wrapped in `begin; … commit;`, **before** the code that needs them is pushed. Record each in `docs/RUNBOOK.md` with how to undo it.
- **Accessibility** (WCAG 2.0 AA / SI 5568) is a standard, not a phase: see the section in `AGENTS.md`. `tests/unit/accessibility.test.tsx` renders the layout, menus and forms and also scans every `.tsx` — an unnamed button or link, an unlabelled field, `outline-none`, a second `<main>`, an ARIA menu/tab role, or a colour token below 4.5:1 (3:1 for field edges and the focus ring) fails `npm run verify`. Field edges use `border-control`. The public statement is `/accessibility` (`ACCESSIBILITY` in `src/lib/legal.ts`, both languages, with its own review date).
- **Strings**: add the key to `messages.ts` and `he.json` by hand. `npm run i18n` machine-translates hi/mr/ml and **costs Gemini calls** — run it deliberately, not in a loop.
- **Tests**: every new piece of logic gets a unit test. Do not delete or skip a test to get green; if behaviour changed on purpose, update the test and say so in the commit.
- **Docs that must follow a feature**: this guide (map, data model, request paths, permissions) and `docs/RUNBOOK.md` (every migration and how to undo it). `npm run sync:vault` is an optional personal tool (needs `OBSIDIAN_VAULT_PATH`), not part of finishing a feature.
- **Bug reports** come from the Center's sheet "Contributors Reports .xlsx" and by email; the `ijhc-fixer` scheduled agent triages them into branches `fixes/<id>` in the worktree `../ijhc-autofix`. It never deploys.

## 7. Things that look wrong but are deliberate

- Field **values**, keyword names without a translation and `source` are shown in the original language even when the interface is translated.
- Uncatalogued items (category NULL) are invisible to the public even when `status = accepted`; they wait on `/review` under "Published without a category".
- The review queue is oldest-first, with items whose AI reading failed or is still running placed after the readable ones.
- Queue cards (24.12.2026, second pass): the summary frame (ochre edge) gets "Show all / Show less" only when the clamp really hides text (measured, re-measured on resize); the source is its own frame (deep-blue edge, "Source", a dash read as "Not recorded" when empty) in both views; the three decisions are a column at the card's writing end. Third pass (proportions): the rail reads top to bottom Select → Reject → recycle bin → Approve (tab order the same); "Select" is a 44×44 checkbox named "Select: <title>" in the rail's top corner (top-left in Hebrew, top-right in English); the summary clamps to two lines in both views; list cards are a CSS grid — on phones the picture sits above the words and the rail runs down the whole end side, from `sm` one row (picture | words | rail). Fourth pass (image first): from `sm` the list's picture has its own track (`15rem`/`18rem`/`20rem` at sm/md/lg, 4:3) and the words `minmax(0,1fr)`, with the list capped at `max-w-4xl` — measured at 1280 px: picture 320×240, words 448 px (was 144 px vs 780 px); the rail spans the card (`self-stretch justify-between`): Select at the top, the decisions at the bottom.
- Search boxes and `dir`: an empty `dir="auto"` input resolves to left-to-right, which put Hebrew placeholders on the left. `SearchInput` leaves `dir` off until there is text. `/manage/problems`' lookup box stays `dir="ltr"` (it takes codes).
- AI relevance (0057, PR #49): each /review card shows the reading's relevance strip, and the filter bar has "AI relevance" (All / Suitable 70+ / Needs check 40–69 / Low relevance 0–39 / Not assessed yet). `listReviewQueue` reads the columns and retries without them before 0057. Advisory only; it decides nothing (`docs/decisions-relevance.md`).
- Deciding from a queue card (24.12.2026; PR #52): Approve opens the Approve dialog (with / without AI suggestions, approve-dialog.tsx; never a card whose contributor asked for deletion) — "Approve selected" still opens the approval table; /review/[id] already adopts AI values per field, explicitly; the red X and the bin icon open a dialog first. Reject from a card goes to `POST /api/items/[id]/reject`, which rejects the record **as stored** (the card never sends a record, so nothing it did not show can be rewritten or dropped).
- A comment appears immediately; a correction never changes the live record until an expert accepts it.
- Screenshots cannot be blocked on the web. Public media (`/`, `/portal`, `/portal/*`) only blocks right-click, drag, selection and the players' download buttons.
- Rate limits are per server instance (in memory); good against casual abuse, not against a determined attacker.
