/**
 * The AI relevance score (0057): how plausibly an item belongs to Indian
 * Jewish heritage, asked in the SAME Gemini reading as everything else — no
 * extra call. Pure: the rubric the prompt carries, the schema fragment, the
 * defensive normaliser, and the band rules the UI and the database share.
 *
 * Advisory only. Nothing reads it to approve, reject or change a record; it
 * is stored on `ai_analyses` (reviewers only, RLS), never on `items`.
 */

export const RELEVANCE_DECISIONS = ['ACCEPT', 'REVIEW', 'REJECT'] as const;
export type RelevanceDecision = (typeof RELEVANCE_DECISIONS)[number];
export const RELEVANCE_COMMUNITIES = ['Bene Israel', 'Cochin', 'Baghdadi', 'Bene Menashe', 'General', 'None'] as const;
export type RelevanceCommunity = (typeof RELEVANCE_COMMUNITIES)[number];
/** Stored reasons are cut here (the database allows 160, so a cut reason always fits). */
export const REASON_MAX = 120;

export interface Relevance {
  score: number;
  decision: RelevanceDecision;
  community: RelevanceCommunity;
  reason: string | null;
  reasonHe: string | null;
}

/** The band a score falls in — the only source of the decision (the model's own word is not trusted). */
export function bandOf(score: number): RelevanceDecision {
  return score >= 70 ? 'ACCEPT' : score >= 40 ? 'REVIEW' : 'REJECT';
}

/** The rubric, as the prompt states it. Kept short: it rides in every reading. */
export const RELEVANCE_RUBRIC = [
  '## Relevance to Indian Jewish heritage (the `relevance` object)',
  'Also judge how plausibly this item belongs to Indian Jewish heritage — about 2,000 years across four communities:',
  '1. Bene Israel (Konkan, Maharashtra, Mumbai; e.g. Magen Hassidim synagogue).',
  '2. Cochin / Malabar Jews (Kerala, Cochin).',
  '3. Baghdadi Jews in India (Middle Eastern origin, settled in Mumbai and Kolkata; e.g. Knesset Eliyahu).',
  '4. Bene Menashe (Manipur and Mizoram, northeast India).',
  'Score 0–100:',
  '- 70–100 (ACCEPT): directly about one of the four communities — their synagogues, traditions, documents, family stories, or research and events about them.',
  '- 40–69 (REVIEW): an indirect or contextual link — Jewish–Indian coexistence, general Indian-Jewish exhibitions, Iraq–India trade or history tied to Baghdadi Jews.',
  '- 0–39 (REJECT): general Indian history or art with no Jewish link, Iraqi or Middle Eastern Jewry with no India link, or Jewish content unrelated to these communities.',
  '`community` is the one the item points to: Bene Israel, Cochin, Baghdadi, Bene Menashe, General (Indian Jewish, not narrower), or None.',
  '`reason` is at most ten words in English and `reason_he` at most ten words in natural Hebrew, whatever language the rest of your answer is in. This judgement is advice for a reviewer; it decides nothing.',
].join('\n');

/** A loose JSON-schema fragment for the response; optional, so a reading without it is still a reading. */
export function relevanceSchemaFragment(Type: { OBJECT: unknown; INTEGER: unknown; STRING: unknown }) {
  return {
    type: Type.OBJECT,
    nullable: true,
    description: 'How plausibly this belongs to Indian Jewish heritage, by the rubric. Advice for a reviewer only.',
    properties: {
      score: { type: Type.INTEGER, description: '0 to 100, by the rubric.' },
      decision: { type: Type.STRING, enum: [...RELEVANCE_DECISIONS] },
      community: { type: Type.STRING, enum: [...RELEVANCE_COMMUNITIES] },
      reason: { type: Type.STRING, description: 'At most ten words, in English.' },
      reason_he: { type: Type.STRING, description: 'At most ten words, in Hebrew.' },
    },
    required: ['score', 'decision', 'community'],
  } as const;
}

