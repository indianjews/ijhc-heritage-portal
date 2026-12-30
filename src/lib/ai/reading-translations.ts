/**
 * The reading's own translations (0059, PR #56): Hebrew and English of the
 * summary and of the text read from the file (OCR), made in the SAME model
 * call as the reading — no extra call. Stored on `ai_analyses.translations`,
 * so only experts and administrators ever see them (0002); never in `items`
 * (AGENTS.md rule 1). Pure and isomorphic: the server normalises what the
 * model said, the review screens pick the line for the reviewer's language.
 *
 * Each translation remembers a fingerprint of the text it was made from, so
 * once a reviewer corrects the OCR text the old translation is no longer shown
 * as if it still matched.
 */

export const READING_LANGS = ['he', 'en'] as const;
export type ReadingLang = (typeof READING_LANGS)[number];
export type ReadingField = 'summary' | 'ocrText';

export interface ReadingTranslations {
  he?: Partial<Record<ReadingField, string>>;
  en?: Partial<Record<ReadingField, string>>;
  /** Fingerprint of the text each field was translated from. */
  sourceHash: Partial<Record<ReadingField, string>>;
}

const LIMIT: Record<ReadingField, number> = { summary: 2000, ocrText: 60000 };

/** Above this, the OCR text is not translated in the reading (the summary still is): it would double a long answer. */
export const OCR_TRANSLATE_MAX = 6000;

/** The rule the reading follows; it rides in the system instruction with the rest. */
export const READING_TRANSLATION_RULE = [
  '## Translations for the reviewers (the `translations` object)',
  'Also give `translations.he` and `translations.en`: your `summary`, and the text you read (`ocrText`), in natural Hebrew and in English.',
  `Leave out a language the text is already written in. Translate \`ocrText\` only when it is under about ${OCR_TRANSLATE_MAX.toLocaleString('en')} characters.`,
  'Translate faithfully: keep names, places and dates as written, mark what you cannot read as […], add nothing. These help a reviewer read the item; they are not published.',
].join('\n');

/** A loose JSON-schema fragment; optional, so a reading without it is still a reading. */
export function readingTranslationsSchemaFragment(Type: { OBJECT: unknown; STRING: unknown }) {
  const one = { type: Type.OBJECT, nullable: true, properties: { summary: { type: Type.STRING }, ocrText: { type: Type.STRING } } };
  return { type: Type.OBJECT, nullable: true, properties: { he: one, en: one } };
}

/** A small, stable fingerprint (FNV-1a, 32 bit) of whitespace-normalised text; isomorphic. */
export function textFingerprint(text: string): string {
  let hash = 0x811c9dc5;
  const normalised = text.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < normalised.length; i++) {
    hash ^= normalised.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * What the model said, kept only where it is usable: strings, trimmed, within
 * limits, for a field the reading actually has. Null when nothing is left.
 */
export function normalizeReadingTranslations(raw: unknown, source: Partial<Record<ReadingField, string | null | undefined>>): ReadingTranslations | null {
  if (!raw || typeof raw !== 'object') return null;
  const out: ReadingTranslations = { sourceHash: {} };
  for (const lang of READING_LANGS) {
    const block = (raw as Record<string, unknown>)[lang];
    if (!block || typeof block !== 'object') continue;
    for (const field of ['summary', 'ocrText'] as ReadingField[]) {
      const original = source[field]?.trim();
      const value = (block as Record<string, unknown>)[field];
      if (!original || typeof value !== 'string' || !value.trim()) continue;
      (out[lang] ??= {})[field] = value.trim().slice(0, LIMIT[field]);
      out.sourceHash[field] = textFingerprint(original);
    }
  }
  return out.he || out.en ? out : null;
}

/**
 * The line to show a reviewer reading in `lang`: the reading's translation of
 * `field`, but only while it still matches `currentText` (a corrected OCR text
 * has no stale translation shown against it). Null otherwise.
 */
export function readingTranslation(translations: unknown, lang: string, field: ReadingField, currentText: string | null | undefined): string | null {
  if (!translations || typeof translations !== 'object' || !currentText?.trim()) return null;
  const t = translations as ReadingTranslations;
  const block = (t as unknown as Record<string, Partial<Record<ReadingField, string>> | undefined>)[lang];
  const value = block?.[field];
  if (!value) return null;
  return t.sourceHash?.[field] === textFingerprint(currentText) ? value : null;
}
