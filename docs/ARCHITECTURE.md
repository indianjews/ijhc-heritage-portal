# Architecture — static core (Layer 1)

Evergreen facts about how the portal is built. No bug lists, no PR history:
those live in `docs/HANDOFF.md` (active state), `docs/CHANGELOG_COMPACT.md`
(guardrails) and `docs/MILESTONES.md` (compacted history). The detailed map
(every path, every column) is `docs/CODEBASE-GUIDE.md`; the non-negotiable
rules are `AGENTS.md`. Where they disagree, `AGENTS.md` wins.

Change this file only when a PR changes the architecture: a new core table, a
role rule, a cron or queue mechanism, or an invariant.

---

## 1. Stack and zero-cost constraints

| Layer | What | Constraint |
|---|---|---|
| App | Next.js 16 App Router (`src/proxy.ts`, not middleware), React 19, TypeScript, Tailwind v4 tokens in `globals.css` | `params`/`searchParams` are Promises; `cookies()` is async |
| Hosting | Vercel project `ijhc-heritage-portal` (team `indianjews`), region `fra1`, production `https://archive.indianjews.org`; every push to `master` deploys | Daily crons only (plan limit); functions `maxDuration = 300` s |
| Data | Supabase: Postgres + RLS + Storage (private bucket `heritage`) + Auth | Migrations applied **by hand** in the SQL editor, before the code that needs them |
| Scheduler | Supabase `pg_cron` + `pg_net`, every 10 minutes; the GitHub Actions workflow `ai-queue.yml` is disabled | Free; the job is set up in the Supabase project and is not in this repository (no migration); overlapping calls are harmless (claim lease) |
| AI | Gemini via `@google/genai`; model chain in `models.json` (`withFallback`) | Every client goes through `meteredClient` (USD cap); without a key the labelled mock provider is used |
| Mail | nodemailer over Gmail SMTP | — |
| Backup | Nightly to Google Drive (Apps Script bridge) or S3 | Drive bridge: tables + incremental media (`item_files.backed_up_at`) |
| Tests | Vitest + Testing Library (`tests/unit`), Playwright (`tests/e2e`) | `npm run verify` = typecheck + lint + tests + build, must be green |

Light mode only. UI strings in `src/lib/i18n/messages.ts` (en) and
`locales/he.json` (hand-written), hashed in `locales/.sources.json`; hi/mr/ml
are machine-translated (`npm run i18n` spends Gemini calls).

## 2. Roles and permission boundaries

Permission is enforced **three times**: RLS (and `SECURITY DEFINER` functions
that check the role themselves), the route handler, and the render (plus
`src/proxy.ts` for gated pages).

