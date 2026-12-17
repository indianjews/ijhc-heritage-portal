import 'server-only';
import { clientKey, rateLimit } from '@/lib/rate-limit';
import { getCurrentProfile } from '@/lib/supabase/server';
import { getArchiveUploader } from '@/lib/upload/archive-access-server';

/**
 * How often one caller may mint upload tokens (/api/uploads/sign).
 *
 * The limit was one for everybody: 12 a minute per IP address — written
 * against a script on an anonymous page, and it stopped an expert's archive
 * upload every 12 files (17.12.2026: 28 files took three clicks). Now:
 *
 *   content expert, administrator, or a pending account inside its
 *   archive-upload window          → 300 per 10 minutes, per person
 *   everyone else (anonymous, pending without a window)
 *                                   → 12 a minute per IP address, as before
 *                                     (and under the same key as before)
 *
 * In memory and per instance, as the limiter has always been.
 */
export const TRUSTED_SIGN_LIMIT = { limit: 300, windowMs: 10 * 60_000 } as const;

export async function signLimit(request: Request): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const profile = await getCurrentProfile().catch(() => null);
  let trusted = profile?.role === 'volunteer' || profile?.role === 'admin';
  if (!trusted && profile?.role === 'pending') {
    trusted = (await getArchiveUploader().catch(() => null))?.access === 'window';
  }
  if (trusted && profile) return rateLimit(`sign:user:${profile.id}`, TRUSTED_SIGN_LIMIT);
  return rateLimit(clientKey(request));
}