function shortText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  if (!text) return null;
  return text.length > REASON_MAX ? `${text.slice(0, REASON_MAX - 1).trimEnd()}…` : text;
}

/**
 * Whatever the model sent, made safe — or null (logged) when there is nothing
 * usable. The score is clamped to an integer 0–100; the decision is ALWAYS the
 * score's band (a model that wrote "ACCEPT" beside 30 is corrected, so a badge
 * never contradicts its number); an unknown community becomes 'None'; reasons
 * are trimmed and cut. A missing or malformed object never fails the reading.
 */
export function normalizeRelevance(raw: unknown, warn: (message: string) => void = (m) => console.warn(m)): Relevance | null {
  if (raw === undefined || raw === null) {
    warn('[relevance] the reading carried no relevance object; left empty');
    return null;
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    warn('[relevance] malformed relevance (not an object); left empty');
    return null;
  }
  const source = raw as Record<string, unknown>;
  const number = typeof source.score === 'number' ? source.score
    : typeof source.score === 'string' && source.score.trim() !== '' ? Number(source.score) : NaN;
  if (!Number.isFinite(number)) {
    warn('[relevance] relevance without a numeric score; left empty');
    return null;
  }
  const score = Math.min(100, Math.max(0, Math.round(number)));
  const decision = bandOf(score);
  if (typeof source.decision === 'string' && source.decision.toUpperCase() !== decision) {
    warn(`[relevance] decision ${source.decision} disagreed with score ${score}; using ${decision}`);
  }
  const community = (RELEVANCE_COMMUNITIES as readonly string[]).includes(source.community as string)
    ? (source.community as RelevanceCommunity) : 'None';
  return { score, decision, community, reason: shortText(source.reason), reasonHe: shortText(source.reason_he) };
}

/** The `ai_analyses` columns for a relevance (0057). */
export function relevanceColumns(relevance: Relevance) {
  return {
    ai_relevance_score: relevance.score,
    ai_relevance_decision: relevance.decision,
    ai_relevance_community: relevance.community,
    ai_relevance_reason: relevance.reason,
    ai_relevance_reason_he: relevance.reasonHe,
  };
}

/** The `ai_analyses` columns a reviewer query reads (0057). */
export const RELEVANCE_COLUMNS = 'ai_relevance_score, ai_relevance_decision, ai_relevance_community, ai_relevance_reason, ai_relevance_reason_he';

/** A reading that gave no score clears any earlier one. */
export const EMPTY_RELEVANCE = {
  ai_relevance_score: null, ai_relevance_decision: null, ai_relevance_community: null, ai_relevance_reason: null, ai_relevance_reason_he: null,
} as const;

/** What a stored reading holds, read back; null when it has no score (older readings, or before 0057). */
export function relevanceOf(row: {
  ai_relevance_score?: number | null; ai_relevance_community?: string | null;
  ai_relevance_reason?: string | null; ai_relevance_reason_he?: string | null;
} | null | undefined): Relevance | null {
  if (!row || typeof row.ai_relevance_score !== 'number') return null;
  const score = row.ai_relevance_score;
  return {
    score, decision: bandOf(score),
    community: (RELEVANCE_COMMUNITIES as readonly string[]).includes(row.ai_relevance_community ?? '') ? row.ai_relevance_community as RelevanceCommunity : 'None',
    reason: row.ai_relevance_reason ?? null, reasonHe: row.ai_relevance_reason_he ?? null,
  };
}

/** The /review filter's bands. */
export type RelevanceFilter = '' | 'accept' | 'review' | 'reject' | 'none';
export function matchesRelevance(relevance: Relevance | null, filter: RelevanceFilter): boolean {
  if (!filter) return true;
  if (filter === 'none') return relevance === null;
  return relevance !== null && relevance.decision === filter.toUpperCase();
}

/** True for a key that must never leave a reviewer-only route. */
export const isRelevanceKey = (key: string) => key.startsWith('ai_relevance') || key === 'relevance' || key === 'relevanceSeal';
