'use client';
import Link from 'next/link';
import { AlertOctagon, AlertTriangle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { FilePreview } from './file-preview';
import { ReadingBadge, readingKindKey, readingReasonKey } from './reading-status';
import { ReviewBulkTable } from './review-bulk-table';
import { DeletionRequestStrip } from './deletion-request';
import { useMessages } from '@/lib/i18n/provider';
import { categoryKey, communityKey } from '@/lib/i18n/labels';
import { readingLabelKey, readingState, waitingDays } from '@/lib/items/review-order';
import { NONE, filterQueue, queueOptions } from '@/lib/items/review-filter';
import { confidencePercent, queueSnippet, sourceParts } from '@/lib/items/queue-display';
import type { Community, ItemCategory, ReviewQueueItem } from '@/lib/types';

type QueueItem = ReviewQueueItem;
const button = 'min-h-11 rounded-full border border-rule-strong bg-paper px-5 focus-visible:outline-2 focus-visible:outline-offset-4 disabled:opacity-50';
export function ReviewQueue({ items }: { items: QueueItem[] }) {
  const t = useMessages();
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [selected, setSelected] = useState<string[]>([]);
  const [batch, setBatch] = useState<string[] | null>(null);
  const [done, setDone] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const [text, setText] = useState('');
  const [community, setCommunity] = useState('');
  const [category, setCategory] = useState('');
  // Items whose contributor asked for deletion (0052): first in the queue, and one click to see only them.
  const [deletionsOnly, setDeletionsOnly] = useState(false);
  const options = queueOptions(items);
  // A changed filter starts from page one with nothing selected, so an
  // approval can never include a card the expert can no longer see.
  function refine(apply: () => void) { apply(); setPage(0); setSelected([]); }
  useEffect(() => {
    // Storage can be unavailable in private browsers; the default remains usable.
    try { if (localStorage.getItem('ijhc.review.view') === 'list') queueMicrotask(() => setView('list')); } catch {}
  }, []);
  function changeView(next: 'grid' | 'list') { setView(next); try { localStorage.setItem('ijhc.review.view', next); } catch {} }
  const flaggedIds = new Set(items.filter(item => item.contributor_delete_requested).map(item => item.id));
  const matched = filterQueue(items, { text, community, category }, value => t(communityKey(value as Community)))
    .filter(item => !deletionsOnly || flaggedIds.has(item.id));
  const filtered = [...matched.filter(item => flaggedIds.has(item.id)), ...matched.filter(item => !flaggedIds.has(item.id))];
  const remaining = filtered.filter(item => !done.includes(item.id));
  const filtering = Boolean(text.trim() || community || category || deletionsOnly);
  const pageCount = Math.max(1, Math.ceil(remaining.length / 50));
  const currentPage = Math.min(page, pageCount - 1);
  const visible = remaining.slice(currentPage * 50, (currentPage + 1) * 50);
  // A flagged item is never selected for bulk approval: it is opened and decided on its own.
  const selectable = visible.filter(item => !flaggedIds.has(item.id));
  const allSelected = selectable.length > 0 && selectable.every(item => selected.includes(item.id));
  return <section className="min-w-0 space-y-5">
    <div role="search" aria-label={t('review3.filterLabel')}>
      <div className="grid min-w-0 gap-3 sm:grid-cols-[2fr_1fr_1fr]">
        <label className="block min-w-0"><span className="mb-1.5 block font-medium">{t('review3.filterText')}</span>
          <input type="search" dir="auto" value={text} onChange={e => refine(() => setText(e.target.value))} placeholder={t('review3.filterTextHint')}
            className="min-h-11 w-full min-w-0 rounded-lg border border-control bg-paper px-3 py-2 text-start focus-visible:outline-2 focus-visible:outline-accent-strong" /></label>
        <label className="block min-w-0"><span className="mb-1.5 block font-medium">{t('filters.community')}</span>
          <select value={community} onChange={e => refine(() => setCommunity(e.target.value))}
            className="min-h-11 w-full min-w-0 rounded-lg border border-control bg-paper px-3 py-2 focus-visible:outline-2 focus-visible:outline-accent-strong">
            <option value="">{t('filters.all')}</option>
            {options.communities.map(value => <option key={value} value={value}>{t(communityKey(value as Community))}</option>)}
          </select></label>
        {options.categories.length > 0 && <label className="block min-w-0"><span className="mb-1.5 block font-medium">{t('filters.category')}</span>
          <select value={category} onChange={e => refine(() => setCategory(e.target.value))}
            className="min-h-11 w-full min-w-0 rounded-lg border border-control bg-paper px-3 py-2 focus-visible:outline-2 focus-visible:outline-accent-strong">
            <option value="">{t('filters.all')}</option>
            {options.categories.map(value => <option key={value} value={value}>{t(categoryKey(value as ItemCategory))}</option>)}
            {options.uncategorised && <option value={NONE}>{t('review3.filterUncategorised')}</option>}
          </select></label>}
      </div>
      <p role="status" className="mt-2 text-sm text-muted">
        {filtering ? t('review3.filterShowing', { shown: remaining.length, total: items.filter(item => !done.includes(item.id)).length }) : null}
        {filtering && <button type="button" className="ms-3 inline-flex min-h-11 items-center underline underline-offset-2"
          onClick={() => refine(() => { setText(''); setCommunity(''); setCategory(''); setDeletionsOnly(false); })}>{t('filters.clear')}</button>}
      </p>
    </div>
    {flaggedIds.size > 0 && (
      <button type="button" aria-pressed={deletionsOnly} onClick={() => refine(() => setDeletionsOnly(!deletionsOnly))}
        className={`inline-flex min-h-11 items-center gap-2 rounded-full border-2 border-critical px-5 font-medium ${deletionsOnly ? 'bg-critical text-white' : 'bg-paper text-critical'}`}>
        <AlertOctagon size={16} aria-hidden />{t('del.filter', { count: flaggedIds.size })}
      </button>
    )}
    {filtering && !remaining.length && <p className="text-muted">{t('review3.filterNone')}</p>}
    <div className="flex flex-wrap items-center gap-3">
      <div role="group" aria-label={t('review3.view')} className="flex gap-2">
        <button type="button" className={button} aria-pressed={view === 'grid'} onClick={() => changeView('grid')}>{t('review3.grid')}</button>
        <button type="button" className={button} aria-pressed={view === 'list'} onClick={() => changeView('list')}>{t('review3.list')}</button>
      </div>
      <label className="flex min-h-11 cursor-pointer items-center gap-3"><input className="h-5 w-5 accent-[var(--color-accent-strong)]" type="checkbox" checked={allSelected} disabled={!selectable.length || Boolean(batch)} onChange={() => setSelected(allSelected ? [] : selectable.map(item => item.id))} />{t('review3.selectPage')}</label>
      <button type="button" className={button} disabled={!selected.length || Boolean(batch)} onClick={() => setBatch([...selected])}>{t('review3.approveSelected', { count: selected.length })}</button>
    </div>
    {batch && <ReviewBulkTable ids={batch} close={() => setBatch(null)} completed={ids => { setDone(previous => [...new Set([...previous, ...ids])]); setSelected(previous => previous.filter(id => !ids.includes(id))); }} />}
    <ul className={view === 'grid' ? 'grid gap-5 sm:grid-cols-2 lg:grid-cols-3' : 'space-y-3'}>{visible.map(item => <li key={item.id} className={`card min-w-0 overflow-hidden ${view === 'list' ? 'grid gap-3 p-4 sm:grid-cols-[7rem_1fr_auto]' : ''}`}>
      <div className={view === 'list' ? 'aspect-[4/3] w-28 overflow-hidden rounded-lg bg-paper-2' : 'aspect-[4/3] overflow-hidden bg-paper-2'}><FilePreview file={item.file} alt={item.title} still /></div>
      <div className={view === 'grid' ? 'space-y-2 p-4' : 'min-w-0 space-y-2'}>
        <Link href={`/review/${item.id}`} className="inline-flex min-h-11 items-center break-words font-display text-xl underline-offset-4 hover:underline focus-visible:outline-2">{item.title}</Link>
        <p className="text-sm text-muted">{item.community ? t(communityKey(item.community)) : t('review3.unassigned')} · {t(categoryKey(item.category))}</p>
        <p className="text-sm">
          {/* No reading: say why in plain words (reading-status.ts), never the raw error. */}
          {item.aiReading ? (
            <ReadingBadge kind={item.aiReading.kind} label={t(readingKindKey(item.aiReading.kind, true))} />
          ) : (
            <span className={readingState(item) === 'failed' ? 'inline-flex items-center gap-1 font-medium text-critical' : undefined}>
              {readingState(item) === 'failed' && <AlertTriangle size={14} aria-hidden />}
              {t(readingLabelKey(readingState(item)))}
            </span>
          )}
          {view === 'list' && <QueueConfidence item={item} />}
          {' · '}{t('queue.waitingDays', { count: waitingDays(item.created_at) })}
        </p>
        {item.aiReading && <p className="text-sm text-muted">{t(readingReasonKey(item.aiReading.reasonKey))}</p>}
        {view === 'list' && <QueueDetails item={item} />}
        <p className="break-words text-sm text-muted" dir="auto">{[...new Set([...item.contributor_keywords, ...(item.analysis?.keywords ?? [])])].join(', ')}</p>
        {item.contributor_delete_requested && item.contributor_delete_note && <DeletionRequestStrip note={item.contributor_delete_note} t={t} />}
      </div>
      <label className={`flex min-h-11 cursor-pointer items-center gap-3 ${view === 'grid' ? 'px-4 pb-4' : 'self-start'}`}><input type="checkbox" className="h-5 w-5 accent-[var(--color-accent-strong)]" checked={selected.includes(item.id)} disabled={Boolean(batch) || flaggedIds.has(item.id) || (!selected.includes(item.id) && selected.length >= 50)} aria-describedby={flaggedIds.has(item.id) ? `del-${item.id}` : undefined} onChange={e => setSelected(previous => e.target.checked ? [...previous, item.id] : previous.filter(id => id !== item.id))} />{t('review3.select')}{flaggedIds.has(item.id) && <span id={`del-${item.id}`} className="text-sm text-critical">{t('del.noBulk')}</span>}</label>
    </li>)}</ul>
    {pageCount > 1 && <nav aria-label={t('review3.pages')} className="flex flex-wrap items-center gap-3">
      <button type="button" className={button} disabled={currentPage === 0 || Boolean(batch)} onClick={() => { setPage(currentPage - 1); setSelected([]); }}>{t('review3.previous')}</button>
      <span>{t('review3.page', { page: currentPage + 1, count: pageCount })}</span>
      <button type="button" className={button} disabled={currentPage + 1 >= pageCount || Boolean(batch)} onClick={() => { setPage(currentPage + 1); setSelected([]); }}>{t('review3.next')}</button>
    </nav>}
  </section>;
}

/** The reading's self-rating, beside its state. Experts only (/review); never public (ADR-012). */
function QueueConfidence({ item }: { item: QueueItem }) {
  const t = useMessages();
  const percent = confidencePercent(item.analysis);
  if (percent === null) return null;
  return <>{' · '}<span className="inline-flex items-center rounded-full border border-control bg-paper px-2 font-medium text-ink">{t('queue.aiConfidence', { percent })}</span></>;
}

/** List view only: a two-line glimpse of the content and one line of where it came from. */
function QueueDetails({ item }: { item: QueueItem }) {
  const t = useMessages();
  const snippet = queueSnippet(item);
  const sources = sourceParts(item);
  return <>
    {snippet && <p className="line-clamp-2 break-words text-sm text-ink" dir="auto">{snippet}</p>}
    {sources.length > 0 && <p className="break-words text-sm text-muted">
      <span className="font-medium text-ink">{t('queue.source')}:</span>{' '}
      {sources.map((part, index) => <span key={part}>{index > 0 && ' · '}<bdi dir="auto">{part}</bdi></span>)}
    </p>}
  </>;
}
