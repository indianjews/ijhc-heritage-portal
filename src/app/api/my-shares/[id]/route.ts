import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { isMigrationMissing } from '@/lib/batches/errors';
import { getMessages } from '@/lib/i18n';
import { canCreateShareLinks } from '@/lib/sharing/engine';
import { deleteShareLink, readMyShare, renewShareLink, revokeShareLink } from '@/lib/sharing/server';
import { getCurrentProfile } from '@/lib/supabase/server';

/**
 * One of the caller's own share links (0053):
 *  - DELETE — deactivate it at once (`revoked_at`): /share/[token] answers
 *    404, it stays in My Space as inactive, with no pictures, and can be renewed;
 *  - DELETE ?permanent=true — delete it for good, active or deactivated: the
 *    row and its items go, the token never resolves again, and it leaves the list;
 *  - PATCH `{ "action": "renew" }` — reactivate a deactivated link (the same
 *    address), unless an administrator has blocked the caller's sharing (403).
 * Signed out 401; an unknown id 404; someone else's link 403.
 */
const Renew = z.object({ action: z.literal('renew') }).strict();

type T = Awaited<ReturnType<typeof getMessages>>['t'];
type Profile = NonNullable<Awaited<ReturnType<typeof getCurrentProfile>>>;
type Guarded = { t: T; failure: Response } | { t: T; failure: null; profile: Profile; id: string };

async function guard(context: { params: Promise<{ id: string }> }): Promise<Guarded> {
  const { t } = await getMessages();
  const profile = await getCurrentProfile();
  if (!profile) return { t, failure: fail(401, 'unauthenticated', t('share.err.signIn')) };
  const { id } = await context.params;
  if (!z.uuid().safeParse(id).success) return { t, failure: fail(404, 'not_found', t('share.err.linkNotFound')) };
  return { t, failure: null, profile, id };
}

const refused = (t: T, result: string): Response | null =>
  result === 'not_found' ? fail(404, 'not_found', t('share.err.linkNotFound'))
    : result === 'not_yours' ? fail(403, 'not_yours', t('share.err.linkNotYours')) : null;

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const checked = await guard(context);
  if (checked.failure) return checked.failure;
  const { t, profile, id } = checked;
  try {
    if (request.nextUrl.searchParams.get('permanent') === 'true') {
      const result = await deleteShareLink(id, profile.id);
      return refused(t, result) ?? ok({ deleted: true });
    }
    const result = await revokeShareLink(id, profile.id);
    return refused(t, result) ?? ok({ revoked: true });
  } catch (error) {
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('share.err.migration'));
    return unexpected(error, '/api/my-shares/[id]');
  }
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const checked = await guard(context);
  if (checked.failure) return checked.failure;
  const { t, profile, id } = checked;
  try {
    const parsed = Renew.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    // A blocked account can never turn a link back on.
    if (!canCreateShareLinks(profile)) return fail(403, 'sharing_blocked', t('share.err.blocked'));
    const result = await renewShareLink(id, profile.id);
    const refusal = refused(t, result);
    if (refusal) return refusal;
    const link = await readMyShare(id, profile);
    if (!link) return fail(404, 'not_found', t('share.err.linkNotFound'));
    return ok(link);
  } catch (error) {
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('share.err.migration'));
    return unexpected(error, '/api/my-shares/[id]');
  }
}
