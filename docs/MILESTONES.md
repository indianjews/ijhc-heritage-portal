# Milestones — structural compaction archive (Layer 4)

**Compaction rule.** When `docs/CHANGELOG_COMPACT.md` reaches 30 entries, its
**oldest 10** are folded into **one** paragraph here. The paragraph describes
the structural upgrade they made together (what the system could do afterwards,
and which invariants were set), not a list of PRs. Blocks are append-only and
newest first. The rule is in `CLAUDE.md` → "Session Memory & Handoff Protocol".

---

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
