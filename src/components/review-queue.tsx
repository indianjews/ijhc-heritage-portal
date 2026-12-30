'use client';
import { SearchInput } from '@/components/search-input';
import { RelevanceStrip } from '@/components/relevance-indicator';
import { matchesRelevance, relevanceOf, type RelevanceFilter } from '@/lib/ai/relevance';
import Link from 'next/link';
import { AlertOctagon, AlertTriangle, ChevronLeft, ChevronRight, Copy, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ApproveButton, BinIconButton, DecisionDialog, RejectIconButton } from './review-decision-buttons';
import { ApproveDialog } from './approve-dialog';
import { readingTranslation } from '@/lib/ai/reading-translations';
import { BulkDecisionDialog } from './bulk-decision-dialog';
import { RecycleBinIcon } from './review-decision-buttons';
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
/** Bulk Reject / bin (PR #55): the calm white tile of PR #52's card decisions, as a labelled button (#6f8bbf edge ≥ 3:1). */
const bulkButton = 'inline-flex min-h-11 items-center gap-1.5 rounded-md border border-[#6f8bbf] bg-white px-4 font-medium hover:bg-[#eef4fb] disabled:opacity-50';
/**
 * `duplicateFiles` (24.12.2026): record id → the identical-file pair it is in
 * (src/lib/duplicates/file-pairs.ts). Those cards carry a "Duplicate file"
 * badge linking to the pair on /review/duplicates.
 */
