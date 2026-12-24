# AI relevance score — where it lives (24.12.2026)

Decided with the project owner while building the score (PR #49). It concerns
who can read what, so it is recorded here (`AGENTS.md`, rule 5).

**On `ai_analyses`, not `items`.** The brief asked for `ai_relevance_*` columns
on `items`. Two reasons against, accepted by the owner:

1. `AGENTS.md` rule 1: AI output never lands in `items`; it goes to
   `ai_analyses`, and a human moves anything across.
2. Every column of a published `items` row is readable by `anon` straight from
   Supabase with the public key, whatever the pages select. `ai_analyses` is
   readable only by content experts and administrators (0002,
   `ai_analyses_volunteer_select`), the same home as the 0013 `off_topic` judgement.

**Who sees it:** content experts and administrators, on `/review` and
`/review/[id]`. Never contributors (the live reading's score crosses their
browser only sealed and unreadable), never `/portal`, `/my-space` or
`/share/[token]`.

**What it may do:** nothing on its own. It never approves, rejects or changes
`items.status`; it is a triage hint beside the reviewer's own judgement.
