'use client';

import { SearchInput } from '@/components/search-input';
import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertOctagon, ArrowDownToLine, ArrowUpRight, Ban, CheckSquare, FolderUp, Hourglass, PencilLine, Search, Share2, Square, Tags, Upload, UserRound, X } from 'lucide-react';
import { FilePreview } from '@/components/file-preview';
import { useMessages } from '@/lib/i18n/provider';
import { categoryKey } from '@/lib/i18n/labels';
import { myItemState } from '@/lib/items/my-items';
import { filterMyItems, rowTags, type StatusFilter } from '@/lib/items/my-space';
import type { MyItem } from '@/lib/items/queries';
import type { MyShareLink, MySharing } from '@/lib/sharing/client';
import { notShareableReason, shareEligibility } from '@/lib/sharing/preview';
import { MAX_SELECTION } from '@/lib/sharing/schema';
import { formatDate } from '@/lib/utils';
import { MyItemEditor } from './my-item-editor';
import { ShareBasket } from './share-basket';
import { ShareDialog, type ShareRequest } from './share-dialog';

/**
 * The list on My Personal Space (0052): search, status and tag filters over
 * everything that belongs to the person, as cards — and, since PR 4 of 4,
 * family sharing on top: a Share button per item, a selection kept across
 * every filter in a basket, "Select all in view", and "Share by tags". What
 * can be chosen follows the server's rules (src/lib/sharing/preview.ts):
 * published items always; pending items only with the administrators'
 * permission, as files only. A blocked account sees a notice instead.
 *
 * Layout: the search bar sits above "Your items" and starts closed (collapsed,
 * `inert`); only a click on the magnifier tab fixed to the writing-start edge
 * opens it — hovering does nothing — scrolling up to it, and the tab is gone
 * while it is open; × at the far end or Escape tucks it back. Both ways are
 * animated (grid rows 0fr ↔ 1fr over 500 ms, decelerating), and not at all
 * under reduced motion. Above it: "Upload item", and "Collection upload" for
 * whoever may use /archive-upload. The selection is a
 * framed panel below the list with its own scroll, reached from anywhere by a
 * tab on the far edge showing the count.
 */
const STATUSES: StatusFilter[] = ['all', 'approved', 'pending'];
const STATE_STYLE = {
  approved: 'bg-[#1b2a4a] text-white',
  pending: 'bg-[#9a420b] text-white',
  declined: 'border border-[var(--color-control)] text-[var(--rd-text,#1f2937)]',
} as const;

/** One calm motion for the search bar and the rows around it (open and close alike). */
const EASE = 'duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none';

