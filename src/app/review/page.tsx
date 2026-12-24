import { ReviewQueue } from '@/components/review-queue';
import { canEditRecord } from '@/lib/items/edit-permission';
import { listReviewDrafts } from '@/lib/items/queries';
import Link from 'next/link';
import { Clock, Copy, CopyCheck } from 'lucide-react';
import { countPendingEnrichments, listFilePairs } from '@/lib/duplicates/queries';
import { duplicateMarks } from '@/lib/duplicates/file-pairs';
import type { Metadata } from 'next';
import { FilePreview } from '@/components/file-preview';
import { EmptyState, StatusPill, buttonClass } from '@/components/primitives';
import { Reveal } from '@/components/reveal';
import { AwaitingApproval } from '@/components/awaiting-approval';
import { awaitingBackgroundReading, readingLabelKey, readingState, waitingDays } from '@/lib/items/review-order';
import { listReviewQueue, listUncataloguedPublished } from '@/lib/items/queries';
import { getCurrentProfile, getCurrentVolunteer } from '@/lib/supabase/server';
import { type AiAnalysis, type Item, type ItemFile } from '@/lib/types';
import { formatDate } from '@/lib/utils';
import { getMessages } from '@/lib/i18n';
import { categoryKey } from '@/lib/i18n/labels';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getMessages();
  return { title: t('queue.title') };
}

// The queue changes as reviewers work through it, so never serve it from cache.
export const dynamic = 'force-dynamic';

/**
 * Reachable only with a volunteer session: middleware redirects, and RLS
 * returns an empty set even if that were bypassed.
 */