export function ReviewQueue({ items, duplicateFiles = {} }: { items: QueueItem[]; duplicateFiles?: Record<string, string> }) {
  const t = useMessages();
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [selected, setSelected] = useState<string[]>([]);
  const [batch, setBatch] = useState<string[] | null>(null);
  const [done, setDone] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const [text, setText] = useState('');
  const [community, setCommunity] = useState('');
  const [category, setCategory] = useState('');
  // The AI relevance band (0057): triage borderline or off-topic submissions first.
  const [relevanceBand, setRelevanceBand] = useState<RelevanceFilter>('');
  // Items whose contributor asked for deletion (0052): first in the queue, and one click to see only them.
  const [deletionsOnly, setDeletionsOnly] = useState(false);
  /*
   * Deciding from a card (24.12.2026). Approve opens a dialog (PR #52,
   * approve-dialog.tsx): what the AI would add, then "with" or "without AI
   * suggestions" — the same server checks as "Approve selected", never a
   * flagged item; Reject and Move to bin ask first in a dialog naming the
   * item. Reject goes to /api/items/[id]/reject, which rejects the record as
   * stored; the bin to the existing DELETE. A decided card leaves the list,
   * the outcome is announced, and focus moves to that announcement.
   */
  const [asking, setAsking] = useState<{ kind: 'reject' | 'bin'; item: QueueItem } | null>(null);
  const [approving, setApproving] = useState<QueueItem | null>(null);
  // Bulk Reject / bin (PR #55): the same decisions as the cards, for every selected record, after a dialog.
  const [bulk, setBulk] = useState<{ kind: 'reject' | 'bin'; ids: string[] } | null>(null);
  const [bulkState, setBulkState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  async function confirmBulk(reason: string) {
    if (!bulk) return;
    setBulkState({ busy: true, error: null });
    try {
      const response = await fetch('/api/items/bulk-decide', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: bulk.kind, ids: bulk.ids, ...(bulk.kind === 'bin' && reason ? { reason } : {}) }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) throw new Error(body?.error?.message ?? t('error.decisionNotSaved'));
      const results = body.data.results as { id: string; ok: boolean; error?: { message: string } }[];
      const succeeded = results.filter(result => result.ok).map(result => result.id);
      const failed = results.filter(result => !result.ok);
      setDone(previous => [...new Set([...previous, ...succeeded])]);
      setSelected([]);
      setBulk(null);
      setBulkState({ busy: false, error: null });
      // Exact counts, and which records did not go through and why.
      const titleOf = (id: string) => items.find(item => item.id === id)?.title ?? id;
      const head = t(bulk.kind === 'reject' ? 'bulk4.rejectedCount' : 'bulk4.binnedCount', { done: succeeded.length, count: results.length });
      setOutcome(failed.length
        ? `${head} ${t('bulk4.failedCount', { count: failed.length })} ${failed.map(result => `${titleOf(result.id)} — ${result.error?.message ?? ''}`).join('; ')}`
        : head);
    } catch (error) {
      setBulkState({ busy: false, error: error instanceof Error ? error.message : t('error.decisionNotSaved') });
    }
  }
  const [asked, setAsked] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const [outcome, setOutcome] = useState<string | null>(null);
  const outcomeRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!outcome) return;
    // After the dialog has gone and returned focus to a button that no longer exists.
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => outcomeRef.current?.focus()); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [outcome]);
  async function confirmAsked() {
    if (!asking) return;
    setAsked({ busy: true, error: null });
    try {
      const { kind, item } = asking;
      const response = kind === 'reject'
        ? await fetch(`/api/items/${item.id}/reject`, { method: 'POST' })
        : await fetch(`/api/items/${item.id}/review`, { method: 'DELETE' });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) throw new Error(body?.error?.message ?? t(kind === 'reject' ? 'error.decisionNotSaved' : 'error.notDeleted'));
      setDone(previous => [...new Set([...previous, item.id])]);
      setSelected(previous => previous.filter(id => id !== item.id));
      setAsking(null);
      setAsked({ busy: false, error: null });
      setOutcome(t(kind === 'reject' ? 'review4.rejected' : 'review4.binned', { title: item.title }));
    } catch (error) {
      setAsked({ busy: false, error: error instanceof Error ? error.message : t('error.decisionNotSaved') });
    }
  }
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
    .filter(item => matchesRelevance(relevanceOf(item.analysis), relevanceBand))
    .filter(item => !deletionsOnly || flaggedIds.has(item.id));
  const filtered = [...matched.filter(item => flaggedIds.has(item.id)), ...matched.filter(item => !flaggedIds.has(item.id))];
  const remaining = filtered.filter(item => !done.includes(item.id));
  const filtering = Boolean(text.trim() || community || category || relevanceBand || deletionsOnly);
  const pageCount = Math.max(1, Math.ceil(remaining.length / 50));
  const currentPage = Math.min(page, pageCount - 1);
  const visible = remaining.slice(currentPage * 50, (currentPage + 1) * 50);
  // A flagged item is never selected for bulk approval: it is opened and decided on its own.
  const selectable = visible.filter(item => !flaggedIds.has(item.id));
  const allSelected = selectable.length > 0 && selectable.every(item => selected.includes(item.id));
  /*
   * One pager, rendered twice (PR #55): above the cards and below them. Both
   * drive the same page state, so they always agree; a filter change resets to
   * page one as before. Each <nav> has its own label, so screen readers list
   * two distinct landmarks.
   */
  function pager(where: 'top' | 'bottom') {
    if (pageCount <= 1) return null;
    const go = (next: number) => { setPage(next); setSelected([]); };
    return <nav aria-label={t(where === 'top' ? 'bulk4.pagesTop' : 'bulk4.pagesBottom')} data-pager={where}
      className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <button type="button" className={`${button} inline-flex items-center gap-1`} disabled={currentPage === 0 || Boolean(batch)} onClick={() => go(currentPage - 1)}>
        <ChevronRight size={16} className="ltr:rotate-180" aria-hidden />{t('review3.previous')}
      </button>
      <span aria-current="page">{t('review3.page', { page: currentPage + 1, count: pageCount })}</span>
      <span className="text-sm text-muted">{t('bulk4.total', { count: remaining.length })}</span>
      <button type="button" className={`${button} inline-flex items-center gap-1`} disabled={currentPage + 1 >= pageCount || Boolean(batch)} onClick={() => go(currentPage + 1)}>
        {t('review3.next')}<ChevronLeft size={16} className="ltr:rotate-180" aria-hidden />
      </button>
    </nav>;
  }
  return <section className="min-w-0 space-y-5">
    <div role="search" aria-label={t('review3.filterLabel')}>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr]">
        <label className="block min-w-0"><span className="mb-1.5 block font-medium">{t('review3.filterText')}</span>
          <SearchInput value={text} onChange={e => refine(() => setText(e.target.value))} placeholder={t('review3.filterTextHint')}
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
        <label className="block min-w-0"><span className="mb-1.5 block font-medium">{t('review6.filter')}</span>
          <select value={relevanceBand} onChange={e => refine(() => setRelevanceBand(e.target.value as RelevanceFilter))} data-relevance-filter
            className="min-h-11 w-full min-w-0 rounded-lg border border-control bg-paper px-3 py-2 focus-visible:outline-2 focus-visible:outline-accent-strong">
            <option value="">{t('filters.all')}</option>
            <option value="accept">{t('review6.filter.accept')}</option>
            <option value="review">{t('review6.filter.review')}</option>
            <option value="reject">{t('review6.filter.reject')}</option>
            <option value="none">{t('review6.filter.none')}</option>
          </select></label>
      </div>
      <p role="status" className="mt-2 text-sm text-muted">
        {filtering ? t('review3.filterShowing', { shown: remaining.length, total: items.filter(item => !done.includes(item.id)).length }) : null}
        {filtering && <button type="button" className="ms-3 inline-flex min-h-11 items-center underline underline-offset-2"
          onClick={() => refine(() => { setText(''); setCommunity(''); setCategory(''); setRelevanceBand(''); setDeletionsOnly(false); })}>{t('filters.clear')}</button>}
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
      {/* What can be done to the selection: approve (the table), reject, or move to the bin — the card's decisions, in bulk. */}
      <div role="group" aria-label={t('bulk4.actions')} className="flex flex-wrap items-center gap-2" data-bulk-actions>
        <button type="button" className={button} disabled={!selected.length || Boolean(batch)} onClick={() => setBatch([...selected])}>{t('review3.approveSelected', { count: selected.length })}</button>
        <button type="button" disabled={!selected.length || Boolean(batch) || Boolean(bulk)} data-bulk="reject"
          onClick={() => { setOutcome(null); setBulkState({ busy: false, error: null }); setBulk({ kind: 'reject', ids: [...selected] }); }}
          className={`${bulkButton} text-[#9f1239]`}>
          <X size={16} strokeWidth={2.5} aria-hidden />{t('bulk4.reject', { count: selected.length })}
        </button>
        <button type="button" disabled={!selected.length || Boolean(batch) || Boolean(bulk)} data-bulk="bin"
          onClick={() => { setOutcome(null); setBulkState({ busy: false, error: null }); setBulk({ kind: 'bin', ids: [...selected] }); }}
          className={`${bulkButton} text-[#1b2a4a]`}>
          <RecycleBinIcon size={16} />{t('bulk4.bin', { count: selected.length })}
        </button>
      </div>
    </div>
    {/* Pagination above the cards too (PR #55): the same state as the bar below, its own label. */}
    {pager('top')}
    <p ref={outcomeRef} tabIndex={-1} role="status" className={outcome ? 'rounded-lg border-s-[3px] border-positive bg-paper-2 px-4 py-2.5 font-medium' : 'sr-only'}>{outcome}</p>
    {bulk && <BulkDecisionDialog kind={bulk.kind} titles={bulk.ids.map(id => items.find(item => item.id === id)?.title ?? id)}
      busy={bulkState.busy} error={bulkState.error} onConfirm={reason => void confirmBulk(reason)}
      onClose={() => { if (!bulkState.busy) { setBulk(null); setBulkState({ busy: false, error: null }); } }} />}
    {asking && <DecisionDialog kind={asking.kind} itemTitle={asking.item.title} busy={asked.busy} error={asked.error}
      onConfirm={() => void confirmAsked()} onClose={() => { setAsking(null); setAsked({ busy: false, error: null }); }} />}
    {approving && <ApproveDialog itemId={approving.id} itemTitle={approving.title} onClose={() => setApproving(null)}
      onApproved={message => {
        const id = approving.id;
        setDone(previous => [...new Set([...previous, id])]);
        setSelected(previous => previous.filter(selectedId => selectedId !== id));
        setApproving(null);
        setOutcome(message);
      }} />}
    {batch && <ReviewBulkTable ids={batch} close={() => setBatch(null)} completed={ids => { setDone(previous => [...new Set([...previous, ...ids])]); setSelected(previous => previous.filter(id => !ids.includes(id))); }} />}
    {/*
      Cards (24.12.2026): the content summary and the source each in their own frame, and the
      three decisions stacked in a column at the writing end of the card (the far side: left in
      Hebrew, right in English), next to the words rather than under them.
    */}
    {/*
      Cards (24.12.2026, image first): the picture leads and is never squeezed — in the list 112 px on
      phones, then 240/288/320 px (sm/md/lg) in its own grid track, the list capped at 56rem so the
      words stay a narrow column; full width on top in the grid. A compact middle, and a rail at the
      writing end (left in Hebrew, right in English) spanning the card's height: "Select" pinned to its
      top corner, the Reject → recycle bin → Approve group anchored to its bottom. 44 px targets.
    */}
    {/*
      PR #52: list cards span the whole row (no 56rem cap), the rail at the far end; the space goes to a
      larger picture (360 px from xl) and, from lg, the summary and the source side by side, so lines stay short.
    */}
    <ul className={view === 'grid' ? 'grid gap-4 sm:grid-cols-2 lg:grid-cols-3' : 'w-full space-y-2.5'} data-queue-view={view}>{visible.map(item => {
      const body = (
      <div className={`min-w-0 flex-1 space-y-1.5 ${view === 'list' ? 'col-start-1 row-start-2 sm:col-start-2 sm:row-start-1' : ''}`}>
        <Link href={`/review/${item.id}`} className="inline-flex min-h-11 items-center break-words font-display text-lg leading-snug underline-offset-4 hover:underline focus-visible:outline-2">{item.title}</Link>
        {duplicateFiles[item.id] && <Link href={`/review/duplicates#pair-${duplicateFiles[item.id]}`} data-duplicate-file-badge
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-primary-strong bg-primary-wash px-3 text-sm font-medium text-primary-strong underline-offset-2 hover:underline">
          <Copy size={14} aria-hidden />{t('dup.files.badge')}<span className="sr-only">: {item.title}</span>
        </Link>}
        <p className="text-sm leading-snug text-muted">{item.community ? t(communityKey(item.community)) : t('review3.unassigned')} · {t(categoryKey(item.category))}</p>
        <p className="text-sm leading-snug">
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
        {item.aiReading && <p className="text-sm leading-snug text-muted">{t(readingReasonKey(item.aiReading.reasonKey))}</p>}
        {/* The AI relevance score (0057): advisory, reviewers only; nothing when there is none. */}
        <RelevanceStrip relevance={relevanceOf(item.analysis)} />
        {/* In the list, from lg: the summary and the source side by side (one alone takes the width). */}
        <div data-frames className={view === 'list' ? 'flex flex-col gap-1.5 lg:flex-row lg:items-stretch lg:*:min-w-0 lg:*:flex-1' : 'space-y-1.5'}>
          <SummaryFrame item={item} />
          <SourceFrame item={item} />
        </div>
        <p className="break-words text-sm leading-snug text-muted" dir="auto">{[...new Set([...item.contributor_keywords, ...(item.analysis?.keywords ?? [])])].join(', ')}</p>
        {item.contributor_delete_requested && item.contributor_delete_note && <DeletionRequestStrip note={item.contributor_delete_note} t={t} />}
        {flaggedIds.has(item.id) && <p id={`del-${item.id}`} className="text-sm text-critical">{t('del.noBulk')}</p>}
      </div>
      );
      // The rail: Select at the top corner, then the decisions, top to bottom: Reject, recycle bin, Approve.
      const rail = (
        <div data-card-rail className={`flex shrink-0 flex-col items-center justify-between gap-3 self-stretch ${view === 'list' ? 'col-start-2 row-span-2 row-start-1 sm:col-start-3 sm:row-span-1' : ''}`}>
          <label data-select-corner className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
            <input type="checkbox" className="h-5 w-5 accent-[var(--color-accent-strong)]" checked={selected.includes(item.id)} disabled={Boolean(batch) || flaggedIds.has(item.id) || (!selected.includes(item.id) && selected.length >= 50)} aria-describedby={flaggedIds.has(item.id) ? `del-${item.id}` : undefined} onChange={e => setSelected(previous => e.target.checked ? [...previous, item.id] : previous.filter(id => id !== item.id))} /><span className="sr-only">{t('review3.select')}: {item.title}</span>
          </label>
          {/* Anchored to the bottom of the rail, away from Select at the top. */}
          <div role="group" aria-label={t('review4.decisions', { title: item.title })} data-decision-column className="mt-auto flex flex-col items-center gap-1.5">
            <RejectIconButton compact label={`${t('review4.reject')}: ${item.title}`} hint={t('review4.reject')} disabled={Boolean(batch) || Boolean(asking) || Boolean(approving)}
              onClick={() => { setOutcome(null); setAsked({ busy: false, error: null }); setAsking({ kind: 'reject', item }); }} />
            <BinIconButton compact label={`${t('review4.bin')}: ${item.title}`} hint={t('review4.bin')} disabled={Boolean(batch) || Boolean(asking) || Boolean(approving)}
              onClick={() => { setOutcome(null); setAsked({ busy: false, error: null }); setAsking({ kind: 'bin', item }); }} />
            <ApproveButton compact onClick={() => { setOutcome(null); setApproving(item); }} disabled={Boolean(batch) || Boolean(asking) || Boolean(approving) || flaggedIds.has(item.id)}
              describedBy={flaggedIds.has(item.id) ? `del-${item.id}` : undefined}>
              {t('review4.approve')}<span className="sr-only">: {item.title}</span>
            </ApproveButton>
          </div>
        </div>
      );
      return <li key={item.id} data-queue-card className={`card min-w-0 overflow-hidden ${view === 'list'
      // Phone: the picture above the words, the rail down the whole end side; from sm, one row.
      // From sm the picture has its own wide track (240/288/320 px) and the words a narrower one.
      ? 'grid w-full grid-cols-[1fr_auto] items-start gap-x-2.5 gap-y-2 p-3 sm:grid-cols-[15rem_minmax(0,1fr)_auto] sm:gap-x-3 md:grid-cols-[18rem_minmax(0,1fr)_auto] lg:grid-cols-[20rem_minmax(0,1fr)_auto] xl:grid-cols-[22.5rem_minmax(0,1fr)_auto] xl:gap-x-4' : 'flex flex-col'}`}>
      <div data-queue-preview className={view === 'list' ? 'col-start-1 row-start-1 aspect-[4/3] w-28 shrink-0 justify-self-start overflow-hidden rounded-lg bg-paper-2 sm:w-60 md:w-72 lg:w-80 xl:w-[22.5rem]' : 'aspect-[4/3] w-full shrink-0 overflow-hidden bg-paper-2'}><FilePreview file={item.file} alt={item.title} still /></div>
      {view === 'list' ? <>{body}{rail}</> : <div className="flex min-w-0 flex-1 items-stretch gap-2.5 p-3">{body}{rail}</div>}
    </li>;
    })}</ul>
    {pager('bottom')}
  </section>;
}

