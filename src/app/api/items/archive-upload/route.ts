import { grantedThumbnail } from '@/lib/files/thumbnails-server';
import { NextRequest } from 'next/server';
import { getMessages } from '@/lib/i18n';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { verifyGrant } from '@/lib/files/grant';
import { createItem } from '@/lib/items/mutations';
import { deriveTitle, isVideo } from '@/lib/items/bulk-upload';
import { receiptFor } from '@/lib/items/receipt';
import { clientKey, rateLimit } from '@/lib/rate-limit';
import { getArchiveUploader } from '@/lib/upload/archive-access-server';
import { ArchiveItemBody, archiveItemValues, type ArchiveItem } from '@/lib/upload/archive-item';
import { ownArchiveBatch } from '@/lib/batches/mutations';
import { isMigrationMissing } from '@/lib/batches/errors';
import { sanitizeFolderPath } from '@/lib/upload/batch-schedule';
import { AllFilesDuplicate } from '@/lib/upload/duplicates';
import { recordDuplicateText } from '@/lib/duplicates/record';

/**
 * One item of an archive upload (/archive-upload).
 *
 * Who: the database decides (can_archive_upload(), 0043) — a content expert or
 * administrator, or a pending account inside the window an administrator
 * granted. Nothing here opens any other route to them.
 *
 * What it forces, whatever the browser sent: status `pending` and no category
 * (createItem), `uploaded_by` = the person, every file granted to this caller
 * by /api/uploads/sign, and the consent version recorded with its time.
 *
 * The AI: never called here. Images and PDFs are always `queued` for the
 * background reading (0041); videos get no reading. A .txt beside the item is
 * kept, unchanged, as `contributor_description` (what experts see as the
 * source text) and is given to the reading as context, with the folder path.
 *
 * Duplicates (15.12.2026): a file the archive already holds — on a live
 * record, or queued for reading — is left out, checked on the stored bytes;
 * an item with nothing left answers 409 `duplicate`. Only an administrator's
 * `allowDuplicates` (the test-mode box) turns that off; from anyone else it
 * is ignored.
 *
 * The batch (0044): every item names the batch its upload started, and it
 * must be the caller's own. The folder path is sanitised here and stored in
 * item_archive_paths, never on `items`, so it is never public.
 */
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  const { t, language } = await getMessages();
  try {
    const uploader = await getArchiveUploader();
    if (!uploader) return fail(403, 'forbidden', t('archive.noAccess'));

    const limit = rateLimit(`archive-upload:${uploader.profile.id}:${clientKey(request)}`, { limit: 200, windowMs: 10 * 60_000 });
    if (!limit.allowed) return fail(429, 'rate_limited', t('err.tooManySubmissions', { seconds: limit.retryAfterSeconds }));

    const parsed = ArchiveItemBody.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const body = parsed.data;
    if (body.files.some((file) => !verifyGrant(file.path, file.expiresAt, file.grant))) {
      return fail(403, 'forbidden', t('err.oneUploadNotOurs'));
    }

    const batch = await ownArchiveBatch(body.batchId, uploader.profile.id);
    if (!batch) return fail(403, 'forbidden', t('archive.err.batch'));

    const values = archiveItemValues(body);
    const allowDuplicates = body.allowDuplicates === true && uploader.profile.role === 'admin';
    const window = uploader.access === 'window';
    let item;
    try {
      item = await createItem({
        uploadedBy: uploader.profile.id,
        // The donor an expert attributed the batch to (0052), read from the batch row.
        attributedUserId: batch.attributedUserId,
        contributorLanguage: language.code,
        title: deriveTitle({ fileNames: [body.name] }),
        source: null,
        sourceUrl: null,
        // A windowed account is a contributor the Center can write back to;
        // an expert uploading the Center's own material is not.
        contributorEmail: window ? uploader.profile.email : null,
        contributorFullName: window ? uploader.profile.full_name : null,
        consentVersion: body.consentVersion,
        contributorDescription: values.contributorDescription,
        contributorKeywords: [],
        contributorFields: [],
        collectorName: values.collectorName,
        collectorCreditRequired: values.collectorCreditRequired,
        period: values.period,
        archiveBatchId: body.batchId,
        folderPath: sanitizeFolderPath(body.folderPath),
        skipDuplicateFiles: !allowDuplicates,
        files: body.files.map((file) => ({
          storagePath: file.path,
          fileName: file.fileName,
          mimeType: file.mimeType,
          byteSize: file.byteSize,
          width: null,
          height: null,
          durationMs: file.durationMs ?? null,
          previewPath: null,
          thumbnailPath: grantedThumbnail(file.thumbnail),
          analysis: null,
          analysisError: null,
          analysisQueued: !isVideo(file.mimeType),
          noAnalysis: isVideo(file.mimeType),
        })),
      });
    } catch (error) {
      if (error instanceof AllFilesDuplicate) return duplicateAnswer(error, body, uploader.profile.id, t);
      throw error;
    }

    return ok({ id: item.id, title: item.title, receipt: receiptFor(item.id), skippedDuplicates: item.skippedDuplicates ?? [] }, { status: 201 });
  } catch (error) {
    if ((error as { code?: string } | null)?.code === '22P02') return fail(503, 'migration_required', t('bulk.err.migration'));
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('batches.migration'));
    return unexpected(error, '/api/items/archive-upload');
  }
}

/**
 * Every file of the item is already in the archive (0046): the three stages
 * on its text. The answer says which, never which record — the uploader may
 * be a pending account. A text that adds nothing is dropped; a new one is
 * kept for the background check and then the experts.
 */
async function duplicateAnswer(
  error: AllFilesDuplicate, body: ArchiveItem, uploaderId: string, t: Awaited<ReturnType<typeof getMessages>>['t'],
) {
  try {
    const result = await recordDuplicateText({
      checksums: error.checksums, text: body.description, source: 'archive_upload',
      batchId: body.batchId, submittedBy: uploaderId,
    });
    if (result.outcome === 'not_duplicate') return fail(409, 'duplicate', t('archive.err.allDuplicates'));
    return ok({ duplicate: result.outcome });
  } catch (cause) {
    if (isMigrationMissing(cause)) return fail(503, 'migration_required', t('dup.migration'));
    return unexpected(cause, '/api/items/archive-upload (duplicate text)');
  }
}
