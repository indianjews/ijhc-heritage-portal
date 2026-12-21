import 'server-only';
import { fail } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import { getCurrentProfile, getCurrentVolunteer } from '@/lib/supabase/server';

/**
 * Drive import is for content experts and administrators only (role
 * `volunteer` or `admin`): not signed in → 401, any other account (pending,
 * even inside an archive-upload window) → 403. The page and RLS ask again.
 */
export async function driveImporter() {
  const expert = await getCurrentVolunteer();
  if (expert) return { expert, denied: null };
  const { t } = await getMessages();
  const signedIn = await getCurrentProfile().catch(() => null);
  return { expert: null, denied: fail(signedIn ? 403 : 401, signedIn ? 'forbidden' : 'unauthenticated', t('gdrive.err.forbidden')) };
}
