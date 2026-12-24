'use client';

import { SearchInput } from '@/components/search-input';
import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Search, Tag } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';
import { normalise } from '@/lib/vocabulary/thesaurus';
import { hrefWith, toggleKeywordHref, type Params } from './portal-model';

export interface TagSuggestion { term: string; label: string; count: number }

/**
 * The search box over the results, with tag suggestions from the tags the
 * current results carry (each with its count). It is an ARIA combobox and
 * implements the keyboard that promises: ↓/↑ move through the suggestions,
 * Enter picks the highlighted one (or searches when none is), Escape closes
 * the list. Picking a tag ADDS it as a filter and keeps the search text the
 * URL already has; Enter searches for what was typed. Without JavaScript it is
 * a plain GET form that keeps every other filter.
 */
export function PortalSearch({ params, query, tags }: { params: Params; query: string; tags: TagSuggestion[] }) {
  const t = useMessages();
  const router = useRouter();
  const id = useId();
  const [text, setText] = useState(query);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const chosen = useMemo(() => new Set(([] as string[]).concat(params.keyword ?? [])), [params.keyword]);

  const needle = normalise(text);
  const matches = needle
    ? tags.filter((tag) => !chosen.has(tag.term) && (normalise(tag.label).includes(needle) || normalise(tag.term).includes(needle))).slice(0, 8)
    : [];
  const expanded = open && matches.length > 0;

  function pick(tag: TagSuggestion) {
    setOpen(false);
    setActive(-1);
    setText(query);
    router.push(toggleKeywordHref(params, tag.term));
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!matches.length) return;
      setOpen(true);
      setActive((i) => (i + 1) % matches.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!matches.length) return;
      setOpen(true);
      setActive((i) => (i <= 0 ? matches.length - 1 : i - 1));
    } else if (event.key === 'Enter' && expanded && active >= 0) {
      event.preventDefault();
      pick(matches[active]);
    } else if (event.key === 'Escape' && expanded) {
      event.preventDefault();
      setOpen(false);
      setActive(-1);
    }
  }

  // Everything but the text and the page rides along, so a search keeps the filters.
  const hidden = Object.entries(params).flatMap(([key, value]) =>
    key === 'q' || key === 'page' ? [] : ([] as string[]).concat(value ?? []).map((v, i) => <input key={`${key}-${i}`} type="hidden" name={key} value={v} />));

  return (
    <form action="/portal" method="get" role="search" aria-label={t('rd.portal.searchLabel')}
      onSubmit={(event) => { event.preventDefault(); setOpen(false); router.push(hrefWith(params, { q: text.trim() || null })); }}>
      {hidden}
      <label htmlFor={`${id}-q`} className="mb-1.5 block font-medium text-[var(--rd-indigo)]">{t('rd.portal.searchLabel')}</label>
      <div className="relative">
        <div className="flex items-center gap-2 rounded-full border border-[var(--color-control)] bg-[var(--rd-card)] p-1.5 shadow-sm">
          <Search size={18} className="ms-3 shrink-0 text-[var(--rd-muted)]" aria-hidden />
          <SearchInput id={`${id}-q`} name="q" value={text} autoComplete="off"
            role="combobox" aria-autocomplete="list" aria-expanded={expanded} aria-controls={`${id}-list`}
            aria-activedescendant={expanded && active >= 0 ? `${id}-opt-${active}` : undefined}
            aria-describedby={`${id}-hint`}
            onChange={(event) => { setText(event.target.value); setOpen(true); setActive(-1); }}
            onKeyDown={onKeyDown}
            onBlur={() => setOpen(false)}
            className="min-h-11 min-w-0 flex-1 bg-transparent px-2 text-[var(--rd-text)]" />
          <button type="submit" className="rd-cta inline-flex min-h-11 shrink-0 items-center rounded-full px-6 font-medium">{t('rd.hero.searchButton')}</button>
        </div>
        <p id={`${id}-hint`} className="mt-1.5 text-sm text-[var(--rd-muted)]">{t('rd.portal.searchHint')}</p>
        <ul id={`${id}-list`} role="listbox" aria-label={t('rd.portal.suggestions')} hidden={!expanded}
          className="absolute inset-x-0 top-[3.75rem] z-20 max-h-72 overflow-y-auto rounded-2xl border border-[var(--rd-gold)] bg-[var(--rd-card)] p-1 shadow-lg">
          {matches.map((tag, i) => (
            <li key={tag.term} id={`${id}-opt-${i}`} role="option" aria-selected={i === active}
              // mousedown, not click: it runs before the input's blur closes the list.
              onMouseDown={(event) => { event.preventDefault(); pick(tag); }}
              className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl px-3 text-[var(--rd-text)] ${i === active ? 'bg-[var(--rd-tint)] outline-2 outline-[var(--color-accent-strong)]' : 'hover:bg-[var(--rd-tint)]'}`}>
              <Tag size={14} className="shrink-0 text-[var(--rd-indigo-2)]" aria-hidden />
              <span dir="auto" className="flex-1">{tag.label}</span>
              <span className="text-sm text-[var(--rd-muted)]">{t('rd.portal.tagCount', { count: tag.count })}</span>
            </li>
          ))}
        </ul>
      </div>
    </form>
  );
}
