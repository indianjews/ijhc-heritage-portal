import type { NextRequest } from 'next/server';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { isMigrationMissing } from '@/lib/batches/errors';
import { getMessages } from '@/lib/i18n';
import { clientKey, rateLimit } from '@/lib/rate-limit';
import { canCreateShareLinks, canShareUnapprovedItems, isPublished, itemOwnerOf } from '@/lib/sharing/engine';
import { CreateShareBody } from '@/lib/sharing/schema';
import { createShareLink, loadMySharing, readItemsForSharing, withPreviews } from '@/lib/sharing/server';
import { getCurrentProfile } from '@/lib/supabase/server';

/**
 * GET /api/my-shares — the signed-in person's sharing permissions and their
 * links (active and revoked). POST — a new link: one item, a selection
 * (1–200, every one theirs) or tags (1–20, AND or OR). Any registered
 * account may share, contributors' pending accounts included, unless an
 * administrator blocked its sharing (403); a link of nothing but pending items
 * needs the administrators' permission (403), so no empty link is made by
 * mistake. The token is 32 random bytes.
 */
export async function GET() {
  const { t } = await getMessages();
  try {
    const profile = await getCurrentProfile();
    if (!profile) return fail(401, 'unauthenticated', t('share.err.signIn'));
    const sharing = await loadMySharing(profile);
    if (!sharing.available) return fail(503, 'migration_required', t('share.err.migration'));
    const { canShare, sharingBlocked, canShareUnapproved, unapprovedSharingMode, unapprovedSharingExpiresAt, links } = sharing;
    return ok({ canShare, sharingBlocked, canShareUnapproved, unapprovedSharingMode, unapprovedSharingExpiresAt, links }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('share.err.migration'));
    return unexpected(error, '/api/my-shares');
  }
}

export async function POST(request: NextRequest) {
  const { t } = await getMessages();
  try {
    const profile = await getCurrentProfile();
    if (!profile) return fail(401, 'unauthenticated', t('share.err.signIn'));
    if (!canCreateShareLinks(profile)) return fail(403, 'sharing_blocked', t('share.err.blocked'));
    const limit = rateLimit(`my-shares:${profile.id}:${clientKey(request)}`, { limit: 30, windowMs: 10 * 60_000 });
    if (!limit.allowed) return fail(429, 'rate_limited', t('err.tooManySubmissions', { seconds: limit.retryAfterSeconds }));
    const parsed = CreateShareBody.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const body = parsed.data;

    if (body.mode === 'tags') {
      const link = await createShareLink({ ownerId: profile.id, title: body.title, mode: 'tags', tagFilters: body.tagFilters, tagMatchMode: body.tagMatchMode });
      const [shown] = await withPreviews([link], profile);
      return ok(shown, { status: 201 });
    }

    const ids = body.mode === 'single' ? [body.itemId] : body.itemIds;
    const items = await readItemsForSharing(ids);
    const byId = new Map(items.map((item) => [item.id, item]));
    if (ids.some((id) => !byId.has(id) || byId.get(id)!.deleted_at)) return fail(404, 'not_found', t('share.err.notFound'));
    if (ids.some((id) => itemOwnerOf(byId.get(id)!) !== profile.id)) return fail(403, 'not_yours', t('share.err.notYours'));
    const unapproved = canShareUnapprovedItems(profile, new Date());
    const visible = ids.filter((id) => { const item = byId.get(id)!; return isPublished(item) || (item.status === 'pending' && unapproved); });
    if (!visible.length) {
      const anyPending = ids.some((id) => byId.get(id)!.status === 'pending');
      return anyPending
        ? fail(403, 'unapproved_needs_permission', t('share.err.unapproved'))
        : fail(422, 'nothing_shareable', t('share.err.nothing'));
    }
    const link = await createShareLink({ ownerId: profile.id, title: body.title, mode: body.mode, itemIds: ids });
    const [shown] = await withPreviews([link], profile);
    return ok({ ...shown, hiddenNow: ids.length - visible.length }, { status: 201 });
  } catch (error) {
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('share.err.migration'));
    return unexpected(error, '/api/my-shares');
  }
}
