import 'server-only';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { readPages } from '@/lib/items/queries';
import { isMigrationMissing } from '@/lib/batches/errors';
import { MAX_PREVIEWS, UNAVAILABLE_SHARING, type MyShareLink, type MySharing, type SharePreview } from './client';
import {
  canCreateShareLinks, canShareUnapprovedItems, isTokenShaped, newShareToken, resolveShare,
  type ResolvedShare, type ShareLinkRow, type ShareSourceItem, type SharingProfile,
} from './engine';

/**
 * Family share links on the server (0053). Every read here runs with the
 * service role: anon has no access to share_links at all, so a token is only
 * ever matched exactly, here. Whatever leaves goes through `resolveShare`,
 * which re-checks ownership and redacts every unpublished item.
 */

const ITEM_COLUMNS = 'id, status, access, category, deleted_at, uploaded_by, attributed_user_id, title, period, origin_place, keywords, contributor_keywords, created_at, item_files(id, mime_type, position, preview_path, storage_path)';
type ItemRow = Omit<ShareSourceItem, 'files' | 'sort_order'> & { item_files: ShareSourceItem['files'] | null };

const toSource = (row: ItemRow, sortOrder?: number): ShareSourceItem => {
  const { item_files, ...item } = row;
  return { ...item, files: item_files ?? [], ...(sortOrder !== undefined ? { sort_order: sortOrder } : {}) };
};

export const ownedFilter = (ownerId: string) => `attributed_user_id.eq.${ownerId},and(attributed_user_id.is.null,uploaded_by.eq.${ownerId})`;

/**
 * The link behind a token, resolved for its visitor now, or null: unknown,
 * malformed, revoked, an owner who may no longer share, or a database without
 * 0053 (the viewer then shows "no longer available", never an error).
 */
export async function loadShare(token: string, now = new Date()): Promise<ResolvedShare | null> {
  if (!isTokenShaped(token)) return null;
  const db = createAdminSupabase();
  try {
    const { data: link, error } = await db.from('share_links')
      .select('id, owner_id, title, mode, tag_filters, tag_match_mode, revoked_at').eq('token', token).maybeSingle();
    if (error) throw error;
    if (!link || link.revoked_at) return null;
    const { data: owner, error: ownerError } = await db.from('profiles').select('*').eq('id', link.owner_id).maybeSingle();
    if (ownerError) throw ownerError;
    if (!owner) return null;

    let items: ShareSourceItem[];
    if (link.mode === 'tags') {
      const rows = await readPages((from, to) => db.from('items').select(ITEM_COLUMNS)
        .or(ownedFilter(link.owner_id)).is('deleted_at', null).in('status', ['accepted', 'pending'])
        .order('created_at', { ascending: false }).order('id').range(from, to));
      items = (rows as unknown as ItemRow[]).map((row) => toSource(row));
    } else {
      const { data: members, error: membersError } = await db.from('share_link_items').select('item_id, sort_order').eq('share_link_id', link.id);
      if (membersError) throw membersError;
      const order = new Map((members ?? []).map((row) => [row.item_id as string, row.sort_order as number]));
      const ids = [...order.keys()];
      const rows: ItemRow[] = [];
      for (let at = 0; at < ids.length; at += 100) {
        const { data, error: itemsError } = await db.from('items').select(ITEM_COLUMNS).in('id', ids.slice(at, at + 100));
        if (itemsError) throw itemsError;
        rows.push(...((data ?? []) as unknown as ItemRow[]));
      }
      items = rows.map((row) => toSource(row, order.get(row.id)));
    }
    return resolveShare(link as ShareLinkRow, owner as SharingProfile, items, now);
  } catch (error) {
    if (isMigrationMissing(error)) return null;
    throw error;
  }
}

/** The items a person picked for a new link, as the server sees them (ownership and status checked by the route). */
export async function readItemsForSharing(ids: string[]): Promise<ShareSourceItem[]> {
  const db = createAdminSupabase();
  const rows: ItemRow[] = [];
  for (let at = 0; at < ids.length; at += 100) {
    const { data, error } = await db.from('items').select(ITEM_COLUMNS).in('id', ids.slice(at, at + 100));
    if (error) throw error;
    rows.push(...((data ?? []) as unknown as ItemRow[]));
  }
  return rows.map((row) => toSource(row));
}

export type { MyShareLink } from './client';

/**
 * The signed-in person's sharing, as GET /api/my-shares answers it and as
 * My Space renders it first. `available: false` when 0053 is not applied.
 */
export async function loadMySharing(profile: SharingProfile, now = new Date()): Promise<MySharing> {
  try {
    const links = await withPreviews(await listMyShares(profile.id), profile, now);
    return {
      available: true,
      canShare: canCreateShareLinks(profile),
      sharingBlocked: profile.sharing_blocked === true,
      canShareUnapproved: canShareUnapprovedItems(profile, now),
      unapprovedSharingMode: (profile.unapproved_sharing_mode as MySharing['unapprovedSharingMode']) ?? 'disabled',
      unapprovedSharingExpiresAt: profile.unapproved_sharing_expires_at ?? null,
      links,
    };
  } catch (error) {
    if (isMigrationMissing(error)) return UNAVAILABLE_SHARING;
    throw error;
  }
}

