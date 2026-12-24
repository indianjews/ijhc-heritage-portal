import type { ItemStatus } from '@/lib/types';

/**
 * Identical-file duplicates for /review/duplicates and the /review cards
 * (24.12.2026). Pure: no database, no React.
 *
 * Every upload path creates its record through `createItem`, which calls
 * `flag_item_duplicates` (0034): any other record holding a file with the same
 * SHA-256 is paired with it in `item_duplicates`, reason `same_content`,
 * whatever text either one has. Until now those pairs were shown only inside
 * one record's workbench; /review/duplicates listed only the 0046 text
 * enrichments, so the same picture sent twice with no words (e.g. "Upload it
 * anyway") reached no list at all.
 *
 * A pair is shown while it is open (not resolved), and both records are live:
 * `pending` or `accepted`, not in the bin. A rejected, shadow-gallery or
 * binned record never raises a duplicate alert, and the pair returns if the
 * record does (it is still stored).
 */

export const LIVE_STATUSES: readonly ItemStatus[] = ['pending', 'accepted'];

export interface PairRecord {
  id: string;
  title: string;
  status: ItemStatus;
  created_at: string;
  deleted_at: string | null;
  description: string | null;
  contributor_description: string | null;
  item_files: { checksum: string | null }[];
}

export interface StoredPair { id: string; item_id: string; other_item_id: string; reason: string }

export interface FilePair<R extends PairRecord = PairRecord> {
  pairId: string;
  /** The record that arrived first (then by id): the one a reviewer usually keeps. */
  original: R;
  /** The later copy. */
  duplicate: R;
  /** Does the copy bring words the original does not have? */
  text: 'new_text' | 'file_only';
  /** The copy's own words, when it has any. */
  duplicateText: string | null;
}

export const isLive = (record: Pick<PairRecord, 'status' | 'deleted_at'>) =>
  !record.deleted_at && LIVE_STATUSES.includes(record.status);

const words = (record: PairRecord) => (record.description ?? record.contributor_description ?? '').trim();
const normalise = (text: string) => text.toLocaleLowerCase().replace(/\s+/g, ' ').trim();

/** Same picture, and does the copy add text to compare? */
export function textKind(original: PairRecord, duplicate: PairRecord): FilePair['text'] {
  const added = words(duplicate);
  if (!added) return 'file_only';
  return normalise(added) === normalise(words(original)) ? 'file_only' : 'new_text';
}

const sharesAFile = (a: PairRecord, b: PairRecord) => {
  const sums = new Set(a.item_files.map((f) => f.checksum).filter(Boolean));
  return b.item_files.some((f) => f.checksum && sums.has(f.checksum));
};

/**
 * Open identical-file pairs whose two records are both live, oldest original
 * first. A pair whose records no longer share a checksum (a merge moved the
 * file) is dropped, as is any pair the reader cannot see both sides of.
 */
export function liveFilePairs<R extends PairRecord>(pairs: StoredPair[], records: R[]): FilePair<R>[] {
  const byId = new Map(records.map((record) => [record.id, record]));
  const out: FilePair<R>[] = [];
  for (const pair of pairs) {
    if (pair.reason !== 'same_content') continue;
    const a = byId.get(pair.item_id);
    const b = byId.get(pair.other_item_id);
    if (!a || !b || !isLive(a) || !isLive(b) || !sharesAFile(a, b)) continue;
    const [original, duplicate] = [a, b].sort((x, y) => x.created_at.localeCompare(y.created_at) || x.id.localeCompare(y.id));
    out.push({ pairId: pair.id, original, duplicate, text: textKind(original, duplicate), duplicateText: words(duplicate) || null });
  }
  return out.sort((x, y) => x.original.created_at.localeCompare(y.original.created_at) || x.pairId.localeCompare(y.pairId));
}

/** For the /review cards: each live record in a live pair → the pair to open. */
export function duplicateMarks(pairs: FilePair[]): Map<string, string> {
  const marks = new Map<string, string>();
  for (const pair of pairs) {
    if (!marks.has(pair.original.id)) marks.set(pair.original.id, pair.pairId);
    if (!marks.has(pair.duplicate.id)) marks.set(pair.duplicate.id, pair.pairId);
  }
  return marks;
}
