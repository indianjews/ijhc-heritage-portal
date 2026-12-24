'use client';

import { SearchInput } from '@/components/search-input';
import { useId, useMemo, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Hourglass, Loader2, Search } from 'lucide-react';
import { Modal } from '@/components/staging/modal';
import { useMessages } from '@/lib/i18n/provider';
import type { MyItem } from '@/lib/items/queries';
import { createShare, shareUrl, type MyShareLink } from '@/lib/sharing/client';
import { normaliseTag } from '@/lib/sharing/engine';
import { previewTagMatch, shareEligibility, shareableTagList } from '@/lib/sharing/preview';
import { MAX_TAG_FILTERS } from '@/lib/sharing/schema';

/**
 * Making a family share link from My Space (PR 4 of 4), in one dialog for the
 * three kinds: one item, the basket's selection, or tags (AND by default, OR
 * once two tags are chosen, with a live count computed by the same rules the
 * server resolves with). It creates the link through POST /api/my-shares,
 * then shows the address with "Copy link" and "Open link".
 */
export type ShareRequest =
  | { mode: 'single'; item: MyItem }
  | { mode: 'selection'; items: MyItem[] }
  | { mode: 'tags'; items: MyItem[]; initialTag?: string };

const field = 'min-h-11 w-full rounded-lg border border-[var(--color-control)] bg-[var(--rd-card)] px-3';
const quiet = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-[var(--color-control)] bg-[var(--rd-card)] px-5 font-medium text-[var(--rd-indigo)] hover:bg-[var(--rd-tint)] disabled:opacity-50';
const cta = 'rd-cta inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 font-medium disabled:opacity-60';

