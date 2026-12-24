import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { DraftsList } from '@/components/staging/drafts-list';
import { getMessages } from '@/lib/i18n';
import { MY_DRAFTS } from '@/lib/staging/client';
import { getCurrentProfile, getCurrentVolunteer } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getMessages();
  return { title: t('staging.draftsPage.title') };
}

/**
 * "Draft uploads": every staging draft in the archive, for content experts
 * and administrators. A non-expert with Collection Upload permission is sent
 * to their own drafts in My Space (0058); the proxy has already refused anyone
 * without permission, and GET /api/staging/drafts answers only their own.
 */
export default async function DraftUploadsPage() {
  const staff = await getCurrentVolunteer();
  if (!staff) {
    const profile = await getCurrentProfile();
    redirect(profile ? MY_DRAFTS : '/login?next=/archive-upload/drafts');
  }
  const { t } = await getMessages();
  return (
    <div className="mx-auto max-w-4xl px-4 pt-8 pb-14 sm:px-6 sm:pt-12 sm:pb-16">
      <h1 className="mb-6 font-display text-3xl leading-tight sm:text-4xl">{t('staging.draftsPage.title')}</h1>
      <DraftsList scope="staff" />
    </div>
  );
}
