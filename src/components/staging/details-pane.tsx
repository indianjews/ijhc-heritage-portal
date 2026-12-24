'use client';

import { SearchInput } from '@/components/search-input';
import { useEffect, useId, useMemo, useState } from 'react';
import { Plus, Sparkles, X } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';
import { categoryKey } from '@/lib/i18n/labels';
import type { ItemCategory } from '@/lib/types';
import type { DraftTree, TreeOperation } from '@/lib/staging/tree';
import { inheritedCategory, nodeEffective, type Selection } from '@/lib/staging/view';
import { AI_DECIDES } from '@/lib/staging/tree';
import { existingTerm, isExistingTag, suggestTags, type Suggestion } from '@/lib/vocabulary/similar';
import { normalise } from '@/lib/vocabulary/thesaurus';
import { cn } from '@/lib/utils';

/**
 * Pane 3: the selected folder's or item's own note, category, tags and
 * exclusion, and — computed live with the same engine the publish uses —
 * what it will publish with: the text from the root down, the closest
 * category and where it comes from, every tag above it, and whether it is
 * included.
 *
 * Category (PR #51): the empty choice inherits, and says from which folder and
 * what ("Inherit from parent / Documents"); "None (AI will decide)" is its own
 * choice, and stops an inherited category. Tags (PR #51): any text; while
 * typing, existing terms like it in Hebrew and English are suggested — instantly,
 * in the browser, with no model call (lib/vocabulary/similar.ts).
 */
type Term = { id: string; term: string; variants: string[]; labels?: Partial<Record<string, string>> };
const inputClass = 'min-h-11 w-full rounded-lg border border-control bg-paper px-3 py-2 text-start';

