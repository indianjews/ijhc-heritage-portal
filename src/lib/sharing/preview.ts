/**
 * Family sharing in the browser (PR 4 of 4): which of a person's own items a
 * link may show, which tags can find them, and how many a tags link would
 * show right now. Built only on the engine's own rules (`isPublished`,
 * `matchesTags`, `normaliseTag`), so what My Space promises is exactly what
 * `resolveShare` serves — a test holds the two side by side.
 */
import { isPublished, matchesTags, normaliseTag } from './engine';

export interface ShareableRow {
  id: string;
  status: string;
  access: string;
  category: string | null;
  keywords: string[] | null;
  contributor_keywords: string[] | null;
}

export type ShareEligibility = 'published' | 'files-only' | null;

/** How a link would show this item: its public record, its files only, or not at all. */
export function shareEligibility(row: ShareableRow, canShareUnapproved: boolean): ShareEligibility {
  if (isPublished({ status: row.status, access: row.access, category: row.category, deleted_at: null })) return 'published';
  if (row.status === 'pending' && canShareUnapproved) return 'files-only';
  return null;
}

/** Why an item of one's own cannot be chosen: awaiting review, or approved but not public. */
export function notShareableReason(row: ShareableRow, canShareUnapproved: boolean): 'pending' | 'private' | 'declined' | null {
  if (shareEligibility(row, canShareUnapproved)) return null;
  if (row.status === 'pending') return 'pending';
  if (row.status === 'accepted') return 'private';
  return 'declined';
}

/**
 * The tags a tags link searches for this item, as the server does: the
 * archive's tags; for a pending item (once permitted) its own suggestions too.
 */
export function matchableTags(row: ShareableRow, eligibility: ShareEligibility): string[] {
  if (!eligibility) return [];
  return [...(row.keywords ?? []), ...(eligibility === 'files-only' ? row.contributor_keywords ?? [] : [])];
}

/** Every tag that can find at least one shareable item, one spelling per normalised tag, sorted. */
export function shareableTagList(rows: ShareableRow[], canShareUnapproved: boolean): string[] {
  const seen = new Map<string, string>();
  for (const row of rows) {
    for (const tag of matchableTags(row, shareEligibility(row, canShareUnapproved))) {
      const key = normaliseTag(tag);
      if (key && !seen.has(key)) seen.set(key, tag.trim());
    }
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/** What a tags link would show now: published items, and pending items as files only. */
export function previewTagMatch(rows: ShareableRow[], filters: string[], mode: 'and' | 'or', canShareUnapproved: boolean) {
  let published = 0;
  let filesOnly = 0;
  for (const row of rows) {
    const eligibility = shareEligibility(row, canShareUnapproved);
    if (!eligibility || !matchesTags(matchableTags(row, eligibility), filters, mode)) continue;
    if (eligibility === 'published') published += 1; else filesOnly += 1;
  }
  return { published, filesOnly, total: published + filesOnly };
}
