import { NextRequest } from 'next/server';
import { z } from 'zod';
import { getMessages } from '@/lib/i18n';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { clientKey, rateLimit } from '@/lib/rate-limit';
import { getArchiveUploader } from '@/lib/upload/archive-access-server';
import { findArchivedChecksums } from '@/lib/upload/duplicates';

/**
 * Before an archive upload sends anything: which of these files (by SHA-256)
 * the archive already holds, so the browser does not upload them at all.
 * The item route checks again on the stored bytes; this only saves the
 * transfer. Answers checksums, never which record holds them.
 *
 * Who: whoever may use the archive upload (can_archive_upload(), 0043).
 */
const Body = z.object({ checksums: z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1).max(500) }).strict();

export async function POST(request: NextRequest) {
  const { t } = await getMessages();
  try {
    const uploader = await getArchiveUploader();
    if (!uploader) return fail(403, 'forbidden', t('archive.noAccess'));

    const limit = rateLimit(`archive-duplicates:${uploader.profile.id}:${clientKey(request)}`, { limit: 120, windowMs: 10 * 60_000 });
    if (!limit.allowed) return fail(429, 'rate_limited', t('err.tooManySubmissions', { seconds: limit.retryAfterSeconds }));

    const parsed = Body.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);

    const found = await findArchivedChecksums(parsed.data.checksums);
    return ok({ duplicates: parsed.data.checksums.filter((c) => found.has(c)) });
  } catch (error) {
    return unexpected(error, '/api/items/archive-upload/duplicates');
  }
}
