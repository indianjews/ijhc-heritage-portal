import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AwaitingApproval } from '@/components/awaiting-approval';
import { DriveImportFlow } from '@/components/drive-import-flow';
import { CONSENT_VERSION } from '@/lib/consent';
import { getMessages } from '@/lib/i18n';
import { getCurrentProfile, getCurrentVolunteer } from '@/lib/supabase/server';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getMessages();
  return { title: t('gdrive.title') };
}

export const dynamic = 'force-dynamic';

/**
 * /review/import-drive: import a shared Google Drive folder in the background
 * (0050). Content experts and administrators only — the proxy sends a
 * signed-out visitor to sign in, this page refuses a pending account (even one
 * with an archive-upload window), and the API routes and RLS refuse again.
 */
export default async function ImportDrivePage() {
  const volunteer = await getCurrentVolunteer();
  if (!volunteer) {
    const profile = await getCurrentProfile();
    if (profile) return <AwaitingApproval email={profile.email} />;
    redirect('/login');
  }
  const { t } = await getMessages();
  return (
    <div className="mx-auto max-w-4xl px-6 pt-8 pb-14 sm:pt-12">
      <p className="eyebrow">{t('queue.volunteersOnly')}</p>
      <h1 className="mt-3 font-display text-3xl leading-tight sm:text-5xl">{t('gdrive.title')}</h1>
      <p className="mt-4 max-w-2xl leading-relaxed text-muted">{t('gdrive.intro')}</p>
      <DriveImportFlow consentVersion={CONSENT_VERSION} />
    </div>
  );
}
