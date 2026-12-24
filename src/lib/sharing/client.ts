/**
 * Family sharing, the shapes the browser and the server share (PR #35's
 * /api/my-shares), and the calls My Space makes. No Supabase here: the routes
 * decide everything again.
 */
import type { CreateShareRequest } from './schema';

/**
 * One of the first items a link shows now, for its card on My Space: a
 * thumbnail address (the owner's own /api/files route) when there is a
 * picture to show, else only the kind of file. Never sent for a revoked link.
 */
export interface SharePreview {
  kind: 'image' | 'pdf' | 'audio' | 'video' | 'other';
  thumb: string | null;
}

export const MAX_PREVIEWS = 4;

export interface MyShareLink {
  id: string; title: string | null; mode: 'single' | 'selection' | 'tags'; tagFilters: string[]; tagMatchMode: 'and' | 'or';
  itemCount: number | null; createdAt: string; revokedAt: string | null; path: string;
  /** Up to MAX_PREVIEWS, active links only; always [] for a revoked link. */
  previews: SharePreview[];
}

/** What GET /api/my-shares answers; `available: false` before 0053 (or when it cannot be read). */
export interface MySharing {
  available: boolean;
  canShare: boolean;
  sharingBlocked: boolean;
  canShareUnapproved: boolean;
  unapprovedSharingMode: 'disabled' | 'temporary' | 'permanent';
  unapprovedSharingExpiresAt: string | null;
  links: MyShareLink[];
}

export const UNAVAILABLE_SHARING: MySharing = {
  available: false, canShare: false, sharingBlocked: false, canShareUnapproved: false,
  unapprovedSharingMode: 'disabled', unapprovedSharingExpiresAt: null, links: [],
};

type Answer<T> = { ok: true; data: T } | { ok: false; message: string; code?: string };

async function call<T>(url: string, init: RequestInit, fallback: string): Promise<Answer<T>> {
  try {
    const response = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...init.headers } });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.ok) return { ok: false, message: body?.error?.message ?? fallback, code: body?.error?.code };
    return { ok: true, data: body.data as T };
  } catch {
    return { ok: false, message: fallback };
  }
}

export function createShare(body: CreateShareRequest | Record<string, unknown>, fallback: string) {
  return call<MyShareLink & { hiddenNow?: number }>('/api/my-shares', { method: 'POST', body: JSON.stringify(body) }, fallback);
}

/** Deactivate: stops the link at once; it stays listed and can be renewed. */
export function revokeShare(id: string, fallback: string) {
  return call<{ revoked: true }>(`/api/my-shares/${id}`, { method: 'DELETE' }, fallback);
}

/** Renew a deactivated link (same address); answers the link with its previews. */
export function renewShare(id: string, fallback: string) {
  return call<MyShareLink>(`/api/my-shares/${id}`, { method: 'PATCH', body: JSON.stringify({ action: 'renew' }) }, fallback);
}

/** Delete for good: gone from the list, the address never works again. */
export function deleteShare(id: string, fallback: string) {
  return call<{ deleted: true }>(`/api/my-shares/${id}?permanent=true`, { method: 'DELETE' }, fallback);
}

/** The address to give the family: this site's origin and the link's path. */
export function shareUrl(path: string): string {
  return typeof window === 'undefined' ? path : new URL(path, window.location.origin).toString();
}
