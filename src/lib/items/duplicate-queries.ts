import 'server-only';
import { createServerSupabase } from '@/lib/supabase/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import type { DuplicateHint } from '@/lib/files/duplicate-hint';
import { LIVE_OWN_STATUSES, MAX_CHECKSUMS, SHA256, ownDuplicates, type OwnDuplicate, type OwnDuplicateRow } from '@/lib/files/own-duplicates';

/**
 * The caller's own live records holding these bytes (24.12.2026; rules in
 * src/lib/files/own-duplicates.ts): owner = coalesce(attributed_user_id,
 * uploaded_by), pending or approved, not binned. Asked with the caller's own
 * id only and checked again in code, so nobody else's item can come back.
 * `staff` (expert or administrator) only changes where the notice links.
 */
export async function findOwnDuplicates(checksums: string[], owner: { id: string; role: string }): Promise<OwnDuplicate[]> {
  const wanted = [...new Set(checksums.filter((checksum) => SHA256.test(checksum)))].slice(0, MAX_CHECKSUMS);
  if (!wanted.length || !owner.id) return [];
  const admin = createAdminSupabase();
  const rows: OwnDuplicateRow[] = [];
  for (let at = 0; at < wanted.length; at += 100) {
    const { data, error } = await admin.from('item_files')
      .select('checksum, item_id, items!inner(id, status, access, category, deleted_at, uploaded_by, attributed_user_id)')
      .in('checksum', wanted.slice(at, at + 100))
      .is('items.deleted_at', null)
      .in('items.status', [...LIVE_OWN_STATUSES])
      .or(`attributed_user_id.eq.${owner.id},and(attributed_user_id.is.null,uploaded_by.eq.${owner.id})`, { referencedTable: 'items' })
      .limit(500);
    if (error) throw error;
    rows.push(...((data ?? []) as unknown as OwnDuplicateRow[]));
  }
  return ownDuplicates(rows, owner.id, owner.role === 'volunteer' || owner.role === 'admin');
}

/**
 * The same, for one file, in the shape the upload signature carries
 * ("you already uploaded this"). Without an owner there is no query at all.
 */
export async function findOwnDuplicate(checksum: string, owner: { id: string; role: string } | null | undefined): Promise<DuplicateHint> {
  if (!owner?.id || !SHA256.test(checksum)) return null;
  const [match] = await findOwnDuplicates([checksum], owner);
  return match ? { kind: 'earlier', itemId: match.itemId, published: match.href.startsWith('/portal/'), href: match.href } : null;
}

export async function readDuplicates(itemId: string) {
  const db = await createServerSupabase();
  const { data, error } = await db.from('item_duplicates')
    .select('id, item_id, other_item_id, reason').is('resolved_at', null)
    .or(`item_id.eq.${itemId},other_item_id.eq.${itemId}`);
  if (error) throw error;
  const pairs = data ?? [];
  if (!pairs.length) return [];
  const ids = pairs.map((p) => p.item_id === itemId ? p.other_item_id : p.item_id);
  const { data: items, error: itemError } = await db.from('items')
    .select('id,title,created_at,item_files(id,mime_type,is_primary)')
    .in('id', ids).is('deleted_at', null);
  if (itemError) throw itemError;
  return pairs.flatMap((pair) => {
    const item = items?.find((i) => i.id === (pair.item_id === itemId ? pair.other_item_id : pair.item_id));
    if (!item) return [];
    const cover = item.item_files.find((f) => f.is_primary && f.mime_type.startsWith('image/'));
    return [{ id: pair.id as string, reason: pair.reason as string, item: { id: item.id as string, title: item.title as string, thumbnail: cover ? `/api/files/${cover.id}?thumb` : null } }];
  });
}