function previewOf(files: { id: string; mimeType: string; hasRendition: boolean }[]): SharePreview {
  const file = files[0];
  if (!file) return { kind: 'other', thumb: null };
  const kind: SharePreview['kind'] = file.mimeType.startsWith('image/') ? 'image'
    : file.mimeType === 'application/pdf' ? 'pdf'
      : file.mimeType.startsWith('audio/') ? 'audio'
        : file.mimeType.startsWith('video/') ? 'video' : 'other';
  const picture = kind === 'image' || file.hasRendition;
  const thumb = picture ? (file.hasRendition ? `/api/files/${file.id}?rendition&thumb` : `/api/files/${file.id}?thumb`) : null;
  return { kind, thumb };
}

/**
 * The first MAX_PREVIEWS items each ACTIVE link shows right now, resolved
 * with `resolveShare` — the very rules /share/[token] serves with, so a card
 * never pictures an item its link leaves out. Revoked links get none, ever.
 * Thumbnails go through /api/files, which lets the owner see their own files.
 * A failure here costs only the pictures, never the list.
 */
export async function withPreviews(links: MyShareLink[], owner: SharingProfile, now = new Date()): Promise<MyShareLink[]> {
  const active = links.filter((link) => !link.revokedAt);
  const empty = links.map((link) => ({ ...link, previews: [] as SharePreview[] }));
  if (!active.length) return empty;
  try {
    const db = createAdminSupabase();
    const fixed = active.filter((link) => link.mode !== 'tags');
    const members: { share_link_id: string; item_id: string; sort_order: number }[] = [];
    for (let at = 0; at < fixed.length; at += 100) {
      const { data, error } = await db.from('share_link_items').select('share_link_id, item_id, sort_order')
        .in('share_link_id', fixed.slice(at, at + 100).map((link) => link.id));
      if (error) throw error;
      members.push(...((data ?? []) as typeof members));
    }
    const owned: ShareSourceItem[] = active.some((link) => link.mode === 'tags')
      ? ((await readPages((from, to) => db.from('items').select(ITEM_COLUMNS)
        .or(ownedFilter(owner.id)).is('deleted_at', null).in('status', ['accepted', 'pending'])
        .order('created_at', { ascending: false }).order('id').range(from, to))) as unknown as ItemRow[]).map((row) => toSource(row))
      : [];
    const known = new Map(owned.map((item) => [item.id, item]));
    const missing = [...new Set(members.map((row) => row.item_id))].filter((itemId) => !known.has(itemId));
    for (const item of missing.length ? await readItemsForSharing(missing) : []) known.set(item.id, item);

    const previews = new Map<string, SharePreview[]>();
    for (const link of active) {
      const candidates = link.mode === 'tags' ? owned
        : members.filter((row) => row.share_link_id === link.id).flatMap((row): ShareSourceItem[] => {
          const item = known.get(row.item_id);
          return item ? [{ ...item, sort_order: row.sort_order }] : [];
        });
      const resolved = resolveShare({
        id: link.id, owner_id: owner.id, title: link.title, mode: link.mode,
        tag_filters: link.tagFilters, tag_match_mode: link.tagMatchMode, revoked_at: link.revokedAt,
      }, owner, candidates, now);
      previews.set(link.id, (resolved?.entries ?? []).slice(0, MAX_PREVIEWS).map((entry) => previewOf(entry.files)));
    }
    return links.map((link) => ({ ...link, previews: link.revokedAt ? [] : previews.get(link.id) ?? [] }));
  } catch (error) {
    console.error('[sharing] previews', error);
    return empty;
  }
}

/** The person's own links, newest first, active and revoked. */
export async function listMyShares(ownerId: string): Promise<MyShareLink[]> {
  const db = createAdminSupabase();
  const { data, error } = await db.from('share_links')
    .select('id, token, title, mode, tag_filters, tag_match_mode, created_at, revoked_at, share_link_items(count)')
    .eq('owner_id', ownerId).order('created_at', { ascending: false }).limit(500);
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.id as string, title: (row.title as string | null) ?? null, mode: row.mode as ShareLinkRow['mode'],
    tagFilters: (row.tag_filters as string[]) ?? [], tagMatchMode: row.tag_match_mode as 'and' | 'or',
    itemCount: row.mode === 'tags' ? null : ((row.share_link_items as unknown as { count: number }[] | null)?.[0]?.count ?? 0),
    createdAt: row.created_at as string, revokedAt: (row.revoked_at as string | null) ?? null, path: `/share/${row.token as string}`, previews: [],
  }));
}