export function MySpaceList({ items, sharing, onShared, collectionUpload = false }: {
  items: MyItem[];
  sharing: MySharing;
  onShared: (link: MyShareLink) => void;
  /** May use Collection Upload (/archive-upload): the same check that page makes (getArchiveUploader). */
  collectionUpload?: boolean;
}) {
  const t = useMessages();
  const id = useId();
  const canShare = sharing.available && sharing.canShare;
  const unapproved = canShare && sharing.canShareUnapproved;
  const [selected, setSelected] = useState<string[]>([]);
  const [dialog, setDialog] = useState<ShareRequest | null>(null);
  const [announce, setAnnounce] = useState('');
  const selectAllRef = useRef<HTMLButtonElement>(null);
  const basketHeadingRef = useRef<HTMLHeadingElement>(null);
  const searchAreaRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchTabRef = useRef<HTMLButtonElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  /** Where focus goes once the bar (or the tab) has actually rendered; null on first load. */
  const focusAfter = useRef<'bar' | 'tab' | null>(null);
  const [text, setText] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [tag, setTag] = useState('');
  const [editing, setEditing] = useState<MyItem | null>(null);
  const tags = [...new Set(items.flatMap(rowTags))].sort((a, b) => a.localeCompare(b));
  const shown = filterMyItems(items, { text, status, tag });
  const byId = new Map(items.map((item) => [item.id, item]));
  const basket = selected.map((value) => byId.get(value)).filter((item): item is MyItem => Boolean(item));
  const chosen = new Set(selected);
  const shareableInView = canShare ? shown.filter((item) => shareEligibility(item, unapproved)) : [];
  const allInViewSelected = shareableInView.length > 0 && shareableInView.every((item) => chosen.has(item.id));
  const filtersOn = text.trim() !== '' || status !== 'all' || tag !== '';

  const reducedMotion = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  function openSearch() {
    focusAfter.current = 'bar';
    setSearchOpen(true);
  }

  function closeSearch() {
    focusAfter.current = 'tab';
    setSearchOpen(false);
  }

  useEffect(() => {
    const target = focusAfter.current;
    focusAfter.current = null;
    if (target === 'bar') {
      searchAreaRef.current?.scrollIntoView?.({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
      searchInputRef.current?.focus({ preventScroll: true });
    } else if (target === 'tab') {
      searchTabRef.current?.focus({ preventScroll: true });
    }
  }, [searchOpen]);

  function jumpToSelection() {
    basketHeadingRef.current?.scrollIntoView?.({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
    basketHeadingRef.current?.focus({ preventScroll: true });
  }

  function toggle(item: MyItem) {
    if (chosen.has(item.id)) {
      setSelected(selected.filter((value) => value !== item.id));
      setAnnounce(t('myshare.announce.removed', { title: item.title, count: selected.length - 1 }));
      return;
    }
    if (selected.length >= MAX_SELECTION) { setAnnounce(t('myshare.basket.full', { max: MAX_SELECTION })); return; }
    setSelected([...selected, item.id]);
    setAnnounce(t('myshare.announce.added', { title: item.title, count: selected.length + 1 }));
  }

  function selectAllInView() {
    if (allInViewSelected) {
      const out = new Set(shareableInView.map((item) => item.id));
      const next = selected.filter((value) => !out.has(value));
      setSelected(next);
      setAnnounce(t('myshare.announce.deselectedView', { count: next.length }));
      return;
    }
    const missing = shareableInView.filter((item) => !chosen.has(item.id)).map((item) => item.id);
    const room = Math.max(0, MAX_SELECTION - selected.length);
    const next = [...selected, ...missing.slice(0, room)];
    setSelected(next);
    setAnnounce(missing.length > room
      ? t('myshare.announce.capped', { max: MAX_SELECTION, left: missing.length - room })
      : t('myshare.announce.selectedView', { count: next.length }));
  }

  /** Focus somewhere that still exists once an entry, or the whole basket, is gone. */
  function refocus(empty: boolean) {
    requestAnimationFrame(() => (empty ? selectAllRef.current ?? searchTabRef.current : basketHeadingRef.current)?.focus());
  }

  function removeFromBasket(item: MyItem) {
    const next = selected.filter((value) => value !== item.id);
    setSelected(next);
    setAnnounce(t('myshare.announce.removed', { title: item.title, count: next.length }));
    refocus(next.length === 0);
  }

  function clearBasket() {
    setSelected([]);
    setAnnounce(t('myshare.announce.cleared'));
    refocus(true);
  }

  return (
    <section aria-labelledby={`${id}-heading`} className="mt-5">
      {/*
        Under the banner: the upload buttons at the writing-end side. While the
        search is closed, "Your items" rises (on sm+) to share their row at the
        writing-start side; when it opens, the bar unfolds between them and
        "Your items" glides down below it, in the same motion.
      */}
      <div role="group" aria-label={t('my.uploadGroup')} data-upload-row className="flex flex-wrap justify-end gap-2">
        <Link href="/upload" className="rd-cta inline-flex min-h-11 items-center gap-2 rounded-full px-5 font-medium">
          <Upload size={16} aria-hidden />{t('my.uploadItem')}
        </Link>
        {collectionUpload && (
          <Link href="/archive-upload" data-collection-upload
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--rd-indigo)] bg-[var(--rd-card)] px-5 font-medium text-[var(--rd-indigo)] hover:bg-[var(--rd-tint)]">
            <FolderUp size={16} aria-hidden />{t('my.collectionUpload')}
          </Link>
        )}
      </div>
      {/* The search bar: always in the page, collapsed (and inert) until the tab is clicked. */}
      <div ref={searchAreaRef} className="scroll-mt-24">
        <div id={`${id}-search`} data-search-wrap={searchOpen ? 'open' : 'closed'} inert={!searchOpen} aria-hidden={!searchOpen}
          className={`-ms-4 grid transition-[grid-template-rows,opacity,translate] ${EASE} sm:-ms-6 ${searchOpen ? 'grid-rows-[1fr] translate-y-0 opacity-100' : 'grid-rows-[0fr] -translate-y-2 opacity-0'}`}>
          <div className="min-h-0 overflow-hidden">
          <div className="pt-3">
          <div role="search" aria-label={t('my.filters')} data-search-bar
            onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); closeSearch(); } }}
            className="mb-4 flex flex-wrap items-center gap-3 xl:flex-nowrap rounded-e-2xl border-y border-e border-s-4 border-[var(--rd-gold)]/50 border-s-[#1B2A4A] bg-[var(--rd-tint)] py-2.5 ps-4 pe-2 shadow-sm sm:ps-6">
            <div className="min-w-[12rem] flex-[2]">
              {/* One row: the label is for screen readers; the placeholder says it on screen. */}
              <label htmlFor={`${id}-q`} className="sr-only">{t('my.search')}</label>
              <span className="relative block">
                <Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-[var(--rd-muted)]" aria-hidden />
                <SearchInput id={`${id}-q`} ref={searchInputRef} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('my.search')}
                  className="min-h-11 w-full rounded-lg border border-[var(--color-control)] bg-[var(--rd-card)] ps-9 pe-3" />
              </span>
            </div>
            <div role="group" aria-label={t('my.statusFilter')} className="flex flex-wrap gap-2 xl:flex-nowrap">
              {STATUSES.map((value) => (
                <button key={value} type="button" aria-pressed={status === value} onClick={() => setStatus(value)}
                  className={`min-h-11 rounded-full border px-4 font-medium ${status === value ? 'border-[var(--rd-indigo)] bg-[var(--rd-indigo)] text-white' : 'border-[var(--color-control)] bg-[var(--rd-card)] text-[var(--rd-text)]'}`}>
                  {t(`my.status.${value}` as 'my.status.all')}
                </button>
              ))}
            </div>
            <div className="min-w-[9rem] flex-1">
              {/* Its first option ("All tags") says what it is; the label stays for screen readers. */}
              <label htmlFor={`${id}-tag`} className="sr-only">{t('my.tagFilter')}</label>
              <select id={`${id}-tag`} value={tag} onChange={(e) => setTag(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-[var(--color-control)] bg-[var(--rd-card)] px-3">
                <option value="">{t('my.allTags')}</option>
                {tags.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </div>
            {canShare && items.length > 0 && (
              <div role="group" aria-label={t('myshare.toolbar')} className="flex flex-wrap items-center gap-2 xl:flex-nowrap">
                <button ref={selectAllRef} type="button" onClick={selectAllInView} disabled={!shareableInView.length}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--color-control)] bg-[var(--rd-card)] px-4 font-medium text-[var(--rd-indigo)] hover:bg-[var(--rd-card)]/70 disabled:opacity-50">
                  {allInViewSelected ? <Square size={16} aria-hidden /> : <CheckSquare size={16} aria-hidden />}
                  {t(allInViewSelected ? 'myshare.deselectAll' : 'myshare.selectAll')}
                </button>
                <button type="button" onClick={() => setDialog({ mode: 'tags', items, initialTag: tag || undefined })}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--rd-indigo)] bg-[var(--rd-card)] px-4 font-medium text-[var(--rd-indigo)] hover:bg-[var(--rd-card)]/70">
                  <Tags size={16} aria-hidden />{t('myshare.byTags')}
                </button>
              </div>
            )}
            <button type="button" onClick={closeSearch} aria-label={t('mysearch.close')} title={t('mysearch.close')}
              className="ms-auto inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-[var(--rd-indigo)] hover:bg-[var(--rd-card)]">
              <X size={20} aria-hidden />
            </button>
          </div>
          </div>
          </div>
        </div>
      </div>
      {!searchOpen && items.length > 0 && (
        <div className="rd-on-dark fixed start-0 top-1/3 z-30">
          {/* Click (or Enter/Space) only: hovering never opens it or scrolls the page. */}
          <button ref={searchTabRef} type="button" onClick={openSearch} data-search-tab aria-expanded={false} aria-controls={`${id}-search`}
            aria-label={filtersOn ? t('mysearch.openFiltered') : t('mysearch.open')} title={t('mysearch.open')}
            className="relative inline-flex min-h-11 min-w-11 items-center justify-center rounded-e-full border border-s-0 border-[#C59B27] bg-[#1B2A4A] ps-3 pe-3.5 text-white shadow-md hover:bg-[#2A3F6E]">
            <Search size={20} aria-hidden />
            {filtersOn && <span aria-hidden data-filters-dot className="absolute end-1.5 top-1.5 h-2.5 w-2.5 rounded-full border border-[#1B2A4A] bg-[#F2B36B]" />}
          </button>
        </div>
      )}
      {canShare && basket.length > 0 && (
        <div className="rd-on-dark fixed end-0 top-1/2 z-30">
          <button type="button" onClick={jumpToSelection} data-selection-tab
            aria-label={t('myshare.jump', { count: basket.length })} title={t('myshare.jump', { count: basket.length })}
            className="inline-flex min-h-11 min-w-11 flex-col items-center justify-center gap-0.5 rounded-s-2xl border border-e-0 border-[#C59B27] bg-[#1B2A4A] px-2.5 py-2 text-white shadow-md hover:bg-[#2A3F6E]">
            <ArrowDownToLine size={18} aria-hidden />
            <span aria-hidden className="min-w-6 rounded-full bg-[#B8500E] px-1.5 text-center text-sm font-medium text-white">{basket.length}</span>
          </button>
        </div>
      )}
      {/* "Your items" and its count on one row, side by side. */}
      <div data-items-header data-search={searchOpen ? 'open' : 'closed'}
        className={`flex min-h-11 flex-wrap content-center items-baseline gap-x-3 gap-y-1 transition-[margin] sm:w-fit ${EASE} ${searchOpen ? 'mt-0' : 'mt-3 sm:-mt-11'}`}>
        <h2 id={`${id}-heading`} className="font-display text-2xl text-[var(--rd-indigo)]">{t('my.listHeading')}</h2>
        <p role="status" aria-live="polite" className="text-[var(--rd-muted)]">{t('my.showing', { shown: shown.length, total: items.length })}</p>
      </div>
      <p aria-live="polite" className="sr-only">{announce}</p>

      {sharing.available && sharing.sharingBlocked && (
        <div data-sharing-blocked className="mt-4 flex items-start gap-3 rounded-xl border border-[var(--color-control)] bg-[var(--rd-tint)] p-4 text-[var(--rd-text)]">
          <Ban size={20} className="mt-0.5 shrink-0 text-[var(--rd-indigo)]" aria-hidden />
          <p><strong className="font-medium text-[var(--rd-indigo)]">{t('myshare.blocked.title')}</strong> {t('myshare.blocked.body')}</p>
        </div>
      )}
      {unapproved && (
        <p data-files-only-note className="mt-4 flex items-start gap-2 rounded-xl border border-[var(--rd-gold)]/60 bg-[var(--rd-tint)] p-3 text-[var(--rd-text)]">
          <Hourglass size={18} className="mt-0.5 shrink-0 text-[var(--rd-indigo)]" aria-hidden />
          <span>
            {t('myshare.permission.note')}
            {sharing.unapprovedSharingMode === 'temporary' && sharing.unapprovedSharingExpiresAt && (
              <> <strong className="font-medium">{t('myshare.permission.until', { date: formatDate(sharing.unapprovedSharingExpiresAt) })}</strong></>
            )}
          </span>
        </p>
      )}
      {items.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-[var(--rd-gold)] bg-[var(--rd-tint)] p-10 text-center">
          <p className="text-lg font-medium text-[var(--rd-indigo)]">{t('my.empty')}</p>
          <Link href="/upload" className="rd-cta mt-4 inline-flex min-h-11 items-center rounded-full px-6 font-medium">{t('nav.contribute')}</Link>
        </div>
      ) : (
        <div className="mt-5">
        <ul className="grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((item) => {
            const state = myItemState(item.status);
            const linked = state === 'approved' && item.access === 'public';
            const eligibility = canShare ? shareEligibility(item, unapproved) : null;
            const reason = canShare ? notShareableReason(item, unapproved) : null;
            const hintId = `${id}-${item.id}-share-hint`;
            return (
              <li key={item.id}>
                <article className="flex h-full flex-col overflow-hidden rounded-xl border border-[var(--color-rule)] bg-[var(--rd-card)] shadow-sm">
                  <div className="aspect-[4/3] overflow-hidden border-b border-[var(--rd-gold)]/40 bg-[var(--rd-tint)] p-2">
                    <span className="block h-full w-full overflow-hidden rounded-lg"><FilePreview file={item.file} alt={item.title} still /></span>
                  </div>
                  <div className="flex flex-1 flex-col gap-2.5 p-4">
                    {canShare && reason !== 'declined' && (
                      <div className="flex flex-wrap items-center gap-x-3">
                        <label className={`inline-flex min-h-11 items-center gap-2 font-medium ${eligibility ? 'cursor-pointer text-[var(--rd-indigo)]' : 'text-[var(--rd-muted)]'}`}>
                          <input type="checkbox" checked={chosen.has(item.id)} disabled={!eligibility} onChange={() => toggle(item)}
                            aria-describedby={eligibility ? undefined : hintId} className="h-5 w-5 accent-[#b8500e]" />
                          {t('myshare.select')}<span className="sr-only">: {item.title}</span>
                        </label>
                        {!eligibility && <span id={hintId} className="text-sm text-[var(--rd-muted)]">{t(reason === 'private' ? 'myshare.hint.private' : 'myshare.hint.pending')}</span>}
                        {eligibility === 'files-only' && <span className="text-sm text-[#9a420b]">{t('myshare.hint.filesOnly')}</span>}
                      </div>
                    )}
                    <h3 dir="auto" className="text-lg font-medium leading-snug text-[var(--rd-indigo)]">{item.title}</h3>
                    <p className="flex flex-wrap items-center gap-2 text-xs font-medium">
                      <span className={`rounded-full px-2.5 py-1 ${STATE_STYLE[state]}`}>{t(`my.state.${state}` as 'my.state.pending')}</span>
                      {item.category && <span className="rounded-full border border-[var(--color-control)] px-2.5 py-1 text-[var(--rd-text)]">{t(categoryKey(item.category))}</span>}
                      {item.uploadedForYou && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--rd-indigo)] px-2.5 py-1 text-[var(--rd-indigo)]">
                          <UserRound size={13} aria-hidden />{t('my.forYou')}
                        </span>
                      )}
                    </p>
                    {item.contributor_delete_requested && state === 'pending' && (
                      <p className="flex items-center gap-1.5 text-sm font-medium text-critical"><AlertOctagon size={15} aria-hidden />{t('my.deleteRequested')}</p>
                    )}
                    {rowTags(item).length > 0 && (
                      <ul aria-label={t('my.tags')} className="flex flex-wrap gap-1.5 text-sm">
                        {rowTags(item).slice(0, 6).map((value) => <li key={value} dir="auto" className="rounded-full bg-[var(--rd-tint)] px-2.5 py-0.5 text-[var(--rd-text)]">{value}</li>)}
                      </ul>
                    )}
                    <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-2 pt-2">
                      {linked ? (
                        <Link href={`/portal/${item.id}`} className="inline-flex min-h-11 items-center gap-1.5 font-medium text-[var(--rd-saffron-hover)] underline underline-offset-4">
                          {t('my.view')}<ArrowUpRight size={16} className="rtl:-scale-x-100" aria-hidden /><span className="sr-only">: {item.title}</span>
                        </Link>
                      ) : state === 'pending' ? (
                        <button type="button" onClick={() => setEditing(item)}
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--rd-indigo)] px-4 font-medium text-[var(--rd-indigo)] hover:bg-[var(--rd-tint)]">
                          <PencilLine size={16} aria-hidden />{t('my.edit')}<span className="sr-only">: {item.title}</span>
                        </button>
                      ) : (
                        <p className="text-sm text-[var(--rd-muted)]">{t(state === 'approved' ? 'my.approvedPrivate' : 'my.declinedNote')}</p>
                      )}
                      {eligibility && (
                        <button type="button" onClick={() => setDialog({ mode: 'single', item })}
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--rd-indigo)] bg-[var(--rd-card)] px-4 font-medium text-[var(--rd-indigo)] hover:bg-[var(--rd-tint)]">
                          <Share2 size={16} aria-hidden />{t('myshare.share')}<span className="sr-only">: {item.title}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              </li>
            );
          })}
        </ul>
        {canShare && basket.length > 0 && (
          <ShareBasket ref={basketHeadingRef} items={basket} canShareUnapproved={unapproved} max={MAX_SELECTION}
            onRemove={removeFromBasket} onClear={clearBasket} onShare={() => setDialog({ mode: 'selection', items: basket })} />
        )}
        </div>
      )}
      {editing && <MyItemEditor item={editing} onClose={() => setEditing(null)} />}
      {dialog && (
        <ShareDialog request={dialog} canShareUnapproved={unapproved} onCreated={onShared}
          onClose={({ clearSelection }) => {
            setDialog(null);
            if (clearSelection) { setSelected([]); setAnnounce(t('myshare.announce.cleared')); refocus(true); }
          }} />
      )}
    </section>
  );
}