export function ShareDialog({ request, canShareUnapproved, onCreated, onClose }: {
  request: ShareRequest;
  canShareUnapproved: boolean;
  onCreated: (link: MyShareLink) => void;
  onClose: (result: { created: boolean; clearSelection: boolean }) => void;
}) {
  const t = useMessages();
  const id = useId();
  const titleRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<MyShareLink | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  // Tags mode.
  const allTags = useMemo(() => (request.mode === 'tags' ? shareableTagList(request.items, canShareUnapproved) : []), [request, canShareUnapproved]);
  const [tags, setTags] = useState<string[]>(() => {
    if (request.mode !== 'tags' || !request.initialTag) return [];
    const wanted = normaliseTag(request.initialTag);
    const found = allTags.find((tag) => normaliseTag(tag) === wanted);
    return found ? [found] : [];
  });
  const [match, setMatch] = useState<'and' | 'or'>('and');
  const [tagSearch, setTagSearch] = useState('');
  const effectiveMatch = tags.length >= 2 ? match : 'and';
  const preview = request.mode === 'tags' ? previewTagMatch(request.items, tags, effectiveMatch, canShareUnapproved) : null;
  const visibleTags = tagSearch.trim()
    ? allTags.filter((tag) => normaliseTag(tag).includes(normaliseTag(tagSearch)))
    : allTags;

  const kinds = request.mode === 'single'
    ? [shareEligibility(request.item, canShareUnapproved)]
    : request.mode === 'selection' ? request.items.map((item) => shareEligibility(item, canShareUnapproved)) : [];
  const publishedCount = kinds.filter((kind) => kind === 'published').length;
  const filesOnlyCount = kinds.filter((kind) => kind === 'files-only').length;

  const heading = created ? t('myshare.ready')
    : request.mode === 'single' ? t('myshare.dialog.single')
      : request.mode === 'selection' ? t('myshare.dialog.selection', { count: request.items.length })
        : t('myshare.dialog.tags');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (request.mode === 'tags' && tags.length === 0) { setError(t('myshare.tags.needOne')); return; }
    setBusy(true);
    setError(null);
    const label = title.trim() || undefined;
    const body = request.mode === 'single' ? { mode: 'single', itemId: request.item.id, title: label }
      : request.mode === 'selection' ? { mode: 'selection', itemIds: request.items.map((item) => item.id), title: label }
        : { mode: 'tags', tagFilters: tags, tagMatchMode: effectiveMatch, title: label };
    const answer = await createShare(body, t('error.didNotGoThrough'));
    setBusy(false);
    if (!answer.ok) { setError(answer.message); return; }
    setCreated(answer.data);
    onCreated(answer.data);
    requestAnimationFrame(() => urlRef.current?.focus());
  }

  async function copy() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(shareUrl(created.path));
      setCopied(t('myshare.copied'));
    } catch {
      urlRef.current?.select();
      setCopied(t('myshare.copyManually'));
    }
  }

  function toggleTag(tag: string) {
    setTags((current) => (current.includes(tag) ? current.filter((value) => value !== tag) : [...current, tag]));
  }

  const close = (clearSelection: boolean) => onClose({ created: Boolean(created), clearSelection });

  return (
    <Modal title={heading} onClose={() => close(false)} closeDisabled={busy} initialFocus={request.mode === 'tags' ? undefined : titleRef}>
      {created ? (
        <div className="space-y-4">
          <p role="status" className="text-[var(--rd-text)]">{t('myshare.readyBody')}</p>
          <div>
            <label htmlFor={`${id}-url`} className="mb-1.5 block font-medium">{t('myshare.url')}</label>
            <input id={`${id}-url`} ref={urlRef} readOnly dir="ltr" value={shareUrl(created.path)} onFocus={(e) => e.currentTarget.select()} className={`${field} font-mono text-sm`} />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className={cta} onClick={copy}><Copy size={16} aria-hidden />{t('myshare.copy')}</button>
            <a href={created.path} target="_blank" rel="noopener noreferrer" className={quiet}>
              <ExternalLink size={16} aria-hidden />{t('myshare.open')}<span className="sr-only">{t('myshare.newTab')}</span>
            </a>
            <p aria-live="polite" className="inline-flex items-center gap-1 text-sm font-medium text-[var(--rd-indigo)]">
              {copied && <><Check size={15} aria-hidden />{copied}</>}
            </p>
          </div>
          <div className="flex flex-wrap justify-end gap-3 border-t border-[var(--color-rule)] pt-4">
            {request.mode === 'selection' ? (
              <>
                <button type="button" className={quiet} onClick={() => close(false)}>{t('myshare.keepSelection')}</button>
                <button type="button" className={cta} onClick={() => close(true)}>{t('myshare.doneClear')}</button>
              </>
            ) : (
              <button type="button" className={cta} onClick={() => close(false)}>{t('myshare.done')}</button>
            )}
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          {request.mode === 'tags' && (
            <TagPicker
              id={id} allTags={allTags} visibleTags={visibleTags} tags={tags} onToggle={toggleTag}
              search={tagSearch} onSearch={setTagSearch} match={match} onMatch={setMatch}
            />
          )}

          <div>
            <label htmlFor={`${id}-title`} className="mb-1.5 block font-medium">{t('myshare.titleLabel')}</label>
            <input id={`${id}-title`} ref={titleRef} dir="auto" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)}
              aria-describedby={`${id}-title-hint`} className={field} />
            <p id={`${id}-title-hint`} className="mt-1 text-sm text-[var(--rd-muted)]">{t('myshare.titleHint')}</p>
          </div>

          {request.mode === 'tags' ? (
            <p role="status" aria-live="polite" className={`rounded-lg px-3 py-2 ${tags.length && preview?.total === 0 ? 'border border-[#9a420b] bg-[var(--rd-tint)] text-[#9a420b]' : 'bg-[var(--rd-tint)] text-[var(--rd-text)]'}`}>
              {!tags.length ? t('myshare.tags.chooseHint')
                : preview!.total === 0 ? t('myshare.tags.none')
                  : canShareUnapproved && preview!.filesOnly > 0
                    ? t('myshare.tags.matchesBoth', { published: preview!.published, filesOnly: preview!.filesOnly })
                    : t('myshare.tags.matches', { published: preview!.published })}
            </p>
          ) : (
            <div className="space-y-2 rounded-lg bg-[var(--rd-tint)] px-3 py-2 text-[var(--rd-text)]">
              <p>
                {request.mode === 'single'
                  ? t(publishedCount ? 'myshare.summary.singlePublished' : 'myshare.summary.singleFilesOnly')
                  : t('myshare.summary.selection', { published: publishedCount, filesOnly: filesOnlyCount })}
              </p>
              {filesOnlyCount > 0 && (
                <p className="flex items-start gap-2 text-sm"><Hourglass size={15} className="mt-0.5 shrink-0" aria-hidden />{t('myshare.filesOnlyNote')}</p>
              )}
            </div>
          )}

          {error && <p role="alert" className="font-medium text-critical">{error}</p>}

          <div className="flex flex-wrap justify-end gap-3 border-t border-[var(--color-rule)] pt-4">
            <button type="button" className={quiet} disabled={busy} onClick={() => close(false)}>{t('staging.dialog.cancel')}</button>
            <button type="submit" className={cta} disabled={busy}>
              {busy && <Loader2 size={16} className="animate-spin" aria-hidden />}{t('myshare.create')}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function TagPicker({ id, allTags, visibleTags, tags, onToggle, search, onSearch, match, onMatch }: {
  id: string; allTags: string[]; visibleTags: string[]; tags: string[]; onToggle: (tag: string) => void;
  search: string; onSearch: (value: string) => void; match: 'and' | 'or'; onMatch: (value: 'and' | 'or') => void;
}) {
  const t = useMessages();
  const full = tags.length >= MAX_TAG_FILTERS;
  if (!allTags.length) return <p className="rounded-lg bg-[var(--rd-tint)] px-3 py-2">{t('myshare.tags.noTags')}</p>;
  return (
    <div className="space-y-3">
      {allTags.length > 8 && (
        <div>
          <label htmlFor={`${id}-tag-search`} className="mb-1.5 block font-medium">{t('myshare.tags.search')}</label>
          <span className="relative block">
            <Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-[var(--rd-muted)]" aria-hidden />
            <SearchInput id={`${id}-tag-search`} value={search} onChange={(e) => onSearch(e.target.value)} className={`${field} ps-9`} />
          </span>
        </div>
      )}
      <fieldset>
        <legend className="mb-2 font-medium">{t('myshare.tags.legend')}</legend>
        <div className="flex max-h-56 flex-wrap gap-2 overflow-y-auto p-0.5">
          {visibleTags.map((tag) => {
            const on = tags.includes(tag);
            return (
              <label key={tag} className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-4 ${on ? 'border-[var(--rd-indigo)] bg-[var(--rd-indigo)] text-white' : 'border-[var(--color-control)] bg-[var(--rd-card)] text-[var(--rd-text)]'}`}>
                <input type="checkbox" checked={on} disabled={!on && full} onChange={() => onToggle(tag)} className="h-4 w-4 accent-[#b8500e]" />
                <span dir="auto">{tag}</span>
              </label>
            );
          })}
          {!visibleTags.length && <p className="text-[var(--rd-muted)]">{t('myshare.tags.noneFound')}</p>}
        </div>
        {full && <p className="mt-2 text-sm text-[var(--rd-muted)]">{t('myshare.tags.max', { max: MAX_TAG_FILTERS })}</p>}
      </fieldset>
      {tags.length >= 2 && (
        <fieldset className="rounded-lg border border-[var(--color-rule)] p-3">
          <legend className="px-1 font-medium">{t('myshare.tags.matchLegend')}</legend>
          <div className="flex flex-col gap-1">
            {(['and', 'or'] as const).map((value) => (
              <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2">
                <input type="radio" name={`${id}-match`} value={value} checked={match === value} onChange={() => onMatch(value)} className="h-4 w-4 accent-[#b8500e]" />
                {t(value === 'and' ? 'myshare.tags.all' : 'myshare.tags.any')}
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </div>
  );
}
