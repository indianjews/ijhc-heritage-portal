import { NextRequest } from 'next/server';
import { z } from 'zod';
import { getMessages } from '@/lib/i18n';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { clientKey, rateLimit } from '@/lib/rate-limit';
import { getArchiveUploader } from '@/lib/upload/archive-access-server';
import { MAX_SIDECAR_CHARS } from '@/lib/upload/archive-pairing';
import { ownsArchiveBatch } from '@/lib/batches/mutations';
import { isMigrationMissing } from '@/lib/batches/errors';
import { recordDuplicateText } from '@/lib/duplicates/record';

/**
 * An archive item whose every file the pre-check found already in the
 * archive, with a .txt beside it (0046): the text, without the files.
 *
 * Nothing is uploaded and nothing is read by the model here. The three
 * stages decide: the same text as the record's (or one already sent) is
 * dropped; a new text is kept as a `queued_ai` enrichment for the background
 * check. `not_duplicate` (409) means the files are not, or no longer, in the
 * archive — the browser then uploads the item as usual.
 *
 * The answer names no record: the uploader may be a pending account.
 * Who: whoever may archive-upload (can_archive_upload(), 0043), into their
 * own batch.
 */
const Body = z.object({
  batchId: z.string().uuid(),
  description: z.string().max(MAX_SIDECAR_CHARS),
  checksums: z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1).max(50),
}).strict();

export async function POST(request: NextRequest) {
  const { t } = await getMessages();
  try {
    const uploader = await getArchiveUploader();
    if (!uploader) return fail(403, 'forbidden', t('archive.noAccess'));

    const limit = rateLimit(`archive-enrichment:${uploader.profile.id}:${clientKey(request)}`, { limit: 200, windowMs: 10 * 60_000 });
    if (!limit.allowed) return fail(429, 'rate_limited', t('err.tooManySubmissions', { seconds: limit.retryAfterSeconds }));

    const parsed = Body.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    if (!(await ownsArchiveBatch(parsed.data.batchId, uploader.profile.id))) return fail(403, 'forbidden', t('archive.err.batch'));

    const result = await recordDuplicateText({
      checksums: parsed.data.checksums, text: parsed.data.description, source: 'archive_upload',
      batchId: parsed.data.batchId, submittedBy: uploader.profile.id,
    });
    if (result.outcome === 'not_duplicate') return fail(409, 'not_duplicate', t('archive.err.notDuplicate'));
    return ok({ duplicate: result.outcome });
  } catch (error) {
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('dup.migration'));
    return unexpected(error, '/api/items/archive-upload/enrichment');
  }
}
