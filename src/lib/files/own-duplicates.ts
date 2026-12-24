/**
 * "You already uploaded this file" (24.12.2026), as pure rules shared by the
 * server and the upload screens.
 *
 * Your own: the item belongs to you by the archive's one ownership rule,
 * `coalesce(attributed_user_id, uploaded_by)` (0052) — what you uploaded, and
 * what an expert uploaded for you; not what you uploaded for someone else.
 * Live: pending or approved, and not in the bin. Rejected, shadow-gallery and
 * binned records are not duplicates to warn about. Nothing about anyone
 * else's items is ever returned: the query asks only for the caller's own,
 * and these functions check again.
 *
 * Where the notice links depends on what the reader may open: a published
 * record → its public page; otherwise an expert or administrator → the review
 * screen, and anyone else → My Space (they cannot open /review or an
 * unpublished /portal page).
 */

export const SHA256 = /^[a-f0-9]{64}$/;
export const LIVE_OWN_STATUSES = ['pending', 'accepted'] as const;
export const MAX_CHECKSUMS = 200;

export interface OwnDuplicateRow {
  checksum: string;
  item_id: string;
  items: {
    id?: string;
    status: string;
    access: string;
    category: string | null;
    deleted_at: string | null;
    uploaded_by: string | null;
    attributed_user_id: string | null;
  } | null;
}

export interface OwnDuplicate {
  checksum: string;
  itemId: string;
  state: 'approved' | 'pending';
  href: string;
}

type Item = NonNullable<OwnDuplicateRow['items']>;

export function isOwnLive(item: Item | null, ownerId: string): item is Item {
  if (!item || item.deleted_at) return false;
  if ((item.attributed_user_id ?? item.uploaded_by) !== ownerId) return false;
  return (LIVE_OWN_STATUSES as readonly string[]).includes(item.status);
}

export function isPublished(item: Item): boolean {
  return item.status === 'accepted' && item.access === 'public' && Boolean(item.category) && !item.deleted_at;
}

/** Where "see it" goes, by the record's state and the reader's role. */
export function ownDuplicateHref(itemId: string, item: Item, staff: boolean): string {
  if (isPublished(item)) return `/portal/${itemId}`;
  return staff ? `/review/${itemId}` : '/my-space';
}

/**
 * One answer per checksum: the caller's own live record holding those bytes,
 * a published one first. Rows that are not the caller's own and live are
 * dropped even if the query returned them.
 */
export function ownDuplicates(rows: OwnDuplicateRow[], ownerId: string, staff: boolean): OwnDuplicate[] {
  const best = new Map<string, OwnDuplicateRow>();
  for (const row of rows) {
    if (!SHA256.test(row.checksum) || !isOwnLive(row.items, ownerId)) continue;
    const current = best.get(row.checksum);
    if (!current || (!isPublished(current.items!) && isPublished(row.items!))) best.set(row.checksum, row);
  }
  return [...best.values()].map((row) => ({
    checksum: row.checksum,
    itemId: row.item_id,
    state: row.items!.status === 'accepted' ? 'approved' : 'pending',
    href: ownDuplicateHref(row.item_id, row.items!, staff),
  }));
}

/** The files to sign and upload: everything except own duplicates the person has not chosen to upload anyway. */
export function filesToUpload<T extends { id: string; checksum?: string | null }>(
  files: T[], matches: Map<string, OwnDuplicate>, uploadAnyway: Set<string>,
): T[] {
  return files.filter((file) => !(file.checksum && matches.has(file.checksum)) || uploadAnyway.has(file.id));
}

/** The 409 body both item routes answer with: the caller's own matches only. */
export function ownDuplicateRefusalBody(message: string, matches: OwnDuplicate[]) {
  return { ok: false as const, error: { code: 'own_duplicate', message, matches } };
}
