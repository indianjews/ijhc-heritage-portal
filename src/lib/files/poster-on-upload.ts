'use client';

import { wantsThumbnail } from '@/lib/files/thumbnails';
import type { ThumbnailClaim } from '@/lib/files/make-thumbnail';

/**
 * The one call every upload screen makes for a picked file (0056): for a video
 * or PDF, load the poster maker (only now — `import()`), draw and send the
 * poster, and hand back its claim for the item route. Anything else, or any
 * failure, is null. Never throws, never delays an upload by more than the
 * maker's own timeouts.
 */
export async function posterFor(file: File | Blob, mimeType = file.type): Promise<ThumbnailClaim | null> {
  if (!wantsThumbnail(mimeType)) return null;
  try {
    const { thumbnailClaimFor } = await import('@/lib/files/make-thumbnail');
    return await thumbnailClaimFor(file, mimeType);
  } catch (error) {
    console.info('[thumbnail] skipped', error instanceof Error ? error.message : error);
    return null;
  }
}