export default async function ReviewPage() {
  const { t } = await getMessages();
  // RLS would return an empty set for a pending account, and an empty queue
  // renders as "everything is reviewed" — true of the rows it can see, and
  // completely the wrong thing to tell them.
  const volunteer = await getCurrentVolunteer();
  if (!volunteer) {
    const profile = await getCurrentProfile();
    if (profile) return <AwaitingApproval email={profile.email} />;
  }

  const [queue, uncatalogued, drafts] = await Promise.all([listReviewQueue(), volunteer ? listUncataloguedPublished() : [], volunteer ? listReviewDrafts() : []]);
  // Records still waiting for their background reading stay off the queue
  // until it finishes or fails (0044); the banner says how many and where to look.
  const items = queue.filter((item) => !awaitingBackgroundReading(item));
  const awaiting = queue.length - items.length;
  const duplicates = volunteer ? await countPendingEnrichments() : 0;
  // Identical files (24.12.2026): each card whose record shares a file with another live record gets a badge.
  const filePairs = volunteer ? await listFilePairs({ itemIds: items.map((item) => item.id) }) : [];
  const duplicateFiles = Object.fromEntries(duplicateMarks(filePairs));


  return (
    <div className="mx-auto max-w-6xl px-6 pt-8 pb-14 sm:pt-12 sm:pb-16">
      <header className="mb-9 max-w-2xl">
        <p className="eyebrow animate-rise">{t('queue.volunteersOnly')}</p>
        <h1 className="animate-rise mt-3 font-display text-3xl leading-tight sm:text-5xl">
          {t('queue.title')}
        </h1>
        <p
          className="animate-rise mt-4 leading-relaxed text-muted sm:text-lg"
          style={{ '--reveal-delay': '90ms' } as React.CSSProperties}
        >
          {t('queue.intro')}
        </p>
        {volunteer && (
          <div className="mt-6 flex flex-wrap gap-3">
            <Link href="/review/bulk-upload" className={buttonClass('primary')}>
              {t('bulk.openFromQueue')}
            </Link>
            <Link href="/review/corrections" className={buttonClass('quiet')}>
              {t('nav.corrections')}
            </Link>
            <Link href="/review/upload-status" className={buttonClass('quiet')}>
              {t('nav.uploadStatus')}
            </Link>
            <Link href="/archive-upload#drive-import" className={buttonClass('quiet')}>
              {t('gdrive.open')}
            </Link>
          </div>
        )}
      </header>

      {duplicates > 0 && (
        <div role="status" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-rule border-s-4 border-s-primary-strong bg-primary-wash px-5 py-4">
          <CopyCheck size={20} className="shrink-0 text-primary-strong" aria-hidden />
          <p className="min-w-0 flex-1">
            {t('dup.banner', { count: duplicates })}{' '}
            <Link href="/review/duplicates" className="font-medium text-primary-strong underline underline-offset-2">{t('dup.bannerLink')}</Link>
          </p>
        </div>
      )}
      {filePairs.length > 0 && (
        <div role="status" data-file-duplicates-banner className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-rule border-s-4 border-s-primary-strong bg-primary-wash px-5 py-4">
          <Copy size={20} className="shrink-0 text-primary-strong" aria-hidden />
          <p className="min-w-0 flex-1">
            {t('dup.files.banner', { count: filePairs.length })}{' '}
            <Link href="/review/duplicates#dup-files" className="font-medium text-primary-strong underline underline-offset-2">{t('dup.files.bannerLink')}</Link>
          </p>
        </div>
      )}
      {awaiting > 0 && (
        <div role="status" className="mb-8 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-rule border-s-4 border-s-primary-strong bg-primary-wash px-5 py-4">
          <Clock size={20} className="shrink-0 text-primary-strong" aria-hidden />
          <p className="min-w-0 flex-1">
            {t('queue.awaitingAi', { count: awaiting })}{' '}
            <Link href="/review/upload-status" className="font-medium text-primary-strong underline underline-offset-2">
              {t('queue.awaitingAiLink')}
            </Link>
          </p>
        </div>
      )}

      <section className="mb-8 rounded-2xl border border-rule bg-paper-2 p-5">
        <h2 className="font-display text-2xl">{t('review3.myDrafts')}</h2>
        {drafts.length ? <ul className="mt-3 divide-y divide-rule">{drafts.map(draft => <li key={draft.item_id}><Link className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-3 focus-visible:outline-2" href={'/review/' + draft.item_id}><span dir="auto">{draft.items.title}</span><time className="text-sm text-muted" dateTime={draft.updated_at}>{formatDate(draft.updated_at)}</time></Link></li>)}</ul> : <p className="mt-3 text-muted">{t('review3.noDrafts')}</p>}
      </section>
      {items.length === 0 ? <EmptyState title={t('queue.clear')} body={t('queue.emptyBody')} action={{ href: '/portal', label: t('queue.openPortal') }} /> : <ReviewQueue items={items} duplicateFiles={duplicateFiles} />}
      {uncatalogued.length > 0 && <section className="mt-10 border-t border-rule pt-6">
        <h2 className="mb-4 font-display text-2xl">{t('queue.uncatalogued')}</h2>
        <QueueGrid items={uncatalogued.filter(item => canEditRecord(volunteer, item))} />
      </section>}
    </div>
  );
}

type QueueItem = Item & { file: ItemFile | null; analysis: AiAnalysis | null };

async function QueueGrid({ items }: { items: QueueItem[] }) {
  const { t } = await getMessages();
  return (
    <ul className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((item, index) => (
        <Reveal as="li" key={item.id} delay={Math.min(index, 8) * 60}>
          <Link
            href={`/review/${item.id}`}
            className="card card-interactive group block h-full overflow-hidden focus-visible:outline-offset-4"
          >
            <div className="aspect-[4/3] overflow-hidden bg-paper-2">
              <div className="h-full w-full transition-transform duration-[600ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.04]">
                <FilePreview file={item.file} alt={item.title} still />
              </div>
            </div>
            <div className="space-y-2.5 p-5">
              <div className="flex items-center justify-between gap-2">
                <StatusPill status={item.status} />
                <span className="eyebrow">{t(categoryKey(item.category))}</span>
              </div>
              <h2 className="font-display text-xl leading-snug transition-colors group-hover:text-accent">
                {item.title}
              </h2>
              {readingState(item) !== 'ready' && <p className="text-caution">
                {t(readingLabelKey(readingState(item)))}
              </p>}
              {item.analysis?.summary && (
                <p className="machine line-clamp-2 text-muted">{item.analysis.summary}</p>
              )}
              {/* The clause, not the verdict. "a festival in Cusco, Peru" is
                  something a content expert can agree or disagree with at a glance. */}
              {item.analysis?.off_topic && item.analysis.off_topic_reason && (
                <p className="machine text-caution">{item.analysis.off_topic_reason}</p>
              )}
              <p className="machine text-muted">
                {formatDate(item.created_at)} · {t('queue.waitingDays', { count: waitingDays(item.created_at) })}
                {item.analysis?.provider === 'mock' && ` · ${t('queue.simulated')}`}
              </p>
            </div>
          </Link>
        </Reveal>
      ))}
    </ul>
  );
}
