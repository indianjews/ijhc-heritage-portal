import 'server-only';
import { z } from 'zod';
import { fail } from '@/lib/api';
import { getCurrentProfile, getCurrentVolunteer } from '@/lib/supabase/server';
import type { MessageKey } from '@/lib/i18n/messages';
import type { Profile } from '@/lib/types';

/**
 * Every /api/duplicates/[id]/* route: content experts and administrators only
 * (here, in RLS on duplicate_enrichments, and on the page). Not signed in: 401.
 * Signed in but pending — with or without an archive-upload window: 403.
 */
export async function expertFor(
  params: Promise<{ id: string }>,
  t: (key: MessageKey, vars?: Record<string, string | number>) => string,
): Promise<{ expert: Profile; id: string } | { refusal: Response }> {
  const expert = await getCurrentVolunteer();
  if (!expert) {
    const signedIn = await getCurrentProfile().catch(() => null);
    return { refusal: fail(signedIn ? 403 : 401, signedIn ? 'forbidden' : 'unauthenticated', t('dup.err.forbidden')) };
  }
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) return { refusal: fail(404, 'not_found', t('dup.err.notFound')) };
  return { expert, id };
}
