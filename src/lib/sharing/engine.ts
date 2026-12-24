/**
 * Family sharing (0053): who may share, what a share link shows, and what it
 * must never show. Pure: no I/O, no clock of its own (`now` is passed in), so
 * every rule is tested here and the routes only load rows and call these.
 *
 * Two kinds of entry leave the server:
 *  - a published item: its public catalogue data (the same the portal shows);
 *  - a pending item, only when the owner holds the administrators' permission
 *    to share unapproved items: an opaque "Item 3" and its files' ids, types
 *    and page order. Nothing else — no title, text, tags, category, period,
 *    place, file names, notes or link — because none of it has been reviewed.
 * Anything else (rejected, shadow gallery, accepted but not public, binned,
 * no longer the owner's) is left out without a trace.
 */

export type UnapprovedSharingMode = 'disabled' | 'temporary' | 'permanent';

export interface SharingProfile {
  id: string;
  role: string;
  full_name?: string | null;
  sharing_blocked?: boolean | null;
  unapproved_sharing_mode?: UnapprovedSharingMode | string | null;
  unapproved_sharing_expires_at?: string | null;
}

/** The roles a registered account can hold; anything else fails closed. */
const REGISTERED_ROLES = new Set(['pending', 'volunteer', 'admin']);

/**
 * Any registered account — a contributor's `pending` account included — whose
 * sharing an administrator has not blocked (decided 23.12.2026). This is safe
 * because what a link shows is limited separately: published items only,
 * unless an administrator grants the pending-item permission
 * (`canShareUnapprovedItems`), which is off by default.
 */
export function canCreateShareLinks(profile: SharingProfile | null | undefined): boolean {
  if (!profile || !REGISTERED_ROLES.has(profile.role)) return false;
  return profile.sharing_blocked !== true;
}

/** Sharing pending items as files-only previews: permanent, or temporary and not yet expired. */
export function canShareUnapprovedItems(profile: SharingProfile | null | undefined, now: Date): boolean {
  if (!canCreateShareLinks(profile)) return false;
  if (profile!.unapproved_sharing_mode === 'permanent') return true;
  if (profile!.unapproved_sharing_mode !== 'temporary' || !profile!.unapproved_sharing_expires_at) return false;
  const until = Date.parse(profile!.unapproved_sharing_expires_at);
  return Number.isFinite(until) && until > now.getTime();
}

/** How an administrator sees the pending-item permission today. */
export function unapprovedSharingState(profile: SharingProfile, now: Date): 'off' | 'temporary' | 'expired' | 'permanent' {
  const mode = profile.unapproved_sharing_mode;
  if (mode === 'permanent') return 'permanent';
  if (mode === 'temporary') {
    const until = Date.parse(profile.unapproved_sharing_expires_at ?? '');
    return Number.isFinite(until) && until > now.getTime() ? 'temporary' : 'expired';
  }
  return 'off';
}

// ── tags ────────────────────────────────────────────────────────────────────

export function normaliseTag(tag: string): string {
  return tag.normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase();
}

/** AND: every filter is among the tags. OR: at least one is. Case and spacing never matter. */
export function matchesTags(tags: string[], filters: string[], mode: 'and' | 'or'): boolean {
  const have = new Set(tags.map(normaliseTag).filter(Boolean));
  const want = [...new Set(filters.map(normaliseTag).filter(Boolean))];
  if (!want.length) return false;
  return mode === 'or' ? want.some((tag) => have.has(tag)) : want.every((tag) => have.has(tag));
}

// ── resolution ──────────────────────────────────────────────────────────────

export interface ShareLinkRow {
  id: string;
  owner_id: string;
  title: string | null;
  mode: 'single' | 'selection' | 'tags';
  tag_filters: string[];
  tag_match_mode: 'and' | 'or';
  revoked_at: string | null;
}

/** An item as the server loads it: whatever the row holds, private fields included. */
export interface ShareSourceItem {
  id: string;
  status: string;
  access: string;
  category: string | null;
  deleted_at: string | null;
  uploaded_by: string | null;
  attributed_user_id: string | null;
  title: string;
  period: string | null;
  origin_place: string | null;
  keywords: string[] | null;
  contributor_keywords: string[] | null;
  created_at: string;
  files: { id: string; mime_type: string; position: number; preview_path: string | null; storage_path: string; thumbnail_path?: string | null }[];
  /** For a selection or single link: its place in the owner's order. */
  sort_order?: number;
}

