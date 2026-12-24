import 'server-only';
import { randomUUID } from 'node:crypto';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { verifyGrant } from '@/lib/files/grant';
import { THUMB_MAX_BYTES, isThumbnailPath, sniffThumbnail, type ThumbType } from '@/lib/files/thumbnails';

/**
 * Posters on the server (0056). A signed upload URL cannot limit what is put
 * there, so a poster is trusted only after it is read back: under 500 KB and
 * really a JPEG or WebP by its first bytes. Anything else is deleted and the
 * file simply has no poster — never a failed upload.
 */

export function buildThumbnailPath(type: ThumbType, now = new Date()): string {
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `thumbnails/${now.getUTCFullYear()}/${month}/${randomUUID()}.${type === 'image/webp' ? 'webp' : 'jpg'}`;
}

/** What an upload route receives for a poster: the path the sign route gave, with its grant. */
export interface ThumbnailClaim { path: string; grant: string; expiresAt: number }

/** The granted, well-formed poster path, or null (a forged, expired or foreign path is ignored). */
export function grantedThumbnail(claim: ThumbnailClaim | null | undefined): string | null {
  if (!claim || !isThumbnailPath(claim.path)) return null;
  return verifyGrant(claim.path, claim.expiresAt, claim.grant) ? claim.path : null;
}

/** Read it back; keep it only if it is a JPEG/WebP of at most 500 KB. Removes it otherwise. */
export async function checkStoredThumbnail(path: string): Promise<boolean> {
  if (!isThumbnailPath(path)) return false;
  const bucket = createAdminSupabase().storage.from('heritage');
  try {
    const { data, error } = await bucket.download(path);
    if (error || !data) return false;
    const bytes = new Uint8Array(await data.arrayBuffer());
    if (bytes.byteLength > 0 && bytes.byteLength <= THUMB_MAX_BYTES && sniffThumbnail(bytes)) return true;
  } catch (error) {
    console.error('[thumbnails] could not read back', error);
  }
  await removeThumbnails([path]);
  return false;
}

/** Best effort: a poster left behind is litter, never a reason to fail. */
export async function removeThumbnails(paths: (string | null | undefined)[]) {
  const valid = paths.filter(isThumbnailPath);
  if (!valid.length) return;
  await createAdminSupabase().storage.from('heritage').remove(valid)
    .catch((error: unknown) => console.error('[thumbnails] not removed', error));
}
