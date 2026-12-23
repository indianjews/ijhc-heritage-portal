import Link from 'next/link';
import { CloudDownload, Download } from 'lucide-react';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AwaitingApproval } from '@/components/awaiting-approval';
import { BatchControls } from '@/components/batch-controls';
import { CancelBatchDialog } from '@/components/cancel-batch-dialog';
import { RetryAiButton } from '@/components/retry-ai-button';
import { AttributionEditor } from '@/components/attribution-editor';
import { ReadingBadge, readingKindKey, readingReasonKey } from '@/components/reading-status';
import { FocusedNotice } from '@/components/focused-notice';
import { readSpendToday } from '@/lib/ai/spend';
import { getMessages } from '@/lib/i18n';
import type { MessageKey } from '@/lib/i18n/messages';
import { readUploadStatus, type BatchProgress, type UploadStatus } from '@/lib/batches/queries';
import { isMigrationMissing } from '@/lib/batches/errors';
import { partitionBatches } from '@/lib/batches/progress';
import { queueSettings } from '@/lib/items/ai-queue-policy';
import { readLatestQueueRuns } from '@/lib/items/queue-runs';
import { queueHealth } from '@/lib/items/queue-health';
import { getCurrentProfile, getCurrentVolunteer } from '@/lib/supabase/server';
import { hourInWindow, isAnyHour, israelHour } from '@/lib/upload/batch-schedule';
import { cn } from '@/lib/utils';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getMessages();
  return { title: t('batches.title') };
}

export const dynamic = 'force-dynamic';

/**
 * /review/upload-status: how the background reading is getting on, batch by
 * batch, and the controls for each batch (0044).
 *
 * Content experts and administrators only — the proxy sends a signed-out
 * visitor to sign in, this page refuses a pending account (even one with an
 * archive-upload window), and RLS returns nothing to anyone else.
 */
const pad = (hour: number) => String(hour).padStart(2, '0');

