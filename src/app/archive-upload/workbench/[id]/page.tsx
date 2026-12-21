import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { AwaitingApproval } from '@/components/awaiting-approval';
import { StagingWorkbench } from '@/components/staging/workbench';
import { CONSENT_VERSION } from '@/lib/consent';
import { getMessages } from '@/lib/i18n';
import { getCurrentProfile, getCurrentVolunteer } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getMessages();
  return { title: t('staging.workbench.title') };
}

/**
 * The Advanced Upload workbench for one shared staging draft (0051). Content
 * experts and administrators only, as /api/staging/drafts: signed out → sign
 * in (the proxy first); a pending account — even one inside its
 * archive-upload window, which the proxy lets through to /archive-upload/* —
 * is told it awaits approval. The API and RLS refuse anyone else again.
 */
export default async function WorkbenchPage({ params }: { params: Promise<{ id: string }> }) {
  const volunteer = await getCurrentVolunteer();
  if (!volunteer) {
    const profile = await getCurrentProfile();
    if (profile) return <AwaitingApproval email={profile.email} />;
    redirect('/login');
  }
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  return <StagingWorkbench draftId={id} consentVersion={CONSENT_VERSION} />;
}
