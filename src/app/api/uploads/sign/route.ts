import { NextRequest } from 'next/server';
import { z } from 'zod';
import { getMessages } from '@/lib/i18n';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { issueGrant } from '@/lib/files/grant';
import { buildStoragePath, isValidStorageKey } from '@/lib/files/paths';
import { MAX_FILE_BYTES, validateFile } from '@/lib/files/validate';
import { signLimit } from '@/lib/files/sign-limit';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { findOwnDuplicate } from '@/lib/items/queries';
import { getCurrentProfile } from '@/lib/supabase/server';

const Body = z.object({
  checksum: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  fileName: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(120),
  byteSize: z.number().int().positive().max(MAX_FILE_BYTES),
});

/**
 * Hands back a one-shot upload token so the browser can send the file straight
 * to storage. The file never passes through this server, which is what lets a
 * 50 MB scan work on a platform with a 4.5 MB request body limit.
 */
export async function POST(request: NextRequest) {
  const { t } = await getMessages();

  try {
    const limit = await signLimit(request);
    if (!limit.allowed) {
      // Retry-After lets the upload screens wait and carry on by themselves.
      const refused = fail(429, 'rate_limited', t('err.tooManyUploads', { seconds: limit.retryAfterSeconds }));
      refused.headers.set('Retry-After', String(Math.max(1, limit.retryAfterSeconds)));
      return refused;
    }

    const parsed = Body.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);

    const rejection = validateFile(parsed.data);
    if (rejection) return fail(415, rejection.code, t(rejection.key, rejection.vars));

    const path = buildStoragePath(parsed.data.fileName);

    // Belt and braces: storage refuses a key outside its character set, and a
    // failure there surfaces to the contributor as an opaque "Invalid key".
    // Catching it here means a bad key is our bug, not their problem.
    if (!isValidStorageKey(path)) {
      console.error('[uploads] built an invalid storage key', { fileName: parsed.data.fileName, path });
      return fail(500, 'internal_error', t('err.uploadNotPrepared'));
    }

    const { data, error } = await createAdminSupabase()
      .storage.from('heritage')
      .createSignedUploadUrl(path);

    if (error || !data) return fail(502, 'storage_unavailable', t('err.uploadNotStarted'));

    // "You already uploaded this": only against the signed-in user's own
    // records, never anyone else's, and not at all for an anonymous upload
    // (see src/lib/files/duplicate-hint.ts). Never blocking; a lookup that
    // fails costs the hint, not the upload.
    const uploader = parsed.data.checksum ? await getCurrentProfile().catch(() => null) : null;
    const duplicate = uploader && parsed.data.checksum
      ? await findOwnDuplicate(parsed.data.checksum, uploader.id).catch((lookupError) => {
        console.error('[uploads] duplicate lookup failed', lookupError);
        return null;
      })
      : null;

    // The grant is what lets /api/analyze and /api/items know this path came
    // from here rather than from a stranger who guessed one.
    return ok({ path: data.path, token: data.token, ...issueGrant(data.path), duplicate });
  } catch (error) {
    return unexpected(error, '/api/uploads/sign');
  }
}
