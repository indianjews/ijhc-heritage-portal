import { CATEGORIES, COMMUNITIES, type AiAnalysis, type ItemField } from '@/lib/types';
import { fieldDef, isValidValue } from '@/lib/fields/registry';
import { resolveTerms, type VocabularyTerm } from '@/lib/vocabulary/thesaurus';

/**
 * Bulk approval may fill a record's EMPTY fields from its own reading, on the
 * server, from a fresh read: the browser only says whether to, never what.
 *
 * Nothing that already holds text is touched. "Empty" is null or whitespace;
 * for tags, no tag chosen at all. A reading only counts when it finished, is a
 * real model's (not the labelled simulator's), and did not judge the record
 * outside the archive.
 */

export interface AiFillFlags {
  /** Fill an empty category from the reading's suggested category. */
  adoptAiCategory: boolean;
  /** Fill every other empty field: description, community, language, period, origin, tags, catalogue fields. */
  adoptAiOtherFields: boolean;
}

export type AiFillSource = {
  analysis: (Pick<AiAnalysis, 'status' | 'provider' | 'off_topic' | 'summary' | 'suggested_category' | 'suggested_community' | 'language' | 'suggested_period' | 'suggested_origin' | 'keywords'>
    & Partial<Pick<AiAnalysis, 'ocr_text' | 'ocr_text_corrected'>>) | null;
  fields: Pick<ItemField, 'field_key' | 'value' | 'source'>[];
};

/** The limits of the review body (review-handler.ts), so a filled row never fails on length. */
const LIMITS = { description: 4000, language: 60, period: 120, originPlace: 200, keyword: 80, field: 2000, itemText: 60000 } as const;

export function isEmptyValue(value: unknown): boolean {
  return value == null || (typeof value === 'string' && value.trim() === '');
}

/** The reading may be adopted at all. */
export function usableReading(analysis: AiFillSource['analysis']): analysis is NonNullable<AiFillSource['analysis']> {
  return Boolean(analysis && analysis.status === 'succeeded' && analysis.provider !== 'mock' && !analysis.off_topic);
}

/** The category bulk approval would adopt for this record, or null. */
export function suggestedCategoryOf(analysis: AiFillSource['analysis']): string | null {
  if (!usableReading(analysis)) return null;
  const category = analysis.suggested_category;
  return category && (CATEGORIES as string[]).includes(category) ? category : null;
}

const clip = (value: string | null | undefined, max: number) => {
  const text = value?.trim();
  return text ? text.slice(0, max).trim() : null;
};

/**
 * The review body with its empty fields filled, and the names of what was
 * filled (for `item_events.changes.ai_filled`). The input is not mutated.
 */
export function fillFromAi(
  review: Record<string, unknown>,
  source: AiFillSource,
  vocabulary: Pick<VocabularyTerm, 'term' | 'variants'>[],
  flags: AiFillFlags,
): { review: Record<string, unknown>; filled: string[] } {
  const next: Record<string, unknown> = { ...review };
  const filled: string[] = [];
  // An empty category is no category: '' would fail the enum with a vague 400
  // instead of the clear category_required.
  if (isEmptyValue(next.category)) next.category = null;

  const analysis = source.analysis;
  if (!usableReading(analysis)) return { review: next, filled };

  if (flags.adoptAiCategory && next.category === null) {
    const category = suggestedCategoryOf(analysis);
    if (category) { next.category = category; filled.push('category'); }
  }
  if (!flags.adoptAiOtherFields) return { review: next, filled };

  const text: [key: 'description' | 'language' | 'period' | 'originPlace', value: string | null][] = [
    ['description', clip(analysis.summary, LIMITS.description)],
    ['language', clip(analysis.language, LIMITS.language)],
    ['period', clip(analysis.suggested_period, LIMITS.period)],
    ['originPlace', clip(analysis.suggested_origin, LIMITS.originPlace)],
  ];
  for (const [key, value] of text) {
    if (value && isEmptyValue(next[key])) { next[key] = value; filled.push(key); }
  }

  // The text read from the file (0059), corrected first, as the item's text — only when the record has none.
  const read = clip(analysis.ocr_text_corrected ?? analysis.ocr_text, LIMITS.itemText);
  if (read && isEmptyValue(next.itemText)) {
    next.itemText = read;
    next.itemTextLang = clip(analysis.language, 40);
    filled.push('itemText');
  }

  const community = analysis.suggested_community;
  if (isEmptyValue(next.community) && community && (COMMUNITIES as string[]).includes(community)) {
    next.community = community;
    filled.push('community');
  }

  // Only terms the vocabulary already has, under any spelling. Unknown words
  // stay what they are: candidates for an expert to accept, never new terms.
  const chosen = next.keywords;
  if (!Array.isArray(chosen) || chosen.length === 0) {
    const known = resolveTerms(vocabulary as VocabularyTerm[], analysis.keywords ?? []).filter((term) => term.length <= LIMITS.keyword);
    if (known.length) { next.keywords = known; filled.push('keywords'); }
  }

  // The reading's catalogue fields (already over the 70% gate), for any key the
  // reviewer left without a value. Columns are filled above, not here.
  const submitted = Array.isArray(next.fields) ? (next.fields as { key?: unknown; value?: unknown }[]) : [];
  const held = new Set(submitted.filter((f) => typeof f.key === 'string' && !isEmptyValue(f.value)).map((f) => f.key as string));
  const adopted: { key: string; value: string }[] = [];
  for (const field of source.fields) {
    if (field.source !== 'ai' || held.has(field.field_key) || fieldDef(field.field_key)?.column || !fieldDef(field.field_key)) continue;
    const value = clip(field.value, LIMITS.field);
    if (!value || !isValidValue(field.field_key, value)) continue;
    held.add(field.field_key);
    adopted.push({ key: field.field_key, value });
    filled.push(`fields.${field.field_key}`);
  }
  if (adopted.length) {
    next.fields = [...submitted.filter((f) => !isEmptyValue(f.value)), ...adopted];
  }

  return { review: next, filled };
}

/**
 * What "Approve with AI suggestions" would add to this record — exactly what
 * the server's fill would write, computed the same way from the same reading
 * (empty fields only, known tags only). Shown to the reviewer before they
 * choose; null when the reading would add nothing.
 */
export interface AiPreview {
  category?: string;
  description?: string;
  community?: string;
  language?: string;
  period?: string;
  originPlace?: string;
  keywords?: string[];
  fields?: { key: string; value: string }[];
  /** The text read from the file, as "with AI suggestions" would publish it (0059). */
  itemText?: string;
}

export function aiPreviewFor(
  review: Record<string, unknown>,
  source: AiFillSource,
  vocabulary: Pick<VocabularyTerm, 'term' | 'variants'>[],
): AiPreview | null {
  const { review: next, filled } = fillFromAi(review, source, vocabulary, { adoptAiCategory: true, adoptAiOtherFields: true });
  if (!filled.length) return null;
  const preview: AiPreview = {};
  for (const key of filled) {
    if (key === 'keywords') preview.keywords = next.keywords as string[];
    else if (key.startsWith('fields.')) {
      const fieldKey = key.slice('fields.'.length);
      const field = (next.fields as { key: string; value: string }[]).find((f) => f.key === fieldKey);
      if (field) (preview.fields ??= []).push(field);
    } else (preview as Record<string, unknown>)[key] = next[key];
  }
  return preview;
}