/** A file as the browser may know it: an id to ask /api/shares/[token]/files/[id] for, and how to show it. */
export interface SharedFile { id: string; mimeType: string; page: number; hasRendition: boolean; /** A browser-made still of a video or PDF (0056), served by ?poster. */ hasPoster?: boolean }

export interface PublishedShareEntry {
  kind: 'published';
  id: string;
  title: string;
  period: string | null;
  place: string | null;
  category: string;
  tags: string[];
  files: SharedFile[];
  href: string;
}

export interface FilesOnlyShareEntry {
  kind: 'files-only';
  /** "Item 3": its position in this link, nothing about the item itself. */
  label: number;
  files: SharedFile[];
}

export type ShareEntry = PublishedShareEntry | FilesOnlyShareEntry;

export interface ResolvedShare {
  title: string | null;
  ownerName: string | null;
  entries: ShareEntry[];
  /** Server-only: which stored object each visible file id may be served from. Never sent to the browser. */
  fileIndex: Map<string, { storagePath: string; previewPath: string | null; thumbnailPath: string | null }>;
}

export function itemOwnerOf(item: Pick<ShareSourceItem, 'attributed_user_id' | 'uploaded_by'>): string | null {
  return item.attributed_user_id ?? item.uploaded_by ?? null;
}

/** Published on the portal: accepted, public, catalogued, not in the bin. */
export function isPublished(item: Pick<ShareSourceItem, 'status' | 'access' | 'category' | 'deleted_at'>): boolean {
  return item.status === 'accepted' && item.access === 'public' && Boolean(item.category) && !item.deleted_at;
}

function sharedFiles(item: ShareSourceItem): SharedFile[] {
  return [...item.files].sort((a, b) => a.position - b.position)
    .map((file, index) => ({ id: file.id, mimeType: file.mime_type, page: index + 1, hasRendition: Boolean(file.preview_path), hasPoster: Boolean(file.thumbnail_path) }));
}

/**
 * The link as its visitor may see it, or null when it must not resolve at all
 * (revoked, or its owner can no longer share). `items` are the candidates the
 * server loaded (the link's own items, or every item of the owner for a tags
 * link); each is checked again here, so a reassigned or binned item, or one
 * that lost its status, simply disappears.
 */
export function resolveShare(link: ShareLinkRow, owner: SharingProfile | null, items: ShareSourceItem[], now: Date): ResolvedShare | null {
  if (link.revoked_at || !owner || owner.id !== link.owner_id || !canCreateShareLinks(owner)) return null;
  const unapproved = canShareUnapprovedItems(owner, now);
  const ordered = link.mode === 'tags'
    ? [...items].sort((a, b) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id))
    : [...items].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.id.localeCompare(b.id));

  const entries: ShareEntry[] = [];
  const fileIndex = new Map<string, { storagePath: string; previewPath: string | null; thumbnailPath: string | null }>();
  const seen = new Set<string>();
  for (const item of ordered) {
    if (seen.has(item.id) || itemOwnerOf(item) !== link.owner_id || item.deleted_at) continue;
    seen.add(item.id);
    const published = isPublished(item);
    const pending = item.status === 'pending';
    if (!published && !(pending && unapproved)) continue;
    if (link.mode === 'tags') {
      // A pending item is found by its own suggestions too, but they are never shown.
      const tags = [...(item.keywords ?? []), ...(pending ? item.contributor_keywords ?? [] : [])];
      if (!matchesTags(tags, link.tag_filters, link.tag_match_mode)) continue;
    }
    const files = sharedFiles(item);
    for (const file of item.files) fileIndex.set(file.id, { storagePath: file.storage_path, previewPath: file.preview_path, thumbnailPath: file.thumbnail_path ?? null });
    entries.push(published
      ? {
        kind: 'published', id: item.id, title: item.title, period: item.period, place: item.origin_place,
        category: item.category!, tags: [...(item.keywords ?? [])], files, href: `/portal/${item.id}`,
      }
      : { kind: 'files-only', label: entries.length + 1, files });
  }
  return { title: link.title, ownerName: owner.full_name?.trim() || null, entries, fileIndex };
}

// ── tokens ──────────────────────────────────────────────────────────────────

/** 32 random bytes, base64url: 43 characters, unguessable, safe in a URL. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isTokenShaped(token: string): boolean {
  return TOKEN_PATTERN.test(token);
}

export function shareTokenFrom(bytes: Uint8Array): string {
  if (bytes.length !== 32) throw new Error('A share token is made of 32 random bytes.');
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function newShareToken(): string {
  return shareTokenFrom(crypto.getRandomValues(new Uint8Array(32)));
}
