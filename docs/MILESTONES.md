# Milestones — structural compaction archive (Layer 4)

**Compaction rule.** When `docs/CHANGELOG_COMPACT.md` reaches 30 entries, its
**oldest 10** are folded into **one** paragraph here. The paragraph describes
the structural upgrade they made together (what the system could do afterwards,
and which invariants were set), not a list of PRs. Blocks are append-only and
newest first. The rule is in `CLAUDE.md` → "Session Memory & Handoff Protocol".

---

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
