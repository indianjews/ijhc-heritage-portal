import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import { driveImporter } from '@/lib/gdrive/guard';
import { driveErrorAnswer } from '@/lib/gdrive/errors';
import { inspectDriveFolder } from '@/lib/gdrive/import';
import { clientKey, rateLimit } from '@/lib/rate-limit';

/**
 * Step 1 of a Drive import: what in this shared folder can be imported, and
 * what cannot and why. Reads metadata only; nothing is copied or queued.
 * Experts and administrators only.
 */
export const maxDuration = 300;

const Body = z.object({ url: z.string().trim().min(1).max(2048) }).strict();

export async function POST(request: NextRequest) {
  const { t } = await getMessages();
  try {
    const { expert, denied } = await driveImporter();
    if (!expert) return denied;
    const limit = rateLimit(`gdrive-inspect:${expert.id}:${clientKey(request)}`, { limit: 20, windowMs: 10 * 60_000 });
    if (!limit.allowed) return fail(429, 'rate_limited', t('err.tooManySubmissions', { seconds: limit.retryAfterSeconds }));
    const parsed = Body.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);

    const plan = await inspectDriveFolder(parsed.data.url);
    return ok({
      folderName: plan.rootName,
      summary: plan.summary,
      items: plan.items.map((item) => ({
        name: item.name, folderPath: item.folderPath,
        files: [...item.media, ...(item.text ? [item.text] : [])].map((f) => ({ name: f.name, sizeBytes: f.sizeBytes })),
      })),
      skipped: plan.skipped,
    });
  } catch (error) {
    return driveErrorAnswer(error, t) ?? unexpected(error, '/api/import/gdrive/inspect');
  }
}
