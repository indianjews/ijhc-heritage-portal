import { NextRequest } from 'next/server';
import { z } from 'zod';
import { getMessages } from '@/lib/i18n';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { updateArchiveBatch } from '@/lib/batches/mutations';
import { isMigrationMissing } from '@/lib/batches/errors';
import { getCurrentVolunteer } from '@/lib/supabase/server';
import { validateHours } from '@/lib/upload/batch-schedule';

/**
 * Pause/resume an archive batch, rename it, or set its active hours.
 *
 * Content experts and administrators (decision 09.12.2026): checked here,
 * again by RLS (archive_batches_expert_update, is_volunteer()) because the
 * update runs as the expert, and the column grants allow only these four.
 * A pending account — with or without an archive-upload window — is refused.
 */
const Body = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  isPaused: z.boolean().optional(),
  /** Both, or both null for "any hour". */
  hours: z.object({ from: z.number().int().nullable(), until: z.number().int().nullable() }).strict().optional(),
}).strict().refine((v) => v.name !== undefined || v.isPaused !== undefined || v.hours !== undefined);

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { t } = await getMessages();
  try {
    const expert = await getCurrentVolunteer();
    if (!expert) return fail(403, 'forbidden', t('batches.forbidden'));
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) return fail(404, 'not_found', t('batches.notFound'));

    const parsed = Body.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const body = parsed.data;

    if (body.hours) {
      const error = validateHours(body.hours.from, body.hours.until);
      if (error) return fail(400, 'invalid_hours', t(error), { hours: error });
    }

    const changed = await updateArchiveBatch(id, {
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.isPaused !== undefined ? { is_paused: body.isPaused } : {}),
      ...(body.hours ? { active_from_hour: body.hours.from, active_until_hour: body.hours.until } : {}),
    });
    if (!changed) return fail(404, 'not_found', t('batches.notFound'));
    return ok({ id });
  } catch (error) {
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('batches.migration'));
    return unexpected(error, '/api/archive-batches/[id]');
  }
}