export async function createShareLink(input: {
  ownerId: string; title: string | null; mode: ShareLinkRow['mode']; itemIds?: string[]; tagFilters?: string[]; tagMatchMode?: 'and' | 'or';
}): Promise<MyShareLink> {
  const db = createAdminSupabase();
  const token = newShareToken();
  const { data: link, error } = await db.from('share_links').insert({
    token, owner_id: input.ownerId, title: input.title, mode: input.mode,
    tag_filters: input.mode === 'tags' ? input.tagFilters ?? [] : [],
    tag_match_mode: input.tagMatchMode ?? 'and',
  }).select('id, created_at').single();
  if (error) throw error;
  if (input.mode !== 'tags') {
    const rows = (input.itemIds ?? []).map((itemId, index) => ({ share_link_id: link.id, item_id: itemId, sort_order: index }));
    const { error: itemsError } = await db.from('share_link_items').insert(rows);
    if (itemsError) {
      await db.from('share_links').delete().eq('id', link.id);
      throw itemsError;
    }
  }
  return {
    id: link.id as string, title: input.title, mode: input.mode, tagFilters: input.mode === 'tags' ? input.tagFilters ?? [] : [],
    tagMatchMode: input.tagMatchMode ?? 'and', itemCount: input.mode === 'tags' ? null : input.itemIds?.length ?? 0,
    createdAt: link.created_at as string, revokedAt: null, path: `/share/${token}`, previews: [],
  };
}

/** 'revoked', or why not: not there, or someone else's. Revoking twice keeps the first time. */
export async function revokeShareLink(id: string, ownerId: string): Promise<'revoked' | 'not_found' | 'not_yours'> {
  const db = createAdminSupabase();
  const { data, error } = await db.from('share_links').select('id, owner_id, revoked_at').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) return 'not_found';
  if (data.owner_id !== ownerId) return 'not_yours';
  if (!data.revoked_at) {
    const { error: updateError } = await db.from('share_links').update({ revoked_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', id).is('revoked_at', null);
    if (updateError) throw updateError;
  }
  return 'revoked';
}

type OwnedResult<T extends string> = T | 'not_found' | 'not_yours';

async function ownedLink(id: string, ownerId: string) {
  const { data, error } = await createAdminSupabase().from('share_links').select('id, owner_id, revoked_at').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) return 'not_found' as const;
  if (data.owner_id !== ownerId) return 'not_yours' as const;
  return data;
}

/**
 * Renews one of the owner's own deactivated links: the same token, so the
 * same address works again at once. The caller checks the owner may share.
 * Renewing an active link changes nothing.
 */
export async function renewShareLink(id: string, ownerId: string): Promise<OwnedResult<'renewed'>> {
  const link = await ownedLink(id, ownerId);
  if (typeof link === 'string') return link;
  if (link.revoked_at) {
    const { error } = await createAdminSupabase().from('share_links').update({ revoked_at: null, updated_at: new Date().toISOString() })
      .eq('id', id).eq('owner_id', ownerId);
    if (error) throw error;
  }
  return 'renewed';
}

/**
 * Deletes one of the owner's own links for good, active or deactivated: the
 * row goes, its items with it (share_link_items cascades, 0053), and the
 * token can never resolve again. Not reversible.
 */
export async function deleteShareLink(id: string, ownerId: string): Promise<OwnedResult<'deleted'>> {
  const link = await ownedLink(id, ownerId);
  if (typeof link === 'string') return link;
  const { error } = await createAdminSupabase().from('share_links').delete().eq('id', id).eq('owner_id', ownerId);
  if (error) throw error;
  return 'deleted';
}

/** One of the owner's links as My Space lists it, with its live previews (none if deactivated). */
export async function readMyShare(id: string, owner: SharingProfile): Promise<MyShareLink | null> {
  const link = (await listMyShares(owner.id)).find((entry) => entry.id === id);
  return link ? (await withPreviews([link], owner))[0] : null;
}

/** An administrator's "revoke every link" for an account. Returns how many were active. */
export async function revokeAllShareLinks(ownerId: string): Promise<number> {
  const now = new Date().toISOString();
  const { data, error } = await createAdminSupabase().from('share_links')
    .update({ revoked_at: now, updated_at: now }).eq('owner_id', ownerId).is('revoked_at', null).select('id');
  if (error) throw error;
  return data?.length ?? 0;
}

/** Active links per account, for the administrators' screen. Empty before 0053. */
export async function countActiveShareLinks(ownerIds: string[]): Promise<Record<string, number>> {
  if (!ownerIds.length) return {};
  try {
    const counts: Record<string, number> = {};
    const db = createAdminSupabase();
    for (let at = 0; at < ownerIds.length; at += 100) {
      const { data, error } = await db.from('share_links').select('owner_id').in('owner_id', ownerIds.slice(at, at + 100)).is('revoked_at', null);
      if (error) throw error;
      for (const row of data ?? []) counts[row.owner_id as string] = (counts[row.owner_id as string] ?? 0) + 1;
    }
    return counts;
  } catch (error) {
    if (isMigrationMissing(error)) return {};
    throw error;
  }
}
