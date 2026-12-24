import type { NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import { NO_IMAGE, resolveBanner } from '@/lib/my-space/banner';
import { listBannerImages, saveBannerChoice } from '@/lib/my-space/banner-server';
import { clientKey, rateLimit } from '@/lib/rate-limit';
import { getCurrentProfile } from '@/lib/supabase/server';

/**
 * PATCH /api/my-space/banner `{ image: null | "none" | "<file>" }` — the
 * signed-in person's own My Space banner (0054). null = automatic, "none" =
 * no photograph, else a file that is in public/images/ right now. Anything
 * path-like or unknown is 400; signed out 401; before 0054, 503.
 */
const Body = z.object({ image: z.string().max(128).nullable() }).strict();

export async function PATCH(request: NextRequest) {
  const { t } = await getMessages();
  try {
    const profile = await getCurrentProfile();
    if (!profile) return fail(401, 'unauthenticated', t('banner.err.signIn'));
    const limit = rateLimit(`banner:${profile.id}:${clientKey(request)}`, { limit: 30, windowMs: 10 * 60_000 });
    if (!limit.allowed) return fail(429, 'rate_limited', t('err.tooManySubmissions', { seconds: limit.retryAfterSeconds }));

    const parsed = Body.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const { image } = parsed.data;
    if (image !== null && /\.\.|[/\\]/.test(image)) return fail(400, 'invalid_image', t('banner.err.invalid'));

    const pool = await listBannerImages();
    if (image !== null && image !== NO_IMAGE && !pool.some((entry) => entry.file === image)) {
      return fail(400, 'unknown_image', t('banner.err.unknown'));
    }

    const saved = await saveBannerChoice(profile.id, image);
    if (saved === 'migration_required') return fail(503, 'migration_required', t('banner.err.migration'));
    if (saved === 'not_found') return fail(404, 'not_found', t('banner.err.signIn'));
    revalidatePath('/my-space');
    return ok({ choice: image, display: resolveBanner(image, profile.id, pool) });
  } catch (error) {
    return unexpected(error, '/api/my-space/banner');
  }
}
