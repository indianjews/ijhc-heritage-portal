import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { isMigrationMissing } from '@/lib/batches/errors';
import { getMessages } from '@/lib/i18n';
import { AdminSharingBody, expiryProblem } from '@/lib/sharing/schema';
import { revokeAllShareLinks } from '@/lib/sharing/server';
import { getCurrentAdmin, getCurrentProfile } from '@/lib/supabase/server';
import { setAccountSharing } from '@/lib/vocabulary/mutations';

/**
 * PATCH /api/manage/accounts/[id]/sharing — an account's family-sharing
 * permissions (0053). Administrators only: 401 signed out, 403 everyone else,
 * experts included. Block or unblock (blocking stops every existing link at
 * once; `revokeLinks` also revokes them for good), and the pending-item
 * permission: off, temporary until a future date (at most a year), or
 * permanent. Who changed it and when is kept on the account.
 */
export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { t } = await getMessages();
  try {
    const admin = await getCurrentAdmin();
    if (!admin) {
      const signedIn = await getCurrentProfile().catch(() => null);
      return fail(signedIn ? 403 : 401, signedIn ? 'forbidden' : 'unauthenticated', t('share.admin.err.forbidden'));
    }
    const { id } = await context.params;
    if (!z.uuid().safeParse(id).success) return fail(404, 'not_found', t('share.admin.err.notFound'));
    const parsed = AdminSharingBody.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const body = parsed.data;
    const problem = expiryProblem(body.unapprovedMode, body.unapprovedExpiresAt, new Date());
    if (problem) return fail(400, 'invalid_expiry', t(`share.admin.err.expiry.${problem}` as 'share.admin.err.expiry.past'), { unapprovedExpiresAt: problem });

    if (body.sharingBlocked !== undefined || body.unapprovedMode !== undefined) {
      const saved = await setAccountSharing(id, { sharingBlocked: body.sharingBlocked, unapprovedMode: body.unapprovedMode, unapprovedExpiresAt: body.unapprovedExpiresAt ?? null }, admin.id);
      if (!saved) return fail(404, 'not_found', t('share.admin.err.notFound'));
    }
    const revoked = body.revokeLinks ? await revokeAllShareLinks(id) : 0;
    return ok({ saved: true, revoked });
  } catch (error) {
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('share.err.migration'));
    return unexpected(error, '/api/manage/accounts/[id]/sharing');
  }
}
