import { NextRequest } from 'next/server';
import { z } from 'zod';
import { getMessages } from '@/lib/i18n';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { createArchiveBatch } from '@/lib/batches/mutations';
import { isMigrationMissing } from '@/lib/batches/errors';
import { clientKey, rateLimit } from '@/lib/rate-limit';
import { getArchiveUploader } from '@/lib/upload/archive-access-server';
import { userExists } from '@/lib/users/queries';

/**
 * Starts an archive batch (0044): one per /archive-upload submission.
 *
 * Who: whoever may use the archive upload (can_archive_upload(), 0043). A
 * pending account inside its window gets a batch made for it here, as the
 * service role, and still cannot read or change any batch — that is the
 * experts' (RLS, the PATCH route, /review/upload-status).
 */
const Body = z.object({
  name: z.string().trim().min(1).max(200),
  /** Experts and administrators only (0052): the donor the batch is uploaded for. */
  attributedUserId: z.uuid().nullable().optional(),
}).strict();

export async function POST(request: NextRequest) {
  const { t } = await getMessages();
  try {
    const uploader = await getArchiveUploader();
    if (!uploader) return fail(403, 'forbidden', t('archive.noAccess'));

    const limit = rateLimit(`archive-batch:${uploader.profile.id}:${clientKey(request)}`, { limit: 30, windowMs: 10 * 60_000 });
    if (!limit.allowed) return fail(429, 'rate_limited', t('err.tooManySubmissions', { seconds: limit.retryAfterSeconds }));

    const parsed = Body.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);

    const attributedUserId = parsed.data.attributedUserId ?? null;
    if (attributedUserId) {
      // A windowed pending account uploads only as itself.
      if (uploader.access !== 'expert') return fail(403, 'forbidden', t('attr.err.forbidden'));
      if (!(await userExists(attributedUserId))) return fail(422, 'unknown_user', t('attr.err.unknownUser'));
    }
    const batch = await createArchiveBatch({ name: parsed.data.name, createdBy: uploader.profile.id, attributedUserId });
    return ok(batch, { status: 201 });
  } catch (error) {
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('batches.migration'));
    return unexpected(error, '/api/archive-batches');
  }
}
