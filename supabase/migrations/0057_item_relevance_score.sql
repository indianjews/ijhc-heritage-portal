-- 0057 — An AI relevance score for reviewers (advisory only).
--
-- The existing reading (one Gemini call per file, no extra call) now also
-- answers how plausibly the item belongs to Indian Jewish heritage: a score
-- 0–100, the band it falls in, the community it points to, and a short reason
-- in English and Hebrew. It helps a reviewer triage the queue. It never
-- approves, rejects or changes anything: no code reads it to decide.
--
-- On `ai_analyses`, not `items` (decided 24.12.2026, AGENTS.md rule 1): AI
-- output never lands in `items`, and every column of a published `items` row
-- is readable by anon. `ai_analyses` is readable only by content experts and
-- administrators (0002 `ai_analyses_volunteer_select`); nothing here widens it.
--
-- The checks keep the columns honest: a score 0–100; a decision only beside a
-- score and always the score's own band (>= 70 ACCEPT, 40–69 REVIEW, < 40
-- REJECT), so a badge can never contradict its number; one of six communities;
-- reasons short. Additive. Undo SQL is in docs/RUNBOOK.md.

begin;

alter table public.ai_analyses
  add column if not exists ai_relevance_score smallint,
  add column if not exists ai_relevance_decision text,
  add column if not exists ai_relevance_community text,
  add column if not exists ai_relevance_reason text,
  add column if not exists ai_relevance_reason_he text;

alter table public.ai_analyses
  drop constraint if exists ai_analyses_relevance_check;

alter table public.ai_analyses
  add constraint ai_analyses_relevance_check check (
    (ai_relevance_score is null or ai_relevance_score between 0 and 100)
    and (ai_relevance_decision is null or ai_relevance_decision in ('ACCEPT', 'REVIEW', 'REJECT'))
    and (ai_relevance_community is null or ai_relevance_community in ('Bene Israel', 'Cochin', 'Baghdadi', 'Bene Menashe', 'General', 'None'))
    and (ai_relevance_reason is null or char_length(ai_relevance_reason) <= 160)
    and (ai_relevance_reason_he is null or char_length(ai_relevance_reason_he) <= 160)
    -- A decision exists exactly when a score does, and it is the score's band.
    and ((ai_relevance_score is null) = (ai_relevance_decision is null))
    and (ai_relevance_score is null or ai_relevance_decision =
      case when ai_relevance_score >= 70 then 'ACCEPT' when ai_relevance_score >= 40 then 'REVIEW' else 'REJECT' end)
  );

comment on column public.ai_analyses.ai_relevance_score is
  'Advisory: how plausibly the item belongs to Indian Jewish heritage, 0–100, from the same reading. Reviewers only (RLS). Never decides anything.';

commit;
