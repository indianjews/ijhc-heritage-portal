import type { Metadata } from 'next';
import Link from 'next/link';
import { PencilRuler } from 'lucide-react';
import { ArchiveUploadFlow } from '@/components/archive-upload-flow';
import { ArchiveNoAccess } from '@/components/archive-no-access';
import { getMessages } from '@/lib/i18n';
import { CONSENT_VERSION } from '@/lib/consent';
import { DRAFTS_PAGE, MY_DRAFTS } from '@/lib/staging/client';
import { getCurrentProfile } from '@/lib/supabase/server';
import { getArchiveUploader } from '@/lib/upload/archive-access-server';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getMessages();
  return { title: t('archive.title') };
}

/**
 * Archive upload. Four gates, as the decision of 26.11.2026 asks: the proxy
 * (session + can_archive_upload()), this render (the same database answer),
 * the upload route (again), and the database function itself.
 */
export default async function ArchiveUploadPage() {
  const uploader = await getArchiveUploader();
  if (!uploader) return <ArchiveNoAccess profile={await getCurrentProfile()} />;

  const { t } = await getMessages();
  return (
    <div className="mx-auto max-w-3xl px-4 pt-8 pb-14 sm:px-6 sm:pt-12 sm:pb-16">
      <header className="mb-8 max-w-2xl">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <h1 className="font-display text-3xl leading-tight sm:text-4xl">{t('archive.title')}</h1>
          {/* Staff: every draft in the archive. A permitted uploader finds their own in My Space. */}
          <Link href={uploader.access === 'expert' ? DRAFTS_PAGE : MY_DRAFTS} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium underline underline-offset-2" data-drafts-link>
            <PencilRuler size={16} aria-hidden />{t(uploader.access === 'expert' ? 'nav.draftUploads' : 'staging.drafts.mineLink')}
          </Link>
        </div>
        {uploader.access === 'window' && (
          <p className="mt-3 rounded-lg border-s-[3px] border-accent bg-accent-wash px-4 py-2 text-sm">
            {t('archive.windowNote', { until: uploader.profile.archive_upload_until ?? '' })}
          </p>
        )}
      </header>
      <ArchiveUploadFlow consentVersion={CONSENT_VERSION} expert={uploader.access === 'expert'} admin={uploader.profile.role === 'admin'} />
    </div>
  );
}
