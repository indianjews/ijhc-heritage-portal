import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import { MAX_CHECKSUMS, SHA256 } from '@/lib/files/own-duplicates';
import { findOwnDuplicates } from '@/lib/items/duplicate-queries';
import { clientKey, rateLimit } from '@/lib/rate-limit';
import { getCurrentProfile } from '@/lib/supabase/server';

/**
 * POST /api/uploads/own-duplicates `{ checksums: [...] }` — before anything is
 * uploaded (24.12.2026): which of these files the signed-in person already
 * has in the archive, among their OWN live records (src/lib/files/own-duplicates.ts).
 * Answers only their own item ids, each with where they may open it. Signed
 * out: 401, and the upload screens simply skip the check — an anonymous visitor
 * can never ask whether the archive holds a file.
 */
const Body = z.object({ checksums: z.array(z.string().regex(SHA256)).min(1).max(MAX_CHECKSUMS) }).strict();

export async function POST(request: NextRequest) {
  const { t } = await getMessages();
  try {
    const profile = await getCurrentProfile();
    if (!profile) return fail(401, 'unauthenticated', t('owndup.err.signIn'));
    const limit = rateLimit(`own-duplicates:${profile.id}:${clientKey(request)}`, { limit: 60, windowMs: 10 * 60_000 });
    if (!limit.allowed) return fail(429, 'rate_limited', t('err.tooManySubmissions', { seconds: limit.retryAfterSeconds }));
    const parsed = Body.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const matches = await findOwnDuplicates(parsed.data.checksums, profile);
    return ok({ matches }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return unexpected(error, '/api/uploads/own-duplicates');
  }
}
