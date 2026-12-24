import type { NextRequest } from 'next/server';
import { fail, ok, unexpected } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import { searchArchiveImages } from '@/lib/my-space/banner-server';
import { clientKey, rateLimit } from '@/lib/rate-limit';
import { getCurrentProfile } from '@/lib/supabase/server';

/**
 * GET /api/my-space/banner-images?q= — photographs of the public archive for
 * the My Space banner picker (0055): published items only, with a picture,
 * matching the words in every stored language (the record, its translations,
 * its tags and their translated labels), titles in the reader's language.
 * Signed in only (401); at most 24; fewer than two characters answers nothing.
 */
export async function GET(request: NextRequest) {
  const { t, language } = await getMessages();
  try {
    const profile = await getCurrentProfile();
    if (!profile) return fail(401, 'unauthenticated', t('banner.err.signIn'));
    const limit = rateLimit(`banner-images:${profile.id}:${clientKey(request)}`, { limit: 120, windowMs: 10 * 60_000 });
    if (!limit.allowed) return fail(429, 'rate_limited', t('err.tooManySubmissions', { seconds: limit.retryAfterSeconds }));
    const q = (request.nextUrl.searchParams.get('q') ?? '').slice(0, 100);
    return ok({ results: await searchArchiveImages(q, 24, language.code) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return unexpected(error, '/api/my-space/banner-images');
  }
}
