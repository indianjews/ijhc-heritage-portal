import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { ArchiveNoAccess } from '@/components/archive-no-access';
import { StagingWorkbench } from '@/components/staging/workbench';
import { CONSENT_VERSION } from '@/lib/consent';
import { getMessages } from '@/lib/i18n';
import { mayUseDraft } from '@/lib/staging/guard';
import { draftCreator } from '@/lib/staging/server';
import { getCurrentProfile, getCurrentVolunteer } from '@/lib/supabase/server';
import { getArchiveUploader } from '@/lib/upload/archive-access-server';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getMessages();
  return { title: t('staging.workbench.title') };
}

/**
 * The Advanced Upload workbench for one staging draft. Experts and
 * administrators: any draft. A non-expert with Collection Upload permission
 * now (0043 window): only a draft they created (0058) — anyone else's is "not
 * found", exactly like one that does not exist. The proxy has already refused
 * accounts without permission; the routes and RLS ask again.
 */
export default async function WorkbenchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const staff = await getCurrentVolunteer();
  if (!staff) {
    const profile = await getCurrentProfile();
    if (!profile) redirect(`/login?next=/archive-upload/workbench/${encodeURIComponent(id)}`);
    const uploader = await getArchiveUploader().catch(() => null);
    if (!uploader) return <ArchiveNoAccess profile={profile} />;
  }
  if (!z.string().uuid().safeParse(id).success) notFound();
  if (!staff) {
    const creator = await draftCreator(id).catch(() => null);
    const profile = await getCurrentProfile();
    if (!creator || !profile || !mayUseDraft({ id: profile.id, staff: false }, creator)) notFound();
  }
  return <StagingWorkbench draftId={id} consentVersion={CONSENT_VERSION} staff={Boolean(staff)} />;
}
