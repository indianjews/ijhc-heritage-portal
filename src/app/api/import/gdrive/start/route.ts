import { NextRequest } from 'next/server';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import { driveImporter } from '@/lib/gdrive/guard';
import { driveErrorAnswer } from '@/lib/gdrive/errors';
import { inspectDriveFolder, startDriveImport } from '@/lib/gdrive/import';
import { DriveImportBody, importSettings } from '@/lib/gdrive/settings';
import { userExists } from '@/lib/users/queries';
import { clientKey, rateLimit } from '@/lib/rate-limit';

/**
 * Step 2 of a Drive import: queue it. The folder is walked again here, on the
 * server, rather than trusting a list the browser sends back, so what is
 * queued is exactly what Drive holds and the rules allow. Returns the batch at
 * once; the worker (/api/cron/process-gdrive-import) does the copying.
 * Experts and administrators only.
 */
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  const { t, language } = await getMessages();
  try {
    const { expert, denied } = await driveImporter();
    if (!expert) return denied;
    const limit = rateLimit(`gdrive-start:${expert.id}:${clientKey(request)}`, { limit: 10, windowMs: 10 * 60_000 });
    if (!limit.allowed) return fail(429, 'rate_limited', t('err.tooManySubmissions', { seconds: limit.retryAfterSeconds }));
    const parsed = DriveImportBody.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);

    const attributedUserId = parsed.data.attributedUserId ?? null;
    if (attributedUserId && !(await userExists(attributedUserId))) return fail(422, 'unknown_user', t('attr.err.unknownUser'));

    const plan = await inspectDriveFolder(parsed.data.url);
    if (!plan.items.length) return fail(409, 'nothing_to_import', t('gdrive.err.nothing'));
    const { batchId, queued } = await startDriveImport(plan, importSettings(parsed.data, language.code), expert.id, attributedUserId);
    return ok({ batchId, queued, items: plan.items.length }, { status: 201 });
  } catch (error) {
    return driveErrorAnswer(error, t) ?? unexpected(error, '/api/import/gdrive/start');
  }
}
