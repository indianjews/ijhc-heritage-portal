import { NextRequest } from 'next/server';
import { z } from 'zod';
import { getMessages } from '@/lib/i18n';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { issueGrant } from '@/lib/files/grant';
import { signLimit } from '@/lib/files/sign-limit';
import { THUMB_MAX_BYTES, THUMB_TYPES } from '@/lib/files/thumbnails';
import { buildThumbnailPath } from '@/lib/files/thumbnails-server';
import { createAdminSupabase } from '@/lib/supabase/admin';

/**
 * POST /api/uploads/thumbnail — a signed upload URL for a poster (0056).
 *
 * The same audience and rate limit as /api/uploads/sign: whoever may upload a
 * video or PDF may send its poster. Only a JPEG or WebP of at most 500 KB is
 * signed, always to a fresh name under thumbnails/ chosen here, with a grant
 * the upload routes check. The bytes are read back before a poster is
 * attached (src/lib/files/thumbnails-server.ts), so a lie here buys nothing.
 */
const Body = z.object({
  mimeType: z.enum(THUMB_TYPES),
  byteSize: z.number().int().positive().max(THUMB_MAX_BYTES),
}).strict();

export async function POST(request: NextRequest) {
  const { t } = await getMessages();
  try {
    const limit = await signLimit(request);
    if (!limit.allowed) {
      const refused = fail(429, 'rate_limited', t('err.tooManyUploads', { seconds: limit.retryAfterSeconds }));
      refused.headers.set('Retry-After', String(Math.max(1, limit.retryAfterSeconds)));
      return refused;
    }
    const parsed = Body.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const path = buildThumbnailPath(parsed.data.mimeType);
    const { data, error } = await createAdminSupabase().storage.from('heritage').createSignedUploadUrl(path);
    if (error || !data) return fail(502, 'storage_unavailable', t('err.uploadNotStarted'));
    return ok({ path: data.path, token: data.token, ...issueGrant(data.path) });
  } catch (error) {
    return unexpected(error, '/api/uploads/thumbnail');
  }
}
