import { NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getMessages } from '@/lib/i18n';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { reviewGuard } from '@/lib/items/review-guard';
import { getCurrentVolunteer } from '@/lib/supabase/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { clientKey, rateLimit } from '@/lib/rate-limit';
import { ThumbnailClaimBody, posterUrl, wantsThumbnail } from '@/lib/files/thumbnails';
import { checkStoredThumbnail, grantedThumbnail, removeThumbnails } from '@/lib/files/thumbnails-server';
import { isMigrationMissing } from '@/lib/batches/errors';

/**
 * POST /api/items/[id]/thumbnail — attach a poster to one of a record's video
 * or PDF files (0056), from /review/[id]'s "Generate preview".
 *
 * Content experts and administrators only, and only for a record they may edit
 * (`reviewGuard`: an approved expert, the record exists, canEditRecord). The
 * poster must come from /api/uploads/thumbnail (its grant) and is read back:
 * a JPEG or WebP of at most 500 KB, or it is deleted and refused. A poster it
 * replaces is removed from storage. 503 before 0056 is applied.
 */
const Body = z.object({ fileId: z.uuid(), thumbnail: ThumbnailClaimBody }).strict();

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { t } = await getMessages();
  try {
    const expert = await getCurrentVolunteer();
    if (!expert) return fail(401, 'unauthenticated', t('review3.signIn'));
    const { id } = await context.params;
    if (!z.uuid().safeParse(id).success) return fail(404, 'not_found', t('review3.missing'));
    const denied = await reviewGuard(id);
    if (denied) return denied;
    const limit = rateLimit(`thumbnail:${expert.id}:${clientKey(request)}`, { limit: 60, windowMs: 10 * 60_000 });
    if (!limit.allowed) return fail(429, 'rate_limited', t('err.tooManySubmissions', { seconds: limit.retryAfterSeconds }));

    const parsed = Body.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const path = grantedThumbnail(parsed.data.thumbnail);
    if (!path) return fail(403, 'forbidden', t('err.oneUploadNotOurs'));

    const admin = createAdminSupabase();
    const { data: file, error } = await admin.from('item_files').select('*').eq('id', parsed.data.fileId).eq('item_id', id).maybeSingle();
    if (error) throw error;
    if (!file) { await removeThumbnails([path]); return fail(404, 'not_found', t('err.fileNotFound')); }
    if (!wantsThumbnail(file.mime_type as string)) { await removeThumbnails([path]); return fail(400, 'not_video_or_pdf', t('thumb.err.kind')); }
    if (!(await checkStoredThumbnail(path))) return fail(415, 'invalid_thumbnail', t('thumb.err.invalid'));

    const { error: updateError } = await admin.from('item_files').update({ thumbnail_path: path }).eq('id', parsed.data.fileId).eq('item_id', id);
    if (updateError) {
      await removeThumbnails([path]);
      if (isMigrationMissing(updateError)) return fail(503, 'migration_required', t('thumb.err.migration'));
      throw updateError;
    }
    const previous = (file as { thumbnail_path?: string | null }).thumbnail_path;
    if (previous && previous !== path) await removeThumbnails([previous]);

    revalidatePath('/review'); revalidatePath(`/review/${id}`); revalidatePath('/portal'); revalidatePath('/');
    return ok({ fileId: parsed.data.fileId, poster: `${posterUrl(parsed.data.fileId)}&v=${Date.now()}` });
  } catch (error) {
    return unexpected(error, '/api/items/[id]/thumbnail');
  }
}
