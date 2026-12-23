import { NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import { canEditRecord } from '@/lib/items/edit-permission';
import { setItemAttribution } from '@/lib/items/mutations';
import { readItemOwnership } from '@/lib/items/queries';
import { getCurrentVolunteer } from '@/lib/supabase/server';
import { userExists } from '@/lib/users/queries';

const Body = z.object({ attributedUserId: z.uuid().nullable() }).strict();

/**
 * PATCH /api/items/[id]/attribution — who an item belongs to (0052).
 * Content experts and administrators, under the same rule as editing the
 * record (canEditRecord: a published record only by an administrator, its
 * uploader or its approver). Null gives it back to its uploader.
 */
export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { t } = await getMessages();
  try {
    const expert = await getCurrentVolunteer();
    if (!expert) return fail(403, 'forbidden', t('attr.err.forbidden'));
    const { id } = await context.params;
    if (!z.uuid().safeParse(id).success) return fail(404, 'not_found', t('my.err.notFound'));
    const parsed = Body.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const item = await readItemOwnership(id);
    if (!item || item.deleted_at) return fail(404, 'not_found', t('my.err.notFound'));
    if (!canEditRecord(expert, item)) return fail(403, 'forbidden', t('attr.err.forbidden'));
    const target = parsed.data.attributedUserId;
    if (target && !(await userExists(target))) return fail(422, 'unknown_user', t('attr.err.unknownUser'));
    if (!(await setItemAttribution(id, target, expert.id))) return fail(404, 'not_found', t('my.err.notFound'));
    revalidatePath(`/review/${id}`);
    return ok({ attributedUserId: target });
  } catch (error) {
    return unexpected(error, '/api/items/[id]/attribution');
  }
}
