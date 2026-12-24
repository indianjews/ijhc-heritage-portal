'use client';

import { SearchInput } from '@/components/search-input';
import { useId, useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';
import { categoryKey } from '@/lib/i18n/labels';
import type { ItemCategory } from '@/lib/types';
import type { DraftTree, TreeOperation } from '@/lib/staging/tree';
import { nodeEffective, type Selection } from '@/lib/staging/view';
import { normalise } from '@/lib/vocabulary/thesaurus';
import { cn } from '@/lib/utils';

/**
 * Pane 3: the selected folder's or item's own note, category, tags and
 * exclusion, and — computed live with the same engine the publish uses —
 * what it will publish with: the text from the root down, the closest
 * category and where it comes from, every tag above it, and whether it is
 * included. Tags come only from the archive vocabulary, so a save never fails
 * on them.
 */
type Term = { id: string; term: string; variants: string[] };
const inputClass = 'min-h-11 w-full rounded-lg border border-control bg-paper px-3 py-2 text-start';

export function DetailsPane({ tree, selection, categories, terms, onOperation, editable }: {
  tree: DraftTree;
  selection: Selection;
  categories: string[];
  terms: Term[];
  onOperation: (operation: TreeOperation) => boolean;
  editable: boolean;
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
          onChange={(e) => update({ category: e.target.value || null })}>
          <option value="">{t('staging.details.inherit')}</option>
          {categories.map((value) => <option key={value} value={value}>{label(value)}</option>)}
        </select>
      </div>

      <TagChooser terms={terms} chosen={node.tags} disabled={!editable} onChange={(tags) => update({ tags })} />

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
              {effective.category ? label(effective.category) : t('staging.effective.noCategory')}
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
 * Choosing tags from the vocabulary only: a search field and a list of
 * matching terms (by any spelling; the preferred one is what is kept), the
 * chosen ones as removable chips. Nothing typed becomes a tag on its own.
 */
export function TagChooser({ terms, chosen, disabled, onChange }: { terms: Term[]; chosen: string[]; disabled: boolean; onChange: (tags: string[]) => void }) {
  const t = useMessages();
  const id = useId();
  const [query, setQuery] = useState('');
  const has = useMemo(() => new Set(chosen.map((c) => normalise(c))), [chosen]);
  const needle = normalise(query);
  const matches = needle
    ? terms.filter((term) => !has.has(normalise(term.term)) && [term.term, ...term.variants].some((v) => normalise(v).includes(needle))).slice(0, 30)
    : [];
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
      <SearchInput id={`${id}-search`} value={query} className={inputClass} onChange={(e) => setQuery(e.target.value)}
        aria-describedby={`${id}-hint`} />
      <p id={`${id}-hint`} className="text-sm text-muted">{t('staging.details.tagsHint')}</p>
      {needle && (
        <ul className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-rule bg-paper p-1">
          {matches.map((term) => (
            <li key={term.id}>
              <button type="button" className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-start hover:bg-surface"
                onClick={() => { onChange([...chosen, term.term]); setQuery(''); }}>
                <Plus size={14} aria-hidden /><span dir="auto">{term.term}</span>
                {!normalise(term.term).includes(needle) && <span className="text-sm text-muted" dir="auto">({term.variants.find((v) => normalise(v).includes(needle))})</span>}
              </button>
            </li>
          ))}
          {!matches.length && <li className="p-3 text-sm text-muted">{t('staging.details.noMatch')}</li>}
        </ul>
      )}
    </fieldset>
  );
}