| Role | Can | Cannot |
|---|---|---|
| anonymous | read published + catalogued + not-binned records; contribute via `/upload` (enters `pending`); comment, suggest a correction, report a problem | query the archive for duplicates; see anything unpublished; `/review`, `/manage` |
| `pending` (new account) | same as anonymous, plus their own space (`/my-space`: read their own items, pending included; edit a pending item's words or ask for its deletion, 0052); family share links to their own published items unless an administrator blocked their sharing (0053); `/archive-upload` **only** inside an admin-set dated window (`can_archive_upload()`, Israel calendar, inclusive) — and, inside it, staging drafts they created themselves (0058: create from local files, organise, publish into `/review` as pending; never Drive, never for someone else, never anyone else's draft; `/my-space#my-drafts`) | `/review*`, `/manage*`, bulk upload, other people's items, archive batches, sharing pending items unless an administrator grants it |
| `volunteer` (shown as **content expert / מומחה תוכן**) | review queue and workbench, publish, Quick Upload (`/review/bulk-upload`), Collection Upload (`/archive-upload`), attribute uploads to a registered account and look accounts up (id, name, e-mail; 0052), duplicates, corrections, upload status, batch pause/hours, vocabulary place/merge/split, Retry AI, family share links to items they own (unless an administrator blocked their sharing; pending items only with the administrators' permission, as files only; 0053) | delete vocabulary terms, cancel batches, manage accounts, read `problems` / `ai_daily_spend` |
| `admin` (= super admin) | everything an expert can, plus accounts and windows, each account's sharing (block, pending-item permission; 0053), bin, delete terms, cancel & delete a batch, `problems`, spend | — |

SQL helpers: `is_volunteer()` (true for volunteer **and** admin), `is_admin()`,
`can_archive_upload()`, `can_edit_published()` / `can_edit_record_content()`
(0036: an expert edits a published record they uploaded or approved).
Who-can-do-what changes need the Center's approval, recorded in `docs/`
(`decisions-*.md`).

## 3. Core data

| Table | Role in the system |
|---|---|
| `items` | the public record; `status` pending/accepted/rejected/shadow_gallery; `category` NULL ⇒ never public; `deleted_at` = bin; `archive_batch_id`; owner = `coalesce(attributed_user_id, uploaded_by)` (0052); `contributor_delete_*` = a pending item's deletion request, cleared by trigger on the decision; `item_text`/`item_text_lang` (0059) = the words written in the item, adopted by a reviewer, published with the record |
| `item_files` | files; `checksum` SHA-256 (server-computed is truth); `backed_up_at`; `thumbnail_path` (0056: a browser-made poster of a video/PDF) |
| `ai_analyses` | machine reading per file: `queued`/`pending`/`succeeded`/`failed`, `error`, `retry_count`, `last_retry_at` (= queue claim lease); `ai_relevance_*` (0057, advisory relevance score, reviewers only); `translations` (0059, the reading's own Hebrew/English of its summary and OCR text, reviewers only) |
| `item_fields` | catalogue values with `source` contributor/ai/expert |
| `item_events` | audit trail (edited, published, reading_requeued, …) |
| `share_links`, `share_link_items` | family share links (0053): random token, owner, single/selection/tags (AND/OR), `revoked_at`; anon has no access, owners read their own, the server writes. Account flags on `profiles`: `sharing_blocked`, `unapproved_sharing_mode` + `_expires_at` (administrators only) |
| `archive_batches` | one per `/archive-upload` submission: pause, Israel-hour window, `last_processed_at`; `attributed_user_id` = the donor every item belongs to (0052) |
| `item_archive_paths` | sanitised folder path; a separate table because every `items` column of a published row is readable by `anon` |
| `duplicate_enrichments` | a known file's new text awaiting expert merge |
| `staging_drafts`, `staging_folders`, `staging_items`, `staging_files` | shared Advanced Archive Upload drafts (0051): a versioned draft, a virtual folder tree with notes/category/tags/exclusion that inherit down, and files snapshotted into `staging/{draft}/`; experts/admins see every draft; a windowed pending account only drafts it created, while its window lasts (0058); never in `/review` or public until published |
| `gdrive_import_items` | a Google Drive import's queue, one row per Drive file (0050); the batch keeps `skipped_files` and `import_settings` |
| `ai_daily_spend` | USD/tokens per Israel date; written only by `increment_ai_daily_spend()` |
| `ai_queue_runs` | one row per authorised queue call (caller, counts, reasons); 30-day retention; heartbeat for the status screen |
| `problems` | error log, code `E-XXXXXX` (`recordProblem`), admin-readable at `/manage/problems?code=` |
| `profiles` | `role`, notification prefs, archive-upload window |
| vocabulary | `keywords` (`preferred_id` = variant, `branch_key`), `keyword_translations`, `keyword_candidates` |
| people | `contributors`, `families`, `item_contributors`, `item_families` |
| feedback | `record_comments` (+ view `public_record_comments`), `record_corrections`, `record_reports` (private) |
| other | `item_translations`, `item_duplicates`, `review_drafts`, `archive_languages` |

Key functions (RPC / triggers): `review_item` (atomic decision; `review_item_with_text`, 0059, = the same plus the item text),
`claim_reading_retry` (nightly retry claim), `flag_item_duplicates` /
`resolve_item_duplicate`, `decide_record_correction`, `merge_keyword` (one
transaction), `cancel_archive_batch` (admin), `increment_ai_daily_spend`,
`requeue_failed_readings` (expert; 0049, arrives with PR #18), `community_counts`,
`similar_review_terms`.

## 4. Routes

**Pages.** Public: `/`, `/portal`, `/portal/[id]`, `/upload`, `/receipt/[id]`,
`/login*`, `/guides`, `/handling`, `/terms`, `/privacy`, `/accessibility`. Expert: `/review`, `/review/[id]`
(workbench), `/review/bulk-upload` (**Quick Upload / העלאה מקוצרת**), `/review/corrections`,
`/review/duplicates`, `/review/upload-status` (batch progress, queue
heartbeat, Retry AI, Drive import progress). `/review/import-drive` only
redirects to `/archive-upload#drive-import`. Windowed/expert: `/archive-upload` — **Collection Upload / העלאת אוסף** (one "Add files" window: this
device, or — experts/admins — a Google Drive link; one batch form; pairing
`name__N.ext`, `name.txt` = description and AI context, explained in a closed
disclosure at the bottom; "Organize in Advanced Upload" for anyone on the page,
Drive drafts staff only). Expert only: `/archive-upload/drafts` — **Draft
uploads / העלאות טיוטה** (every staging draft; anyone else is sent to their own
in `/my-space#my-drafts`).
Any signed-in account: `/my-space` (My Personal Space, 0052; since PR #36 also where family share links are made — one item, a basket kept across filters, or tags with a live count — and listed, copied and revoked). My Space's banner (0054, 0055) is a landscape from `public/images/` or any published archive photograph the person chooses (`PATCH /api/my-space/banner`, own row only; an archive choice is re-checked on every view and falls back to Automatic), with a scrim computed per photograph so its text is always ≥ 4.5:1. Anyone holding a link: `/share/[token]` (family share viewer, `noindex`, 0053). `/archive-upload/workbench/[id]` (the 3-pane staging workbench): experts any
draft; a windowed pending account only one it created (0058) — anyone else's is
404, and no attribution or `/review` links are shown to it. Manage:
`/manage/accounts`, `/manage/bin`, `/manage/families`, `/manage/vocabulary`
(experts place/merge/split; admins also delete), `/manage/problems` (admin).
The Archive row under the masthead is for content experts and administrators only, and opens only when asked (hover or click its tab; never on arrival or scroll). Hebrew pages set Rubik for page and section headings and Assistant for everything else — text, labels, numerals, card titles (`html:lang(he)` in `globals.css`), with no letter-spacing.

**API groups** (`src/app/api/`): `uploads/sign` (signed URLs, rate-limited per
role), `uploads/own-duplicates` (the caller's own live matches, signed in), `uploads/thumbnail` (poster signing, 0056), `analyze` (live reading, gated), `items/*` (create, review, reject-as-stored, poster attach, bulk-review,
drafts, duplicates, reread, `archive-upload*`, `bulk-upload-item`),
`archive-batches/*` (create, PATCH pause/hours, DELETE admin cancel,
`[id]/retry`), `duplicates/*`, `manage/*`, `records/[id]/feedback`,
`corrections/*`, `reports/*`, `files/[fileId]`, `auth/*`, `translate`, and
`import/gdrive/*` (Drive import: inspect, start, report), `users/search` (experts: accounts by name or e-mail), `my-items/[id]` (an owner's pending item), `my-shares` and `my-shares/[id]` (any registered account's share links), `shares/[token]/files/[fileId]` (a share link's files, public with the token), `manage/accounts/[id]/sharing` (admin), `archive-batches/[id]/attribution` and `items/[id]/attribution`, `staging/drafts/*` (staging drafts: list, create, confirm, get, save with a version, delete, preview, CSV, publish), `cron/*` (below). All writes go through `src/lib/**/mutations.ts`; all reads
through `queries.ts` — no component talks to Supabase.

## 5. Background AI queue

```
upload (bulk / archive)                                       expert
  └─► ai_analyses.status = 'queued'                            /review/[id]
                                                                   ▲
Supabase pg_cron + pg_net (*/10)    ─┐                             │ human decision
Vercel cron 23:30 UTC (fallback)    ─┴─► GET /api/cron/process-pending-ai
        Bearer CRON_SECRET, CRON_HOME=1     │  plan (ai-queue-plan.ts): batch unpaused + Israel hour
                                            │  in window, round-robin across batches
                                            │  claim queued→pending (lease last_retry_at)
                                            │  stop claiming at 220 s (AI_QUEUE_SOFT_LIMIT_MS);
                                            │  every call bounded by RUN_DEADLINE_MS 280 s
                                            ▼
                                  readInBackground → ai_analyses (never items)
```

- **Per run:** `AI_QUEUE_PER_RUN` (default 4, max 20). Skips when
  `AI_QUEUE_BUSY_THRESHOLD` live readings ran in the last 20 min.
- **Role budget:** only anonymous/pending work counts against
  `AI_DAILY_BUDGET` (default 20, Pacific day) minus `AI_QUEUE_RESERVE`
  (default 8); expert/admin uploads are bounded only by the USD cap. The live
  `/api/analyze` refuses anonymous/pending once the budget is used.
- **Spend cap:** `meteredClient` checks `ai_daily_spend` before every Gemini
  call and records `usageMetadata` after; `AI_DAILY_USD_CAP` default **$50/day**
  (Israel date); one admin alert email a day; at the cap calls answer
  `cap_reached` and queued readings stay queued.
- **Archive context:** archive items send an `<archive-context>` block with the
  sanitised folder path and the `.txt` (≤ 20,000 chars) as the note; video
  bytes are never sent (an `<attached-media>` note instead); videos are never
  queued.
- **Retries** (automatic requeue and Retry AI arrive with PR #18 / 0049): a transient failure (empty answer without a reason, 429, 408,
  5xx, network, timeout) is requeued for the next run, up to 3 attempts
  (`retry_count`). Experts' **Retry AI** calls `requeue_failed_readings()` →
  back to `queued` with a fresh count. The nightly `/api/cron/reread` (01:15
  UTC, ≤ `AI_RETRY_DAILY`, `retry_count < 3`) and `/api/items/[id]/reread`
  (immediate, no archive context) remain.
- **What experts see:** a failed or unreadable reading is shown as "AI reading
  unavailable" (permanent: video, recitation, safety, unreadable file) or
  "Temporary AI failure" (retryable), in plain words from
  `src/lib/ai/reading-status.ts`, never the raw error. The queue stores the
  reason as an `[ai:<reason>]` tag in `ai_analyses.error`; the full diagnostic
  stays in `problems` under the same code. Retry AI requeues only retryable
  failures.
- **Google Drive import** (0050): an expert's shared folder is inspected and
  queued by `/api/import/gdrive/*`; a second pg_cron job calls
  `/api/cron/process-gdrive-import` (every 5 minutes, 220 s guard, 3 attempts,
  403/404 permanent), which streams each file into Storage and creates the
  archive item, whose reading then joins this queue. Only
  `https://www.googleapis.com/drive/v3/` is ever fetched, with a folder id that
  passed a strict pattern.
- **Staging drafts** (0051): the same worker then copies staging drafts' Drive
  files into `staging/{draft}/` (after archive imports, same 220 s guard and
  per-run cap, 3 attempts, 403/404 permanent); no second pg_cron job. Local
  drafts upload by signed URL. Publishing a draft goes through `createItem`
  like the archive upload (pending, AI reading queued), with the expert's
  category and vocabulary terms, which the AI never writes.
- **Model chain:** `withFallback` moves to the next model on 429, 404, 503
  after one retry, its own per-model timeout, and `finishReason: RECITATION`
  (once per model, no retry on the same model). If every model recites, the
  `EmptyModelResponse` names them all and is permanent (`FINAL_FINISH`), so the
  queue marks it failed instead of requeuing it.
- **Heartbeat:** each authorised call writes `ai_queue_runs`; a `pg_net` call
  is recorded as `external` (only Vercel's own cron is `vercel-cron`), and
  `/review/upload-status` warns when no external run arrived in 30 minutes.
- **Duplicate texts:** the same run also processes `duplicate_enrichments`
  (`queued_ai`) under the same guard.

Other Vercel crons (all `CRON_HOME=1` + `CRON_SECRET`): `/api/cron/reread`
01:15, `/api/cron/translate` 20:15, `/api/cron/backup` 21:45 UTC.

## 6. Configuration (names only)

**Vercel environment variables.**
- Supabase: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (server-only)
- Site: `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_ARCHIVE_CONTACT`, `NEXT_PUBLIC_GA_ID`, `NEXT_PUBLIC_CLARITY_ID`, `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION`, `GUIDES_BASE`
- Crons: `CRON_SECRET`, `CRON_HOME`
- Google Drive import: `GOOGLE_DRIVE_API_KEY` (server-only)
- Gemini: `GEMINI_API_KEY` (server-only), `AI_PROVIDER`, `GEMINI_MODEL`, `GEMINI_FALLBACK_MODELS`, `GEMINI_TRANSLATE_MODEL`, `GEMINI_TRANSLATE_MODELS`, `GEMINI_PAID_TIER`, `GEMINI_WEB_SEARCH`
- Spend: `AI_DAILY_USD_CAP`, `GEMINI_PRICE_INPUT_PER_M`, `GEMINI_PRICE_OUTPUT_PER_M`, `GEMINI_PRICE_SEARCH_PER_CALL`
- Queue: `AI_DAILY_BUDGET`, `AI_QUEUE_RESERVE`, `AI_QUEUE_PER_RUN`, `AI_QUEUE_BUSY_THRESHOLD`, `AI_QUEUE_SOFT_LIMIT_MS`, `AI_RETRY_DAILY`
- Mail: `GMAIL_USER`, `GMAIL_APP_PASSWORD` (server-only), `PROBLEM_ALERT_EMAIL`
- Backup: `BACKUP_GDRIVE_WEBHOOK_URL`, `BACKUP_GDRIVE_SECRET`, or `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`, `BACKUP_S3_BUCKET`, `BACKUP_S3_PREFIX`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY`

**Queue trigger:** the Supabase `pg_cron` job sends `Authorization: Bearer <CRON_SECRET>` through `pg_net`, so the same `CRON_SECRET` lives in Supabase too. The GitHub Actions secrets `PRODUCTION_URL` and `CRON_SECRET` belong to the disabled workflow only.

Optional local tooling: `OBSIDIAN_VAULT_PATH`.

## 7. Hard invariants (do not break)

1. AI output never lands in `items`; it goes to `ai_analyses` / `item_fields` (`source='ai'`) and a human moves it: field by field in the workbench, or by an expert's explicit, confirmed bulk approval that fills only empty fields, server-side, and records `ai_filled` in `item_events`.
2. Technical metadata is measured from the bytes or `null` ("not measured"); never invented.
3. No React component talks to Supabase (except uploading to a signed URL).
4. Permission is enforced in RLS, the route and the render; role changes need the Center's recorded approval.
5. Server-only secrets never get `NEXT_PUBLIC_`, never reach logs, `.env*` is never printed.
6. Unpublished or uncatalogued items, folder paths, contributor contacts, reports and spend are never public; anonymous uploads are never compared against the archive.
7. Every Gemini call goes through `meteredClient`; queued work respects batch pause/hours, role budget, the 220 s guard and the USD cap. Tests never call live Gemini or send live mail.
8. Never edit an applied migration; add the next number, with undo SQL in `docs/RUNBOOK.md`.
9. WCAG 2.0 AA / SI 5568: the accessibility guard tests stay green; no overlay widgets.
10. Strings live in `messages.ts` + `he.json` with `.sources.json` hashes.
11. Staging drafts are shared and versioned: a save or publish from an older version is refused (409, naming who saved last), never merged or overwritten silently. Staged files are shown only through signed Storage URLs, never from Drive, and nothing staged is public or in `/review` until it is published. Tags in a draft may be any text (PR #51): saved as typed; at publish an expert's new tags become vocabulary terms (as on `/review`), anyone else's stay their own words and are proposed to experts. The category value `ai_decides` means "none — the AI reading suggests one"; it is never published.
12. The public pages (`/`, `/portal`, `/portal/[id]`; `src/components/redesign/routes.ts`) use the museum design for every visitor, whatever their role or cookie; there is no per-user design switch. Its colours live only under `[data-ui-theme="redesign"]` (`redesign.css`, contrast asserted in tests) and its components in `src/components/redesign/`; the work areas keep the working look in the same header, which always carries an explicit Home link. Gold `#C59B27` is for lines only, never text; white text sits only on `#B8500E` or darker saffron and on indigo.
13. An item belongs to `coalesce(attributed_user_id, uploaded_by)`. Its owner reads it (RLS `items_owner_select`) and, only while it is `pending`, changes its words (never its tags) or asks for its deletion through `PATCH /api/my-items/[id]` — never files, status, category or attribution, and there is no owner write policy. A deletion request is cleared by trigger when the item is decided, so no note reaches a published row (every column of which anon can read). Comment and correction authors (`author_id`) are server-only. Decision record: `docs/decisions-personal-space.md`. Every upload path records `uploaded_by` for any signed-in uploader (standard `/upload` since 24.12.2026; no backfill of older ownerless rows).
14. A family share link is resolved on the server, from the exact token, on every page view and every file request: the link not revoked, its owner a registered account not blocked, each item still the owner's. Published items show only what the portal shows; a pending item appears only while the owner's pending-item permission lasts, and then as files only (an opaque label and file ids — never its title, words, tags, category, file names or record link). Anything else leaves no trace. Anon never reads `share_links`; share pages and files are `noindex` and `no-store`. Decision record: `docs/decisions-family-sharing.md`. Owners deactivate a link (renewable, unless blocked) or delete it permanently (row and items gone); a deactivated link is never resolved and shows no previews.
15. "You already uploaded this file" reports only the caller's **own live** records (owner as in 13; pending/accepted, not binned) and never another person's item ids; anonymous callers are never checked. A matched file is skipped (never signed or stored) unless the person chooses "Upload it anyway"; the item routes refuse (409 `own_duplicate`) a record whose every file is an own duplicate without that choice, and remove the uploaded copies. Decision record: `docs/decisions-own-duplicates.md`.
16. A poster (`item_files.thumbnail_path`, 0056) is drawn in the uploader's browser — never on the server — and trusted only after the server reads it back (a JPEG/WebP of at most 500 KB, under `thumbnails/`, for a video or PDF). It is served only through `/api/files/[id]?poster` or the share route's `?poster`, after exactly the checks its file gets, so a pending record's poster is never public. Whatever removes a file's bytes (destroy, a refused or skipped duplicate, a cancelled batch) removes its poster too.
17. The AI relevance score (0057) comes from the same reading as everything else (no extra model call), lives on `ai_analyses` — never `items`, whose published rows anon can read — and is advisory: nothing reads it to approve, reject or change a record. Only experts and administrators see it (RLS; `/review`, `/review/[id]`). The live reading's score reaches `/api/items` only through a server-sealed, path-bound token, never in the clear. Decision record: `docs/decisions-relevance.md`.
18. Staging drafts split by role (0058, `docs/decisions-own-drafts.md`): staff (`is_volunteer()`) read and edit every draft; anyone else only a draft with `created_by = auth.uid()` while `can_archive_upload()` is true, and never sets an attribution or starts one from Drive. The same rule is enforced in RLS, in every `/api/staging/*` route (`stagingActor` + `mayUseDraft`; another's draft answers 404) and in the pages (`/archive-upload/drafts` staff only; the workbench checks the creator).
19. The text in an item (0059, `docs/decisions-item-text.md`): `items.item_text` is public with the record and is set **only** by a reviewer's decision (`review_item_with_text`): "Use the text read", an edit or typing on `/review/[id]`, or the Approve dialog's "with AI suggestions" when the record has none; never by a reading on its own. The reading's text and its translations (`ai_analyses.ocr_text`/`transcript`/`translations`, `item_translations` field `transcript`) stay experts-only; `/portal`, `/my-space` and `/share` never read `ai_analyses`. Reviewer translations are made at most once per item and language, on opening `/review/[id]`, metered; the `/review` list never calls the model.
