import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok, unexpected } from '@/lib/api';
import { isMigrationMissing } from '@/lib/batches/errors';
import { getMessages } from '@/lib/i18n';
import { revokeShareLink } from '@/lib/sharing/server';
import { getCurrentProfile } from '@/lib/supabase/server';

/** DELETE /api/my-shares/[id] — revokes one of the caller's own links, at once (0053). */
export async function DELETE(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { t } = await getMessages();
  try {
    const profile = await getCurrentProfile();
    if (!profile) return fail(401, 'unauthenticated', t('share.err.signIn'));
    const { id } = await context.params;
    if (!z.uuid().safeParse(id).success) return fail(404, 'not_found', t('share.err.linkNotFound'));
    const result = await revokeShareLink(id, profile.id);
    if (result === 'not_found') return fail(404, 'not_found', t('share.err.linkNotFound'));
    if (result === 'not_yours') return fail(403, 'not_yours', t('share.err.linkNotYours'));
    return ok({ revoked: true });
  } catch (error) {
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('share.err.migration'));
    return unexpected(error, '/api/my-shares/[id]');
  }
}