/** The reading's self-rating, beside its state. Experts only (/review); never public (ADR-012). */
function QueueConfidence({ item }: { item: QueueItem }) {
  const t = useMessages();
  const percent = confidencePercent(item.analysis);
  if (percent === null) return null;
  return <>{' · '}<span className="inline-flex items-center rounded-full border border-control bg-paper px-2 font-medium text-ink">{t('queue.aiConfidence', { percent })}</span></>;
}

/**
 * The content summary, framed (24.12.2026): a lighter paper panel inside the
 * card, a warm edge and an ochre rule at the writing start, and its own small
 * label, so a reviewer scanning the queue tells the item's content apart from
 * its title, badges, details and buttons at a glance. Ink on paper 11.8:1,
 * the label in muted 7.8:1.
 */
/** Two lines on every card (24.12.2026); "Show all" opens the rest in place. */
function SummaryFrame({ item }: { item: QueueItem }) {
  const t = useMessages();
  const id = useId();
  const text = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [clipped, setClipped] = useState(false);
  const [original, setOriginal] = useState(false);
  const written = queueSnippet(item);
  // PR #56: the reading's own translation of its summary into the reviewer's language (no call), while it still matches.
  const translated = item.analysis?.summary && written === item.analysis.summary.trim()
    ? readingTranslation((item.analysis as { translations?: unknown }).translations, t('review6.reasonLang'), 'summary', item.analysis.summary)
    : null;
  const snippet = translated && !original ? translated : written;
  /*
   * "Show all" only when the clamp actually hides something: measured on the
   * rendered text (and again when the card's width changes), never guessed
   * from the length, so a short summary never gets a button it does not need.
   */
  useLayoutEffect(() => {
    const el = text.current;
    if (!el || open) return;
    const measure = () => setClipped(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [snippet, open]);
  if (!snippet) return null;
  return <div data-summary-frame className="rounded-lg border border-rule-strong border-s-[3px] border-s-accent/70 bg-paper px-2.5 py-1.5">
    <div className="flex flex-wrap items-center gap-x-2">
      <p className="me-auto text-xs font-medium text-muted">{t('review4.summary')}</p>
      {translated && <button type="button" aria-pressed={original} onClick={() => setOriginal(!original)} data-summary-original
        className="-my-1.5 inline-flex min-h-11 items-center text-xs font-medium text-accent underline underline-offset-2">
        {t('autotr.showOriginal')}
      </button>}
    </div>
    <p ref={text} id={`${id}-summary`} className={`mt-0.5 break-words text-sm leading-snug text-ink ${open ? '' : 'line-clamp-2'}`} dir="auto">{snippet}</p>
    {(clipped || open) && <button type="button" aria-expanded={open} aria-controls={`${id}-summary`} onClick={() => setOpen(!open)}
      className="-my-1.5 inline-flex min-h-11 items-center text-sm font-medium text-accent underline underline-offset-2">
      {t(open ? 'review5.showLess' : 'review5.showAll')}
    </button>}
  </div>;
}

/**
 * Where the record came from, in its own frame (24.12.2026) beside the
 * summary's: a deep-blue edge where the summary's is ochre, its own small
 * label, and a quiet dash (read as "Not recorded") when nothing is known.
 * Each value is typed by people, so each keeps its own direction.
 */
function SourceFrame({ item }: { item: QueueItem }) {
  const t = useMessages();
  const sources = sourceParts(item);
  return <div data-source-frame className="rounded-lg border border-rule-strong border-s-[3px] border-s-primary-strong bg-paper px-2.5 py-1.5">
    <p className="text-xs font-medium text-muted">{t('queue.source')}</p>
    <p className="mt-0.5 break-words text-sm leading-snug text-ink">
      {sources.length
        ? sources.map((part, index) => <span key={part}>{index > 0 && ' · '}<bdi dir="auto">{part}</bdi></span>)
        : <><span aria-hidden className="text-muted">—</span><span className="sr-only">{t('record.notRecorded')}</span></>}
    </p>
  </div>;
}