export function DetailsPane({ tree, selection, categories, terms, onOperation, editable, staff = true }: {
  tree: DraftTree;
  selection: Selection;
  categories: string[];
  terms: Term[];
  onOperation: (operation: TreeOperation) => boolean;
  editable: boolean;
  /** Experts' new tags join the vocabulary on publish; anyone else's are suggestions. */
  staff?: boolean;
}) {
  const t = useMessages();
  const id = useId();
  if (!selection) return <div className="space-y-3"><h2 className="font-display text-xl">{t('staging.details.heading')}</h2><p className="text-muted">{t('staging.details.none')}</p></div>;
  const folder = selection.kind === 'folder' ? tree.folders.find((f) => f.id === selection.id) : null;
  const item = selection.kind === 'item' ? tree.items.find((i) => i.id === selection.id) : null;
  const node = folder ?? item;
  if (!node) return null;
  const effective = nodeEffective(tree, selection);
  const update = (change: { noteText?: string | null; category?: string | null; tags?: string[]; excluded?: boolean }) =>
    onOperation(folder ? { op: 'updateFolder', id: folder.id, ...change } : { op: 'updateItem', id: item!.id, ...change });
  const label = (value: string) => t(categoryKey(value as ItemCategory));
  const inherited = inheritedCategory(tree, selection);
  // What the empty choice would give: the category from the folder above, by name, never a bare "None".
  const inheritLabel = !inherited
    ? t('staging.details.inheritNothing')
    : inherited.category
      ? t('staging.details.inheritFrom', { category: label(inherited.category) })
      : t('staging.details.inheritFrom', { category: t('staging.details.aiDecides') });

  return (
    <div className="space-y-5">
      <h2 className="font-display text-xl">{t('staging.details.heading')}</h2>
      <nav aria-label={t('staging.preview.breadcrumb')}>
        <ol className="flex flex-wrap gap-1 text-sm text-muted">
          {[...effective.path, ...(item ? [item.label] : [])].map((name, i) => <li key={`${name}-${i}`} dir="auto">{i > 0 && <span aria-hidden> / </span>}{name}</li>)}
        </ol>
      </nav>

      <div className="space-y-1.5">
        <label htmlFor={`${id}-note`} className="block font-medium">{t(folder ? 'staging.details.folderNote' : 'staging.details.itemNote')}</label>
        <p id={`${id}-note-hint`} className="text-sm text-muted">{t(folder ? 'staging.details.folderNoteHint' : 'staging.details.itemNoteHint')}</p>
        <textarea id={`${id}-note`} dir="auto" rows={5} maxLength={100_000} value={node.noteText ?? ''} disabled={!editable}
          aria-describedby={`${id}-note-hint`} className={cn(inputClass, 'resize-y')}
          onChange={(e) => update({ noteText: e.target.value })} />
      </div>

      <div className="space-y-1.5">
        <label htmlFor={`${id}-category`} className="block font-medium">{t('staging.details.category')}</label>
        <select id={`${id}-category`} value={node.category ?? ''} disabled={!editable} className={inputClass}
          aria-describedby={inherited ? `${id}-category-from` : undefined}
          onChange={(e) => update({ category: e.target.value || null })}>
          <option value="">{inheritLabel}</option>
          <option value={AI_DECIDES}>{t('staging.details.aiDecides')}</option>
          {categories.map((value) => <option key={value} value={value}>{label(value)}</option>)}
        </select>
        {inherited && <p id={`${id}-category-from`} className="text-sm text-muted">{t('staging.details.inheritFolder', { name: inherited.from })}</p>}
      </div>

      <TagChooser terms={terms} chosen={node.tags} disabled={!editable} staff={staff} onChange={(tags) => update({ tags })} />

      <div className="space-y-1">
        <label className="flex min-h-11 cursor-pointer items-center gap-3">
          <input type="checkbox" className="h-5 w-5 accent-[var(--color-accent-strong)]" checked={node.excluded} disabled={!editable}
            onChange={(e) => update({ excluded: e.target.checked })} />
          <span className="font-medium">{t(folder ? 'staging.details.excludeFolder' : 'staging.details.excludeItem')}</span>
        </label>
        {effective.excludedBy && <p className="text-sm text-ink">{t('staging.details.excludedByFolder', { name: effective.excludedBy })}</p>}
      </div>

      {/* Read-only: what this will publish with, from the same engine as the publish. */}
      <section aria-labelledby={`${id}-effective`} className="space-y-3 rounded-xl border border-rule bg-paper-2 p-4">
        <h3 id={`${id}-effective`} className="font-medium">{t(folder ? 'staging.effective.folderHeading' : 'staging.effective.heading')}</h3>
        <dl className="space-y-3 text-sm">
          <div>
            <dt className="font-medium">{t('staging.effective.text')}</dt>
            <dd dir="auto" className="mt-1 whitespace-pre-wrap text-ink">{effective.text ?? t('staging.effective.noText')}</dd>
          </div>
          <div>
            <dt className="font-medium">{t('staging.effective.category')}</dt>
            <dd className="mt-1 text-ink">
              {effective.category ? label(effective.category) : effective.aiDecides ? t('staging.details.aiDecides') : t('staging.effective.noCategory')}
              {effective.categoryFrom && (
                <span className="ms-2 text-muted">
                  {effective.categoryFrom.kind === 'self' ? t('staging.effective.setHere') : t('staging.effective.fromFolder', { name: effective.categoryFrom.name })}
                </span>
              )}
            </dd>
          </div>
          <div>
            <dt className="font-medium">{t('staging.effective.tags')}</dt>
            <dd className="mt-1">
              {effective.tags.length
                ? <ul className="flex flex-wrap gap-1.5">{effective.tags.map((tag) => <li key={tag} dir="auto" className="rounded-full border border-control bg-paper px-2.5 py-0.5">{tag}</li>)}</ul>
                : <span className="text-ink">{t('staging.effective.noTags')}</span>}
            </dd>
          </div>
          <div>
            <dt className="font-medium">{t('staging.effective.status')}</dt>
            <dd className={cn('mt-1 font-medium', effective.excluded ? 'text-critical' : 'text-ink')}>
              {effective.excluded
                ? effective.excludedBy ? t('staging.effective.excludedBy', { name: effective.excludedBy }) : t('staging.effective.excluded')
                : t('staging.effective.included')}
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}

/**
 * Tags: any text. While typing (debounced), existing archive terms like it are
 * suggested in Hebrew and English — by spelling, typo, translation or meaning
 * (lib/vocabulary/similar.ts, in the browser, no model call) — as a combobox:
 * ↓/↑ move through the suggestions, Enter adds the highlighted one (or the
 * typed text as a new tag), Escape closes the list. The arrow keys stay in the
 * field; they never move the folder list.
 */
export function TagChooser({ terms, chosen, disabled, onChange, staff = true }: { terms: Term[]; chosen: string[]; disabled: boolean; onChange: (tags: string[]) => void; staff?: boolean }) {
  const t = useMessages();
  const id = useId();
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query), 120);
    return () => window.clearTimeout(timer);
  }, [query]);
  const has = useMemo(() => new Set(chosen.map((c) => normalise(c))), [chosen]);
  const typed = query.trim();
  const suggestions = useMemo(() => suggestTags(terms, debounced, { exclude: chosen, limit: 8 }), [terms, debounced, chosen]);
  // "Add as a new tag" unless it is already a term (then the suggestion above is that term) or already chosen.
  const offerNew = Boolean(typed) && typed.length <= 80 && !has.has(normalise(typed)) && !isExistingTag(terms, typed);
  const options: ({ kind: 'term'; suggestion: Suggestion } | { kind: 'new'; text: string })[] = [
    ...(debounced.trim() === typed ? suggestions.map((suggestion) => ({ kind: 'term' as const, suggestion })) : []),
    ...(offerNew ? [{ kind: 'new' as const, text: typed }] : []),
  ];
  const listOpen = open && Boolean(typed) && options.length > 0;
  const listId = `${id}-suggestions`;

  function add(tag: string) {
    // Typed in full under any spelling or language → that term's preferred spelling; else the text as typed.
    const value = existingTerm(terms, tag) ?? tag.trim();
    if (!value || has.has(normalise(value))) return;
    onChange([...chosen, value]);
    setQuery(''); setDebounced(''); setActive(-1);
  }
  function choose(index: number) {
    const option = options[index];
    if (!option) return;
    add(option.kind === 'term' ? option.suggestion.term : option.text);
  }
  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      if (!options.length) return;
      setOpen(true);
      setActive((current) => (event.key === 'ArrowDown' ? (current + 1) % options.length : current <= 0 ? options.length - 1 : current - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (listOpen && active >= 0) choose(active);
      else if (typed) add(typed);
    } else if (event.key === 'Escape' && listOpen) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false); setActive(-1);
    }
  }

  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="font-medium">{t('staging.details.tags')}</legend>
      <ul aria-live="polite" className="flex flex-wrap gap-2">
        {chosen.map((tag) => (
          <li key={tag} className="flex items-center gap-1 rounded-full border border-control bg-paper ps-3">
            <span dir="auto">{tag}</span>
            <button type="button" className="inline-flex h-11 w-11 items-center justify-center rounded-full" aria-label={t('staging.details.removeTag', { tag })}
              onClick={() => onChange(chosen.filter((c) => c !== tag))}>
              <X size={14} aria-hidden />
            </button>
          </li>
        ))}
        {!chosen.length && <li className="text-sm text-muted">{t('staging.details.noTags')}</li>}
      </ul>
      <label htmlFor={`${id}-search`} className="block text-sm">{t('staging.details.searchTags')}</label>
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <SearchInput id={`${id}-search`} value={query} className={inputClass} autoComplete="off"
            role="combobox" aria-expanded={listOpen} aria-controls={listId} aria-autocomplete="list"
            aria-activedescendant={listOpen && active >= 0 ? `${listId}-${active}` : undefined}
            aria-describedby={`${id}-hint`}
            onChange={(e) => { setQuery(e.target.value); setOpen(true); setActive(-1); }}
            onFocus={() => setOpen(true)}
            onBlur={() => window.setTimeout(() => setOpen(false), 150)}
            onKeyDown={onKeyDown} />
          <ul id={listId} role="listbox" aria-label={t('staging.details.suggestions')} hidden={!listOpen}
            className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 space-y-0.5 overflow-y-auto rounded-lg border border-rule bg-paper p-1 shadow-lg">
            {listOpen && options.map((option, index) => (
              <li key={option.kind === 'term' ? option.suggestion.id : `new-${option.text}`} id={`${listId}-${index}`} role="option" aria-selected={index === active}
                onMouseDown={(e) => e.preventDefault()} onClick={() => choose(index)}
                className={cn('flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-3 text-start', index === active ? 'bg-accent-wash' : 'hover:bg-surface')}>
                {option.kind === 'term' ? (
                  <>
                    {option.suggestion.match === 'related' ? <Sparkles size={14} className="shrink-0 text-muted" aria-hidden /> : <Plus size={14} className="shrink-0" aria-hidden />}
                    <span className="min-w-0">
                      {[option.suggestion.he, option.suggestion.en].filter((n, i, all) => n && all.indexOf(n) === i).map((name, i) => (
                        <span key={name}>{i > 0 && <span aria-hidden className="text-muted"> · </span>}<bdi dir="auto">{name}</bdi></span>
                      ))}
                      {!option.suggestion.he && !option.suggestion.en && <bdi dir="auto">{option.suggestion.term}</bdi>}
                    </span>
                    {option.suggestion.match === 'related' && <span className="ms-auto shrink-0 text-xs text-muted">{t('staging.details.related')}</span>}
                  </>
                ) : (
                  <>
                    <Plus size={14} className="shrink-0" aria-hidden />
                    {/* The sentence around the typed text, which stays isolated in its own direction. */}
                    <span>{t('staging.details.addNew', { text: '\u0000' }).split('\u0000').map((part, i) => (
                      <span key={i}>{i > 0 && <bdi dir="auto" className="font-medium">{option.text}</bdi>}{part}</span>
                    ))}</span>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
        <button type="button" disabled={!typed || has.has(normalise(existingTerm(terms, typed) ?? typed))} onClick={() => add(typed)}
          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-control bg-paper px-4 font-medium text-ink hover:bg-surface disabled:opacity-50">
          <Plus size={16} aria-hidden />{t('staging.details.addTag')}
        </button>
      </div>
      <p id={`${id}-hint`} className="text-sm text-muted">{t(staff ? 'staging.details.tagsHintStaff' : 'staging.details.tagsHintMine')}</p>
    </fieldset>
  );
}
