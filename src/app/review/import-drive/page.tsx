import { redirect } from 'next/navigation';
import { AwaitingApproval } from '@/components/awaiting-approval';
import { getCurrentProfile, getCurrentVolunteer } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/**
 * The Google Drive import moved into /archive-upload (one archive upload
 * screen, the Drive folder at the top). This address stays so old links keep
 * working, and keeps its guard: experts and administrators go on to
 * /archive-upload#drive-import; a pending account is told it awaits approval;
 * anyone signed out is sent to sign in (the proxy does so first).
 */
export default async function ImportDriveRedirect() {
  const volunteer = await getCurrentVolunteer();
  if (!volunteer) {
    const profile = await getCurrentProfile();
    if (profile) return <AwaitingApproval email={profile.email} />;
    redirect('/login');
  }
  redirect('/archive-upload#drive-import');
}
