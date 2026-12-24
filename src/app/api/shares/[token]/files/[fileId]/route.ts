import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { loadShare } from '@/lib/sharing/server';

/**
 * GET /api/shares/[token]/files/[fileId] — a file of a family share link
 * (0053), to anyone holding the link. Everything is decided again on every
 * request: the token, the link not revoked, its owner still allowed to share,
 * the file belonging to an item the link shows right now (a pending item only
 * while the owner's permission lasts). Then a 2-minute signed Storage URL.
 * Any "no" is the same 404, so nothing is learned from trying.
 */
const SIGNED_SECONDS = 120;
const PRIVATE = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' } as const;
const notFound = () => NextResponse.json({ ok: false, error: { code: 'not_found', message: 'Not found.' } }, { status: 404, headers: PRIVATE });

export async function GET(request: NextRequest, context: { params: Promise<{ token: string; fileId: string }> }) {
  try {
    const { token, fileId } = await context.params;
    if (!z.uuid().safeParse(fileId).success) return notFound();
    const share = await loadShare(token);
    const file = share?.fileIndex.get(fileId);
    if (!file) return notFound();
    // ?poster (0056): the video's or PDF's still, under the same link checks; 404 when there is none.
    const wantsPoster = request.nextUrl.searchParams.has('poster');
    if (wantsPoster && !file.thumbnailPath) return notFound();
    const path = wantsPoster ? file.thumbnailPath! : request.nextUrl.searchParams.has('rendition') && file.previewPath ? file.previewPath : file.storagePath;
    const { data, error } = await createAdminSupabase().storage.from('heritage').createSignedUrl(path, SIGNED_SECONDS);
    if (error || !data) return notFound();
    return NextResponse.redirect(data.signedUrl, { status: 302, headers: PRIVATE });
  } catch (error) {
    console.error('[shares] file', error);
    return notFound();
  }
}
