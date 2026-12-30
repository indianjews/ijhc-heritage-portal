# Milestones — structural compaction archive (Layer 4)

**Compaction rule.** When `docs/CHANGELOG_COMPACT.md` reaches 30 entries, its
**oldest 10** are folded into **one** paragraph here. The paragraph describes
the structural upgrade they made together (what the system could do afterwards,
and which invariants were set), not a list of PRs. Blocks are append-only and
newest first. The rule is in `CLAUDE.md` → "Session Memory & Handoff Protocol".

---

## M4 — The archive reads reliably, imports from Drive, and stages collections (PRs #21–#30; migrations 0050–0051; Dec 2026)

With M4 the archive's reading became something an expert can trust and plan around, and large collections stopped having to arrive finished. Bulk approval learned to fill only empty fields from a record's own usable reading — succeeded, real model, not off-topic — re-read on the server, tags only from the vocabulary, recorded as `ai_filled`, behind an explicit confirmation; the model chain falls through on RECITATION, failed readings are explained in plain words (`reading-status.ts`: `unavailable` vs `retryable_failure`) and Retry AI is offered only where the database would really requeue; the 10-minute queue call moved to Supabase `pg_cron` with its secret in Vault; and finished batches fold away on the status page without hiding unfinished work. A shared Google Drive folder became a source in its own right (`0050`): checked first with a CSV of what will be skipped and why, walked again on the server, streamed into Storage by a background worker with bounded retries, all on one `/archive-upload` screen whose single batch form never mixes sources. On top of it came Advanced Upload (`0051`): versioned shared staging drafts with a virtual folder tree whose notes, categories, tags and exclusions inherit down, edited in a three-pane workbench over a pure engine, saved only against the current version (a 409 names who saved last) and published in claimed, resumable steps once every included file has been copied — never read from Drive after the snapshot. The museum design was first previewed to administrators behind a server-resolved cookie with scoped, contrast-tested tokens. The invariants set then still hold: AI values are never taken from the browser and never overwrite a person's text; a draft is never overwritten silently; Drive is reached only through the server-only key on `googleapis.com/drive/v3`; and a look is never decided by a client-side flag.

## M3 — The archive learns to work in batches, on a budget, with memory (PRs #11–#20; migrations 0044–0049; Dec 2026)

With M3 the archive stopped reading every upload the moment it arrived and became a queue that runs itself within limits. Each archive submission became an `archive_batches` row with pause and Israel-hour windows, read round-robin, its folder path kept out of `items` in `item_archive_paths` (every column of a published row is readable by `anon`) and passed to the reading with any `.txt` as context, all watched from `/review/upload-status`; the queue moved to a 10-minute GitHub Actions call of `/api/cron/process-pending-ai` (the secret through stdin, the daily Vercel cron as fallback), each run stopping new claims at 220 s and bounding every model call by one 280 s deadline kept in the pure policy module, with an `ai_queue_runs` heartbeat (0048) so a silent queue is visible before anyone blames the AI. Spending got a hard edge: every Gemini call goes through `meteredClient` into `ai_daily_spend` (0045) under a daily USD cap with one admin alert, the role budget gates live `/api/analyze` for anonymous and pending users, archive uploads skip files already in the archive, and only an administrator may cancel a batch, which detaches published items rather than deleting them. A known file arriving with new words became a `duplicate_enrichments` row (0046) that waits for an expert on `/review/duplicates` with AI compare/merge and web enrichment, never written to `items` without approval and never computed for anonymous or pending uploaders. Experts gained the vocabulary (0047: place, merge in one transaction through `merge_keyword()`, split; delete stays admin-only; nothing the UI offers may be silently refused by RLS), role-aware signing limits (300 per 10 minutes for experts and windowed accounts, 12 a minute per IP for others, with `Retry-After` waited out by the screens), and diagnosable failures: an empty answer throws `EmptyModelResponse` with its finish and safety reasons, transient errors are requeued up to three times, permanent refusals are not, and Retry AI requeues through `requeue_failed_readings()` (0049) rather than bypassing the queue's budgets. The review list learned confidence, a two-line summary and one source line, with each AI suggestion in its own framed box, and the project gained this four-tier memory (`ARCHITECTURE`, `HANDOFF`, `CHANGELOG_COMPACT`, `MILESTONES`) with its end-of-PR protocol and the rule that secrets are recorded by name only.

