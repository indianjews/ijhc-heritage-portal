import { NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import { MyItemPatch, itemOwner } from '@/lib/items/my-items';
import { updateMyPendingItem } from '@/lib/items/mutations';
import { readItemOwnership } from '@/lib/items/queries';
import { clientKey, rateLimit } from '@/lib/rate-limit';
import { getCurrentProfile } from '@/lib/supabase/server';

/**
 * PATCH /api/my-items/[id] — a contributor's own pending item (0052).
 * `edit`: their words only (title, notes, period, place, community, tag
 * suggestions); `deleteRequest` / `cancelDeleteRequest`: a critical note to
 * the expert. 401 signed out, 404 unknown, 403 not theirs, 409 once an
 * expert has reviewed it (from then on, corrections and comments on the
 * record page). Never touches files, status or attribution.
 */
export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { t } = await getMessages();
  try {
    const profile = await getCurrentProfile();
    if (!profile) return fail(401, 'unauthenticated', t('my.err.signIn'));
    const { id } = await context.params;
    if (!z.uuid().safeParse(id).success) return fail(404, 'not_found', t('my.err.notFound'));
    const limit = rateLimit(`my-items:${profile.id}:${clientKey(request)}`, { limit: 60, windowMs: 10 * 60_000 });
    if (!limit.allowed) return fail(429, 'rate_limited', t('err.tooManySubmissions', { seconds: limit.retryAfterSeconds }));
    const parsed = MyItemPatch.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);

    const item = await readItemOwnership(id);
    if (!item || item.deleted_at) return fail(404, 'not_found', t('my.err.notFound'));
    if (itemOwner(item) !== profile.id) return fail(403, 'forbidden', t('my.err.notYours'));
    if (item.status !== 'pending') return fail(409, 'already_reviewed', t('my.err.reviewed'));

    if (!(await updateMyPendingItem(id, profile.id, parsed.data))) {
      // An expert's review landed between our read and our write.
      return fail(409, 'already_reviewed', t('my.err.reviewed'));
    }
    revalidatePath('/my-space');
    revalidatePath('/review');
    revalidatePath(`/review/${id}`);
    return ok({ saved: true });
  } catch (error) {
    return unexpected(error, '/api/my-items/[id]');
  }
}
