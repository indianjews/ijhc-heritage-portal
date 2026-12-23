'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { AlertOctagon, ArrowUpRight, PencilLine, Search, UserRound } from 'lucide-react';
import { FilePreview } from '@/components/file-preview';
import { useMessages } from '@/lib/i18n/provider';
import { categoryKey } from '@/lib/i18n/labels';
import { myItemState } from '@/lib/items/my-items';
import { filterMyItems, rowTags, type StatusFilter } from '@/lib/items/my-space';
import type { MyItem } from '@/lib/items/queries';
import { MyItemEditor } from './my-item-editor';

/**
 * The list on My Personal Space (0052): search, status and tag filters over
 * everything that belongs to the person, as cards. Built as three parts —
 * filters, cards, the editor — so the next PR can add a multi-select basket
 * and sharing on top without rewriting them.
 */
const STATUSES: StatusFilter[] = ['all', 'approved', 'pending'];
const STATE_STYLE = {
  approved: 'bg-[#1b2a4a] text-white',
  pending: 'bg-[#9a420b] text-white',
  declined: 'border border-[var(--color-control)] text-[var(--rd-text,#1f2937)]',
} as const;

export function MySpaceList({ items }: { items: MyItem[] }) {
  const t = useMessages();
  const id = useId();
  const [text, setText] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [tag, setTag] = useState('');
  const [editing, setEditing] = useState<MyItem | null>(null);
  const tags = [...new Set(items.flatMap(rowTags))].sort((a, b) => a.localeCompare(b));
  const shown = filterMyItems(items, { text, status, tag });

  return (
    <section aria-labelledby={`${id}-heading`} className="mt-10">
      <h2 id={`${id}-heading`} className="font-display text-2xl text-[var(--rd-indigo)]">{t('my.listHeading')}</h2>
      <div role="search" aria-label={t('my.filters')} className="mt-4 grid gap-3 rounded-2xl border border-[var(--rd-gold)]/50 bg-[var(--rd-tint)] p-4 md:grid-cols-[2fr_auto_1fr] md:items-end">
        <div className="min-w-0">
          <label htmlFor={`${id}-q`} className="mb-1.5 block font-medium">{t('my.search')}</label>
          <span className="relative block">
            <Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-[var(--rd-muted)]" aria-hidden />
            <input id={`${id}-q`} type="search" dir="auto" value={text} onChange={(e) => setText(e.target.value)}
              className="min-h-11 w-full rounded-lg border border-[var(--color-control)] bg-[var(--rd-card)] ps-9 pe-3" />
          </span>
        </div>
        <div role="group" aria-label={t('my.statusFilter')} className="flex flex-wrap gap-2">
          {STATUSES.map((value) => (
            <button key={value} type="button" aria-pressed={status === value} onClick={() => setStatus(value)}
              className={`min-h-11 rounded-full border px-4 font-medium ${status === value ? 'border-[var(--rd-indigo)] bg-[var(--rd-indigo)] text-white' : 'border-[var(--color-control)] bg-[var(--rd-card)] text-[var(--rd-text)]'}`}>
              {t(`my.status.${value}` as 'my.status.all')}
            </button>
          ))}
        </div>
        <div className="min-w-0">
          <label htmlFor={`${id}-tag`} className="mb-1.5 block font-medium">{t('my.tagFilter')}</label>
          <select id={`${id}-tag`} value={tag} onChange={(e) => setTag(e.target.value)}
            className="min-h-11 w-full rounded-lg border border-[var(--color-control)] bg-[var(--rd-card)] px-3">
            <option value="">{t('my.allTags')}</option>
            {tags.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </div>
      </div>
      <p role="status" aria-live="polite" className="mt-3 text-[var(--rd-muted)]">{t('my.showing', { shown: shown.length, total: items.length })}</p>

      {items.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-[var(--rd-gold)] bg-[var(--rd-tint)] p-10 text-center">
          <p className="text-lg font-medium text-[var(--rd-indigo)]">{t('my.empty')}</p>
          <Link href="/upload" className="rd-cta mt-4 inline-flex min-h-11 items-center rounded-full px-6 font-medium">{t('nav.contribute')}</Link>
        </div>
      ) : (
        <ul className="mt-5 grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((item) => {
            const state = myItemState(item.status);
            const linked = state === 'approved' && item.access === 'public';
            return (
              <li key={item.id}>
                <article className="flex h-full flex-col overflow-hidden rounded-xl border border-[var(--color-rule)] bg-[var(--rd-card)] shadow-sm">
                  <div className="aspect-[4/3] overflow-hidden border-b border-[var(--rd-gold)]/40 bg-[var(--rd-tint)] p-2">
                    <span className="block h-full w-full overflow-hidden rounded-lg"><FilePreview file={item.file} alt={item.title} still /></span>
                  </div>
                  <div className="flex flex-1 flex-col gap-2.5 p-4">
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
                    <div className="mt-auto pt-2">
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
                    </div>
                  </div>
                </article>
              </li>
            );
          })}
        </ul>
      )}
      {editing && <MyItemEditor item={editing} onClose={() => setEditing(null)} />}
    </section>
  );
}