## M2 — The archive opens to contributors in bulk (PRs #1–#10; migrations 0040–0043; Nov 2026)

Once the archive moved to the Center's own domain (`archive.indianjews.org`, `CRON_HOME=1` only in production, paths and the User-Agent built from the environment, never hardcoded), it was made safe to keep and safe to fill in bulk: a nightly Drive backup of the tables and of new media through an Apps Script bridge (`item_files.backed_up_at`, 0040, refusing to fall back silently when half configured); expert bulk upload at `/review/bulk-upload`, whose readings wait as `queued` (0041) for the background cron, with the expert's notes, instead of `pending` (which the retry logic would treat as abandoned); the Archive menu built from one link list for desktop and phone, lighting exactly one link; and `/archive-upload`, which pairs `name__N.ext` files into one item with `name.txt` as its description, accepts files and whole folders through a dropzone that feeds the same handler as the picker buttons, and opens to a `pending` account only inside an administrator's dated window (`can_archive_upload()`, 0043) without changing that account's role or its items' `pending` status. The public record gained private problem reports (`record_reports`, 0042, never mailed to the uploader and never public, kept apart from comments and corrections), `/review/corrections`, queue search and quoted-phrase search, and credit wording that names the Center as "the archive" while rights stay with the holder (no "© Indian Jewish Heritage Center"); a duplicate is hinted only to the person who uploaded both. Underneath it all, WCAG 2.0 AA / SI 5568 became a standing rule in `AGENTS.md`, checked by `tests/unit/accessibility.test.tsx` (no `outline-none`, one `<main>`, no `role="menu"`/`"tab"` without arrow keys, contrast measured from the tokens, no overlay widget), and cards that are links never nest another link.

## M1 — Foundation to go-live and the Center's request rounds (before PR #1; migrations 0001–0039; Sept–Nov 2026)

The portal was rebuilt from the Bolt demo (`../project/`, reference only) into
a Next.js + Supabase archive with three layers of permission (RLS, route,
render) and one rule above all: **AI output lands in `ai_analyses`, never in
`items`**.

**Go-live (2 Sept 2026, 0001–0028)** set up:
- the core model (`items`, `item_files` with server SHA-256, `ai_analyses`
  per file, `item_fields` with source, the vocabulary with families and
  variants, contributors, translations into he/hi/mr/ml, the recycle bin);
- new accounts starting as `pending`;
- the atomic `review_item()` decision, and the rule that "published" means
  public only once catalogued;
- pinned search paths;
- the three-step `/upload` with consent and Gmail notifications.

**September and October request rounds (0029–0037)** added:
- phone scanning (OpenCV in a worker under a strict CSP);
- per-account mail preferences;
- the `problems` log with E-codes;
- readings that can still be running, and "send without waiting";
- user ratings and corrections of the reading;
- duplicate flags and the nightly retry (`claim_reading_retry`, 3 tries);
- the 0036 rule that an expert edits a published record they uploaded or
  approved;
- public comments and corrections that wait for an expert;
- the "content expert" name for `volunteer`, and admin as the only super
  role;
- an oldest-first review queue, bulk approval, and review drafts.

**October 21 (0038–0039)** opened tag lengths with one shared tag picker,
added the archive-recording category and collector credit, and confined every
cron to the Center's production project (`CRON_HOME=1`).

The handoff then moved to the Center's own domain, which is where the numbered
PR history begins.
