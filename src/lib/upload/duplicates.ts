import 'server-only';
import { createAdminSupabase } from '@/lib/supabase/admin';

/**
 * Which of these SHA-256 checksums the archive already holds (15.12.2026).
 *
 * Two places, as the archive upload asks: a file on any record that is not
 * binned or rejected (published, waiting for review, or in the shadow
 * gallery), and a file whose reading is still `queued`. The second is inside
 * the first today — a queued reading belongs to a pending record — and is
 * asked anyway, so a change to either rule cannot open a gap.
 *
 * Only the checksums come back, never which record holds them: someone with
 * an archive-upload window learns that their own file is already here, and
 * nothing about anyone else's material.
 */
const SHA256 = /^[a-f0-9]{64}$/;
const LIVE_STATUSES = ['accepted', 'pending', 'shadow_gallery'];

export async function findArchivedChecksums(checksums: string[]): Promise<Set<string>> {
  const wanted = [...new Set(checksums.filter((c) => SHA256.test(c)))];
  const found = new Set<string>();
  const admin = createAdminSupabase();
  for (let at = 0; at < wanted.length; at += 100) {
    const chunk = wanted.slice(at, at + 100);
    const [onRecords, queued] = await Promise.all([
      admin.from('item_files').select('checksum, items!inner(status, deleted_at)')
        .in('checksum', chunk).is('items.deleted_at', null).in('items.status', LIVE_STATUSES),
      admin.from('ai_analyses').select('item_files!inner(checksum)')
        .eq('status', 'queued').in('item_files.checksum', chunk),
    ]);
    if (onRecords.error) throw onRecords.error;
    if (queued.error) throw queued.error;
    for (const row of onRecords.data ?? []) found.add(String((row as { checksum: string }).checksum));
    for (const row of queued.data ?? []) found.add(String((row as unknown as { item_files: { checksum: string } }).item_files.checksum));
  }
  return found;
}

/** Thrown by createItem when every file of an item is already in the archive. */
export class AllFilesDuplicate extends Error {
  readonly code = 'duplicate';
  constructor(readonly fileNames: string[]) {
    super('Every file of this item is already in the archive.');
    this.name = 'AllFilesDuplicate';
  }
}
