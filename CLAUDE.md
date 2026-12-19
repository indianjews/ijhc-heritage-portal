@AGENTS.md

## Session Memory & Handoff Protocol

Four tiers, read in this order at the start of a session:
`docs/HANDOFF.md` (active state) → `docs/ARCHITECTURE.md` (static core) →
`docs/CHANGELOG_COMPACT.md` (guardrails: what not to re-introduce) →
`docs/MILESTONES.md` (compacted history). The detailed map stays in
`docs/CODEBASE-GUIDE.md`.

**At the end of every PR:**

1. Update `docs/HANDOFF.md` with the new PR, the latest migration number, the
   pending manual steps and the open gaps.
2. **5-PR cap on `HANDOFF.md`:** when it lists more than 5 PRs, compress the
   oldest into the 2-line *Change + Guardrail* format
   (`- **PR #N (title):** What changed. **Guardrail / Do NOT:** …`) and move
   it to the top of `docs/CHANGELOG_COMPACT.md`.
3. **30-entry cap on `CHANGELOG_COMPACT.md`:** when it reaches 30 entries,
   fold the **oldest 10** into a single structural-upgrade paragraph in
   `docs/MILESTONES.md` (never a list), leaving the 20 most recent.
4. Update `docs/ARCHITECTURE.md` only when the PR makes a lasting
   architectural change: a new core table, a role rule, a cron or queue
   mechanism, or an invariant.