export default async function UploadStatusPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const volunteer = await getCurrentVolunteer();
  if (!volunteer) {
    const profile = await getCurrentProfile();
    if (profile) return <AwaitingApproval email={profile.email} />;
    redirect('/login');
  }
  const { t, language } = await getMessages();

  let status: UploadStatus | null = null;
  let migrationMissing = false;
  try {
    status = await readUploadStatus();
  } catch (error) {
    if (!isMigrationMissing(error)) throw error;
    migrationMissing = true;
  }

  const settings = queueSettings();
  const isAdmin = volunteer!.role === 'admin';
  const [spend, runs] = await Promise.all([readSpendToday(), readLatestQueueRuns().catch(() => null)]);
  const query = await searchParams;
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const cancelled = first(query.cancelled);
  const retried = first(query.retried);
  const driveStarted = first(query.driveStarted);
  const hour = israelHour();
  // Finished batches older than 3 days fold away below the main list (partitionBatches).
  const { activeOrRecent, olderCompleted } = partitionBatches(status?.batches ?? []);
  const when = (iso: string) => new Date(iso).toLocaleString(language.code, { timeZone: 'Asia/Jerusalem', dateStyle: 'medium', timeStyle: 'short' });

  return (
    <div className="mx-auto max-w-5xl px-6 pt-8 pb-14 sm:pt-12">
      <p className="eyebrow">{t('queue.volunteersOnly')}</p>
      <h1 className="mt-3 font-display text-3xl leading-tight sm:text-5xl">{t('batches.title')}</h1>
      <p className="mt-4 max-w-3xl leading-relaxed text-muted">{t('batches.intro')}</p>
      <p className="mt-3 max-w-3xl text-sm leading-relaxed">
        {t('batches.schedule', {
          perRun: settings.perRun,
          daily: Math.max(0, settings.dailyBudget - settings.reserve),
        })}
      </p>
      {/* Is the 10-minute run arriving at all (0048)? Before 0048, nothing is said. */}
      {runs && (() => {
        const health = queueHealth(runs.external?.ranAt);
        const fallback = runs.fallback ? when(runs.fallback.ranAt) : null;
        if (health === 'ok') {
          return <p className="mt-3 max-w-3xl text-sm text-muted">{t('runs.last', { time: when(runs.external!.ranAt) })}</p>;
        }
        return (
          <p role="status" className="mt-3 max-w-3xl rounded-lg border-s-4 border-caution bg-accent-wash px-4 py-3 text-sm">
            {health === 'never' ? t('runs.never') : t('runs.stale', { time: when(runs.external!.ranAt) })}
            {fallback && <> {t('runs.fallback', { time: fallback })}</>}
          </p>
        );
      })()}
      <p className="mt-4 flex flex-wrap gap-x-6">
        <Link href="/review" className="inline-flex min-h-11 items-center underline underline-offset-2">{t('batches.backToQueue')}</Link>
        <Link href="/archive-upload#drive-import" className="inline-flex min-h-11 items-center underline underline-offset-2">{t('gdrive.open')}</Link>
      </p>

      {driveStarted && (
        <FocusedNotice className="mt-6 rounded-lg border-s-4 border-sage bg-sage-wash px-4 py-3">
          {t('gdrive.started', { count: Number(driveStarted) || 0 })}
        </FocusedNotice>
      )}

      {retried && (
        <FocusedNotice className="mt-6 rounded-lg border-s-4 border-sage bg-sage-wash px-4 py-3">
          {t('retryAi.done', { count: Number(retried) || 0 })}
        </FocusedNotice>
      )}
      {cancelled && (
        <FocusedNotice className="mt-6 rounded-lg border-s-4 border-sage bg-sage-wash px-4 py-3">
          {t('batches.cancel.done', { name: cancelled, deleted: Number(first(query.deleted) ?? 0), kept: Number(first(query.kept) ?? 0) })}
        </FocusedNotice>
      )}

      {/* Today's AI spend (0045): the amounts for administrators; the stop for everyone. */}
      {spend.capped ? (
        <p role="status" className="mt-6 rounded-lg border-s-4 border-critical bg-critical/8 px-4 py-3 font-medium text-critical">
          {t('spend.capReached')}{isAdmin && <> <bdi dir="ltr">{t('spend.amount', { usd: spend.usd.toFixed(2), cap: spend.capUsd.toFixed(2) })}</bdi></>}
        </p>
      ) : isAdmin && (
        <p className="mt-6 text-sm">
          {spend.recorded
            ? <>{t('spend.today')} <bdi dir="ltr">{t('spend.amount', { usd: spend.usd.toFixed(2), cap: spend.capUsd.toFixed(2) })}</bdi></>
            : t('spend.notRecorded')}
        </p>
      )}

      {migrationMissing || !status ? (
        <p role="status" className="mt-8 rounded-lg border-s-4 border-caution bg-accent-wash px-4 py-3">{t('batches.migration')}</p>
      ) : (
        <>
          <section aria-labelledby="status-summary" className="mt-8">
            <h2 id="status-summary" className="font-display text-2xl">{t('batches.summary')}</h2>
            <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              {([['batches.count.waiting', status.totals.waiting], ['batches.count.done', status.totals.done], ['batches.count.failed', status.totals.failed]] as const).map(([label, value]) => (
                <div key={label} className="card p-4">
                  <dt className="text-sm text-muted">{t(label)}</dt>
                  <dd className={cn('mt-1 font-display text-3xl', label === 'batches.count.failed' && value > 0 && 'text-critical')}>{value}</dd>
                </div>
              ))}
            </dl>
            {status.unbatchedWaiting > 0 && <p className="mt-3 text-sm text-muted">{t('batches.unbatched', { count: status.unbatchedWaiting })}</p>}
          </section>

          <section aria-labelledby="status-batches" className="mt-10">
            <h2 id="status-batches" className="font-display text-2xl">{t('batches.heading')}</h2>
            {status.batches.length === 0 ? (
              <p className="mt-4 text-muted">{t('batches.none')}</p>
            ) : activeOrRecent.length === 0 ? (
              <p className="mt-4 text-muted">{t('batches.noRecent')}</p>
            ) : (
              <ul className="mt-4 space-y-6">
                {activeOrRecent.map((progress) => (
                  <li key={progress.batch.id}>
                    <BatchCard progress={progress} hour={hour} when={when} t={t} admin={isAdmin} />
                  </li>
                ))}
              </ul>
            )}

            {/* Finished more than 3 days ago, nothing waiting: folded away, not gone.
                Their items stay in /review until someone handles them. */}
            {olderCompleted.length > 0 && (
              <details className="mt-8 border-t border-rule pt-4">
                <summary className="min-h-11 cursor-pointer py-2 font-medium text-ink">
                  {t('batches.older', { count: olderCompleted.length })}
                </summary>
                <p className="mt-1 text-sm text-muted">
                  {t('batches.olderHint')}{' '}
                  <Link href="/review" className="inline-flex min-h-11 items-center font-medium text-accent-strong underline underline-offset-2">
                    {t('batches.olderReviewLink')}
                  </Link>
                </p>
                <ul className="mt-4 space-y-6">
                  {olderCompleted.map((progress) => (
                    <li key={progress.batch.id}>
                      <BatchCard progress={progress} hour={hour} when={when} t={t} admin={isAdmin} />
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function BatchCard({ progress, hour, when, t, admin = false }: {
  admin?: boolean;
  progress: BatchProgress;
  hour: number;
  when: (iso: string) => string;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
}) {
  const { batch } = progress;
  const anyHour = isAnyHour(batch.active_from_hour, batch.active_until_hour);
  const open = hourInWindow(batch.active_from_hour, batch.active_until_hour, hour);
  const percent = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  const headingId = `batch-${batch.id}`;
  const state = batch.is_paused
    ? t('batches.state.paused')
    : anyHour
      ? t('batches.state.anyHour')
      : t(open ? 'batches.state.open' : 'batches.state.closed', {
        from: `${pad(batch.active_from_hour!)}:00`, until: `${pad(batch.active_until_hour!)}:59`,
      });

  return (
    <article aria-labelledby={headingId} className={cn('card min-w-0 p-5 sm:p-6', batch.is_paused && 'border-s-4 border-s-caution')}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <h3 id={headingId} dir="auto" className="me-auto min-w-0 break-words font-display text-xl">{batch.name}</h3>
        {batch.source === 'google_drive' && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-control bg-paper px-3 py-1 text-sm font-medium text-ink">
            <CloudDownload size={14} aria-hidden />{t('gdrive.badge')}
          </span>
        )}
        <span className={cn('rounded-full px-3 py-1 text-sm', batch.is_paused ? 'bg-accent-wash text-caution' : 'bg-paper-2 text-muted')}>{state}</span>
      </div>
      {progress.driveImport && <DriveImportProgress batchId={batch.id} drive={progress.driveImport} t={t} />}
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
        <span>{t('batches.uploader')}: <bdi className="text-ink">{progress.uploader ?? t('batches.unknownUploader')}</bdi></span>
        <span>{t('batches.created')}: <time dateTime={batch.created_at}>{when(batch.created_at)}</time></span>
        <span>
          {t('batches.lastProcessed')}:{' '}
          {batch.last_processed_at ? <time dateTime={batch.last_processed_at}>{when(batch.last_processed_at)}</time> : t('batches.notYet')}
        </span>
      </p>

      <div className="mt-4">
        <p className="text-sm font-medium">{t('batches.progress', { done: progress.done, total: progress.total })}</p>
        {/* The sentence above is the accessible value; the bar repeats it visually. */}
        <div className="mt-1.5 h-3 w-full overflow-hidden rounded-full bg-paper-2" aria-hidden>
          <div className="h-full rounded-full bg-primary-strong" style={{ width: `${percent}%` }} />
        </div>
        <p className="mt-1.5 flex flex-wrap gap-x-4 text-sm">
          <span>{t('batches.count.waiting')}: {progress.waiting}</span>
          <span className={cn(progress.failed > 0 && 'font-medium text-critical')}>{t('batches.count.failed')}: {progress.failed}</span>
        </p>
        {/* Every failed reading of the batch back to the queue (0049). Counts only
            what it can requeue: a video-only failure has nothing to read. */}
        {progress.retryable > 1 && <RetryAiButton batchId={batch.id} count={progress.retryable} />}
      </div>

      {/* Whose account the batch's items belong to (0052); applied to every item. */}
      <div className="mt-4">
        <AttributionEditor endpoint={`/api/archive-batches/${batch.id}/attribution`} current={progress.attributed} scope="batch" />
      </div>

      <BatchControls batch={batch} />

      {/* Administrators only (the route and cancel_archive_batch() refuse anyone else). */}
      {admin && (
        <div className="mt-4">
          <CancelBatchDialog
            batch={{ id: batch.id, name: batch.name }}
            unpublished={progress.items.filter((item) => item.status !== 'accepted').length}
            published={progress.items.filter((item) => item.status === 'accepted').length}
          />
        </div>
      )}

      {progress.items.length > 0 && (
        <details className="mt-5 border-t border-rule pt-4">
          <summary className="min-h-11 cursor-pointer py-2 font-medium">{t('batches.items', { count: progress.items.length })}</summary>
          <ul className="mt-2 divide-y divide-rule">
            {progress.items.map((item) => (
              <li key={item.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2.5">
                {item.state === 'waiting' ? (
                  <span dir="auto" className="min-w-0 break-words">{item.title}</span>
                ) : (
                  <Link href={`/review/${item.id}`} dir="auto" className="min-w-0 break-words underline underline-offset-2">{item.title}</Link>
                )}
                {item.folderPath && <bdi dir="auto" className="machine break-all text-sm text-muted">{item.folderPath}</bdi>}
                {item.reading ? (
                  // Why there is no reading, in plain words: never the raw error or its
                  // code (those stay in /manage/problems for administrators).
                  <ReadingBadge kind={item.reading.kind} label={t(readingKindKey(item.reading.kind))} className="ms-auto" />
                ) : (
                  <span className={cn('ms-auto text-sm', item.state === 'failed' ? 'font-medium text-critical' : item.state === 'done' ? 'text-sage' : 'text-muted')}>
                    {t(`batches.item.${item.state}` as MessageKey)}
                  </span>
                )}
                {item.retryable && <RetryAiButton batchId={batch.id} item={{ id: item.id, title: item.title }} />}
                {item.reading && (
                  <p className="flex basis-full flex-wrap items-center gap-x-3 text-sm text-ink">
                    <span>{t(readingReasonKey(item.reading.reasonKey))}</span>
                    <Link href={`/review/${item.id}`} className="inline-flex min-h-11 items-center font-medium text-accent-strong underline underline-offset-2">
                      {t('aiStatus.openForReview')}<span className="sr-only">: {item.title}</span>
                    </Link>
                  </p>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}

/**
 * A Drive import's own progress, before the AI reading: how many files were
 * copied in, failed, or are still to copy, and the report of every file left
 * out or failed (path, name, reason) as CSV.
 */
function DriveImportProgress({ batchId, drive, t }: {
  batchId: string;
  drive: NonNullable<BatchProgress['driveImport']>;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
}) {
  const missing = drive.skipped + drive.failed;
  return (
    <div className="mt-3 rounded-lg border border-rule bg-paper-2 px-4 py-3">
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink">
        <span className="font-medium">{t('gdrive.progress', { imported: drive.imported, total: drive.total })}</span>
        {drive.waiting > 0 && <span>{t('gdrive.progressWaiting', { count: drive.waiting })}</span>}
        {drive.failed > 0 && <span className="font-medium text-critical">{t('gdrive.progressFailed', { count: drive.failed })}</span>}
        {drive.skipped > 0 && <span>{t('gdrive.progressSkipped', { count: drive.skipped })}</span>}
      </p>
      {missing > 0 && (
        <a href={`/api/import/gdrive/${batchId}/report`} download
          className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-full border border-control bg-paper px-4 font-medium text-ink hover:bg-surface">
          <Download size={16} aria-hidden />{t('gdrive.reportFailed')}
        </a>
      )}
    </div>
  );
}
