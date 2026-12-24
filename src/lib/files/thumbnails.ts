import { z } from 'zod';

/**
 * Posters for videos and PDFs (0056): the rules both sides share. Pure (zod
 * only), safe in the browser and on the server.
 *
 * A poster is drawn by the uploader's browser (src/lib/files/make-thumbnail.ts)
 * — a video's opening frame, a PDF's first page — and stored under
 * `thumbnails/` in the private `heritage` bucket. It is shown on cards; the
 * master is never touched and stays one click away.
 */

/** The poster an upload route receives with a file: the path /api/uploads/thumbnail gave, with its grant. */
export const ThumbnailClaimBody = z.object({
  path: z.string().min(16).max(200),
  grant: z.string().min(1).max(200),
  expiresAt: z.number(),
}).strict();

/** At most 500 KB… */
export const THUMB_MAX_BYTES = 500 * 1024;
/** …and 960 px wide (a 2× card; the record page shows the master). */
export const THUMB_MAX_WIDTH = 960;
export const THUMB_TYPES = ['image/jpeg', 'image/webp'] as const;
export type ThumbType = (typeof THUMB_TYPES)[number];

/** The same rule as the database's CHECK (0056): a plain object name under thumbnails/. */
const PATH = /^thumbnails(\/[A-Za-z0-9][A-Za-z0-9._-]*)+\.(jpg|webp)$/;
export function isThumbnailPath(path: unknown): path is string {
  return typeof path === 'string' && path.length >= 16 && path.length <= 200 && !path.includes('..') && PATH.test(path);
}

/** Only videos and PDFs get a made poster: an image is its own picture, and audio has none. */
export function wantsThumbnail(mimeType: string): 'video' | 'pdf' | null {
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType === 'application/pdf') return 'pdf';
  return null;
}

/** What the bytes really are — JPEG or WebP by their signature — whatever the upload claimed. */
export function sniffThumbnail(bytes: Uint8Array): ThumbType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** The address a card's <img> asks for: the parent file's route, its rules, the poster's bytes. */
export function posterUrl(fileId: string) {
  return `/api/files/${fileId}?poster`;
}
