import { createHash } from 'node:crypto';

/**
 * Text as the archive compares it (duplicate enrichments, 0046). Pure.
 *
 * Two texts that differ only in how they were typed or saved — Windows line
 * endings, trailing spaces, extra blank lines, a byte-order mark, composed or
 * decomposed Hebrew points — are the same text and must cost no AI call and
 * no expert's time. Words, punctuation and case are kept: they can carry
 * meaning, and deciding whether they do is the model's or the expert's job.
 */
export function normalizeText(raw: string | null | undefined): string {
  return (raw ?? '')
    .normalize('NFC')
    .replace(/^﻿/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t ]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** SHA-256 (hex) of the normalized text. */
export function normalizedTextHash(raw: string | null | undefined): string {
  return createHash('sha256').update(normalizeText(raw), 'utf8').digest('hex');
}

export type DuplicateStage = 'no_text' | 'identical' | 'new_text';

/**
 * The three stages, for a file the archive already holds (21.12.2026):
 *
 *   no_text    nothing came with it              → skip; nothing stored
 *   identical  the same text the record already has, or one already sent
 *              for it (any enrichment of that record, whatever became of it)
 *                                               → skip; nothing stored
 *   new_text   anything else                    → keep the text for review
 */
export function duplicateStage(incoming: string | null | undefined, known: { texts: (string | null | undefined)[]; hashes: string[] }): DuplicateStage {
  const text = normalizeText(incoming);
  if (!text) return 'no_text';
  const hash = normalizedTextHash(text);
  if (known.hashes.includes(hash)) return 'identical';
  if (known.texts.some((existing) => normalizeText(existing) === text)) return 'identical';
  return 'new_text';
}
