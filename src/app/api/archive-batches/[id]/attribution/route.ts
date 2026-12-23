import { NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import { setBatchAttribution } from '@/lib/items/mutations';
import { getCurrentVolunteer } from '@/lib/supabase/server';
import { userExists } from '@/lib/users/queries';

const Body = z.object({ attributedUserId: z.uuid().nullable() }).strict();

/**
 * PATCH /api/archive-batches/[id]/attribution — attributes a whole batch, and
 * every item in it, to a donor's account (0052), or clears it. Content experts
 * and administrators (the batch screens are theirs). Answers how many items
 * changed.
 */
export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { t } = await getMessages();
  try {
    const expert = await getCurrentVolunteer();
    if (!expert) return fail(403, 'forbidden', t('attr.err.forbidden'));
    const { id } = await context.params;
    if (!z.uuid().safeParse(id).success) return fail(404, 'not_found', t('batches.notFound'));
    const parsed = Body.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const target = parsed.data.attributedUserId;
    if (target && !(await userExists(target))) return fail(422, 'unknown_user', t('attr.err.unknownUser'));
    const result = await setBatchAttribution(id, target);
    if (!result) return fail(404, 'not_found', t('batches.notFound'));
    revalidatePath('/review/upload-status');
    return ok({ attributedUserId: target, items: result.items });
  } catch (error) {
    return unexpected(error, '/api/archive-batches/[id]/attribution');
  }
}
