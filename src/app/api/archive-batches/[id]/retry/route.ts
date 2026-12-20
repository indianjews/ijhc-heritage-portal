import { NextRequest } from 'next/server';
import { z } from 'zod';
import { getMessages } from '@/lib/i18n';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { isForbidden, isMigrationMissing } from '@/lib/batches/errors';
import { requeueFailedReadings } from '@/lib/batches/mutations';
import { readRetryableItems } from '@/lib/batches/queries';
import { getCurrentProfile, getCurrentVolunteer } from '@/lib/supabase/server';

/**
 * "Retry AI" on /review/upload-status (0049): a batch's failed readings — one
 * item's, or all of them — go back to the queue for the next 10-minute run,
 * where every budget and the time guard apply. Nothing is read here.
 *
 * Content experts and administrators: checked here, by requeue_failed_readings()
 * (is_volunteer()), and on the page. Not signed in: 401; pending: 403.
 */
const Body = z.object({ itemId: z.string().uuid().optional() }).strict();

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { t } = await getMessages();
  try {
    const expert = await getCurrentVolunteer();
    if (!expert) {
      const signedIn = await getCurrentProfile().catch(() => null);
      return fail(signedIn ? 403 : 401, signedIn ? 'forbidden' : 'unauthenticated', t('retryAi.forbidden'));
    }
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) return fail(404, 'not_found', t('batches.notFound'));
    const parsed = Body.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return invalid(parsed.error);

    // Only items whose failure another try may fix: a reading the AI refused
    // for good (recitation, safety, a video) would only fail again.
    const retryable = await readRetryableItems(id);
    const wanted = parsed.data.itemId ? retryable.filter((item) => item === parsed.data.itemId) : retryable;
    let requeued = 0;
    for (const item of wanted) requeued += await requeueFailedReadings(id, item);
    if (!requeued) return fail(409, 'nothing_to_retry', t('retryAi.nothing'));
    return ok({ requeued });
  } catch (error) {
    if (isForbidden(error)) return fail(403, 'forbidden', t('retryAi.forbidden'));
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('retryAi.migration'));
    return unexpected(error, '/api/archive-batches/[id]/retry');
  }
}
