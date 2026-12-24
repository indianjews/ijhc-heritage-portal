'use client';

import { SearchInput } from '@/components/search-input';
import { useEffect, useId, useRef, useState } from 'react';
import { Check, ImageOff, Loader2, Pencil, Search, Sparkles, X } from 'lucide-react';
import { Modal } from '@/components/staging/modal';
import { useMessages } from '@/lib/i18n/provider';
import {
  NO_IMAGE, automaticPick, matchesImageSearch,
  type ArchiveImageResult, type BannerChoice, type BannerDisplay, type PoolImage, type Scrim,
} from '@/lib/my-space/banner';

/**
 * The top of My Space (0054): a landscape from public/images/ under a
 * museum-palette scrim computed for that photograph (every word ≥ 4.5:1), or
 * the indigo gradient. The person's name at the writing-start side; at the far
 * corners, unframed counts (top) and a pencil-only button (bottom) that opens
 * the picker: the curated photographs (filtered by name), "Automatic", "No
 * image", and — as you type — every published photograph of the archive
 * (GET /api/my-space/banner-images, debounced), stored as item:<uuid> (0055).
 */
const DEBOUNCE_MS = 300;
const SHADOW = '[text-shadow:0_1px_3px_rgba(0,0,0,0.55)]';

function scrimStyle(scrim: Scrim) {
  const hex = scrim.color.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return { backgroundColor: `rgba(${r}, ${g}, ${b}, ${scrim.alpha})` };
}

export function MySpaceBanner({ name, approved, pending, userId, lang, initialChoice, initialDisplay, pool, editable }: {
  name: string;
  approved: number;
  pending: number;
  userId: string;
  lang: string;
  initialChoice: BannerChoice;
  initialDisplay: BannerDisplay;
  pool: PoolImage[];
  editable: boolean;
}) {
  const t = useMessages();
  const id = useId();
  const [choice, setChoice] = useState<BannerChoice>(initialChoice);
  const [display, setDisplay] = useState<BannerDisplay>(initialDisplay);
  const [picking, setPicking] = useState(false);
  const [announce, setAnnounce] = useState('');
  const label = (image: { nameEn: string; nameHe: string }) => (lang === 'he' ? image.nameHe : image.nameEn);
  const photo = display.kind === 'image' ? display : null;

  return (
    <div data-my-space-banner data-scrim={photo ? photo.scrim.family : 'gradient'}
      className="rd-on-dark relative isolate overflow-hidden rounded-2xl text-white shadow-sm">
      {photo ? (
        <>
          {/* Decorative: the landscape behind the name. Its name is in the picker. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.src} alt="" className="absolute inset-0 -z-20 h-full w-full object-cover" />
          <div aria-hidden data-scrim-layer className="absolute inset-0 -z-10" style={scrimStyle(photo.scrim)} />
        </>
      ) : (
        <div aria-hidden data-gradient className="absolute inset-0 -z-10 bg-[linear-gradient(135deg,#1B2A4A_0%,#283C63_100%)]">
          <span className="absolute -end-16 -top-24 h-64 w-64 rounded-full border border-[#C59B27]/40" />
        </div>
      )}
      <span aria-hidden className="absolute inset-x-0 bottom-0 h-px bg-[#C59B27]" />

      <div className="grid min-h-[13rem] grid-cols-[1fr_auto] gap-4 p-5 sm:min-h-[15rem] sm:p-7">
        <div className={`self-center ${SHADOW}`}>
          <p className="text-sm font-medium tracking-[0.14em] text-[#F2B36B] uppercase">{t('my.title')}</p>
          <h1 className="mt-1 font-display text-3xl leading-tight sm:text-5xl"><bdi dir="auto">{name}</bdi></h1>
          <p className="mt-2 max-w-md text-white">{t('banner.subtitle')}</p>
        </div>

        <div className="flex flex-col items-end justify-between gap-6">
          <table data-banner-counts className={`border-separate border-spacing-x-3 border-spacing-y-0 text-end ${SHADOW}`}>
            <caption className="sr-only">{t('banner.countsCaption')}</caption>
            <thead>
              <tr className="text-sm font-medium text-[#F2B36B]">
                <td className="ps-0">{t('banner.items')}</td>
                <th scope="col" className="font-medium">{t('banner.approved')}</th>
                <th scope="col" className="pe-0 font-medium">{t('banner.pending')}</th>
              </tr>
            </thead>
            <tbody>
              <tr className="font-display text-3xl text-white sm:text-4xl">
                <td className="ps-0" />
                <td>{approved}</td>
                <td className="pe-0">{pending}</td>
              </tr>
            </tbody>
          </table>

          {editable && (
            <button type="button" onClick={() => setPicking(true)} aria-label={t('banner.edit')} title={t('banner.edit')}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-white/60 bg-[#1B2A4A]/60 text-white hover:bg-[#1B2A4A]/85">
              <Pencil size={18} aria-hidden />
            </button>
          )}
        </div>
      </div>
      <p aria-live="polite" className="sr-only">{announce}</p>

      {picking && (
        <BannerPicker
          id={id} pool={pool} choice={choice} userId={userId} label={label}
          onClose={() => setPicking(false)}
          onSaved={(next, shown) => {
            setChoice(next);
            setDisplay(shown);
            setPicking(false);
            setAnnounce(t('banner.saved'));
          }}
        />
      )}
    </div>
  );
}

function BannerPicker({ id, pool, choice, userId, label, onClose, onSaved }: {
  id: string;
  pool: PoolImage[];
  choice: BannerChoice;
  userId: string;
  label: (image: { nameEn: string; nameHe: string }) => string;
  onClose: () => void;
  onSaved: (choice: BannerChoice, display: BannerDisplay) => void;
}) {
  const t = useMessages();
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = pool.filter((image) => matchesImageSearch(image, query));
  const auto = automaticPick(userId, pool);
  const [archive, setArchive] = useState<{ query: string; results: ArchiveImageResult[]; failed?: boolean } | null>(null);
  const wanted = query.trim();
  const searching = wanted.length >= 2 && archive?.query !== wanted;

  // The archive's photographs, a moment after typing stops. Stale answers are dropped.
  useEffect(() => {
    if (wanted.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/my-space/banner-images?q=${encodeURIComponent(wanted)}`, { signal: controller.signal });
        const body = await response.json().catch(() => null);
        setArchive({ query: wanted, results: response.ok && body?.ok ? body.data.results : [], failed: !response.ok || !body?.ok });
      } catch (error) {
        if ((error as Error).name !== 'AbortError') setArchive({ query: wanted, results: [], failed: true });
      }
    }, DEBOUNCE_MS);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [wanted]);
  const archiveResults = wanted.length >= 2 && archive?.query === wanted ? archive : null;

  async function choose(next: BannerChoice) {
    setBusy(next ?? 'auto');
    setError(null);
    try {
      const response = await fetch('/api/my-space/banner', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image: next }) });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) { setError(body?.error?.message ?? t('error.didNotGoThrough')); return; }
      onSaved(body.data.choice ?? null, body.data.display);
    } catch {
      setError(t('error.didNotGoThrough'));
    } finally {
      setBusy(null);
    }
  }

  const option = (current: boolean) => `relative flex min-h-11 w-full flex-col overflow-hidden rounded-xl border-2 text-start disabled:opacity-60 ${current ? 'border-[#B8500E] bg-[var(--rd-tint)]' : 'border-[var(--color-rule)] bg-[var(--rd-card)] hover:border-[var(--color-control)]'}`;
  const currentBadge = <span className="absolute end-2 top-2 inline-flex items-center gap-1 rounded-full bg-[#B8500E] px-2 py-0.5 text-xs font-medium text-white"><Check size={12} aria-hidden />{t('banner.current')}</span>;

  return (
    <Modal title={t('banner.pickerTitle')} onClose={onClose} closeDisabled={busy !== null} initialFocus={searchRef}>
      <div className="space-y-4">
        <div>
          <label htmlFor={`${id}-search`} className="mb-1.5 block font-medium">{t('banner.search')}</label>
          {/* The icon in its own slot, never over the text; the text scrolls inside the field however long it is. */}
          <div data-search-field className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-[var(--color-control)] bg-[var(--rd-card)] ps-3">
            <Search size={16} className="shrink-0 text-[var(--rd-muted)]" aria-hidden />
            <SearchInput id={`${id}-search`} ref={searchRef} value={query} onChange={(e) => setQuery(e.target.value)}
              aria-describedby={`${id}-search-hint`}
              className="min-h-11 w-full min-w-0 flex-1 rounded-md border-0 bg-transparent px-1 text-[var(--rd-text)] [&::-webkit-search-cancel-button]:hidden" />
            {query && (
              <button type="button" onClick={() => { setQuery(''); searchRef.current?.focus(); }} aria-label={t('banner.clearSearch')}
                className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md text-[var(--rd-muted)] hover:text-[var(--rd-text)]">
                <X size={16} aria-hidden />
              </button>
            )}
          </div>
          <p id={`${id}-search-hint`} className="mt-1 text-sm text-[var(--rd-muted)]">{t('banner.searchHint')}</p>
        </div>

        <div role="group" aria-label={t('banner.options')} className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <button type="button" aria-pressed={choice === null} disabled={busy !== null} onClick={() => choose(null)} className={option(choice === null)}>
            <span aria-hidden className="flex aspect-[16/9] w-full items-center justify-center bg-[linear-gradient(135deg,#1B2A4A,#283C63)] text-[#F2B36B]">
              {busy === 'auto' ? <Loader2 size={22} className="animate-spin" /> : <Sparkles size={22} />}
            </span>
            <span className="px-2 py-1.5 font-medium text-[var(--rd-text)]">{t('banner.automatic')}</span>
            {auto && <span className="px-2 pb-2 text-xs text-[var(--rd-muted)]"><bdi dir="auto">{label(auto)}</bdi></span>}
            {choice === null && currentBadge}
          </button>
          <button type="button" aria-pressed={choice === NO_IMAGE} disabled={busy !== null} onClick={() => choose(NO_IMAGE)} className={option(choice === NO_IMAGE)}>
            <span aria-hidden className="flex aspect-[16/9] w-full items-center justify-center bg-[linear-gradient(135deg,#1B2A4A,#283C63)] text-white">
              {busy === NO_IMAGE ? <Loader2 size={22} className="animate-spin" /> : <ImageOff size={22} />}
            </span>
            <span className="px-2 py-1.5 font-medium text-[var(--rd-text)]">{t('banner.noImage')}</span>
            {choice === NO_IMAGE && currentBadge}
          </button>
          {shown.map((image) => {
            const current = choice === image.file;
            return (
              <button key={image.file} type="button" aria-pressed={current} disabled={busy !== null} onClick={() => choose(image.file)} className={option(current)} data-banner-option={image.file}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/images/${image.file}`} alt="" loading="lazy" className="aspect-[16/9] w-full object-cover" />
                <span className="flex items-center gap-1.5 px-2 py-1.5 font-medium text-[var(--rd-text)]">
                  {busy === image.file && <Loader2 size={14} className="animate-spin" aria-hidden />}<bdi dir="auto">{label(image)}</bdi>
                </span>
                {current && currentBadge}
              </button>
            );
          })}
        </div>
        {!shown.length && <p className="text-[var(--rd-muted)]">{pool.length ? t('banner.noMatch') : t('banner.emptyPool')}</p>}

        {wanted.length >= 2 && (
          <section aria-labelledby={`${id}-archive`} data-archive-results className="space-y-2 border-t border-[var(--color-rule)] pt-3">
            <h3 id={`${id}-archive`} className="font-medium text-[var(--rd-indigo)]">{t('banner.fromArchive')}</h3>
            <p role="status" aria-live="polite" className="text-sm text-[var(--rd-muted)]">
              {searching ? t('banner.searching')
                : archiveResults?.failed ? t('banner.archiveFailed')
                  : archiveResults?.results.length ? t('banner.archiveCount', { count: archiveResults.results.length })
                    : t('banner.archiveNone')}
            </p>
            {archiveResults && archiveResults.results.length > 0 && (
              <div role="group" aria-label={t('banner.fromArchive')} className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {archiveResults.results.map((result) => {
                  const value = `item:${result.id}`;
                  const current = choice === value;
                  return (
                    <button key={result.id} type="button" aria-pressed={current} disabled={busy !== null} onClick={() => choose(value)} className={option(current)} data-archive-option={result.id}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={result.thumb} alt="" loading="lazy" className="aspect-[16/9] w-full object-cover" />
                      <span className="flex items-center gap-1.5 px-2 pt-1.5 font-medium text-[var(--rd-text)]">
                        {busy === value && <Loader2 size={14} className="animate-spin" aria-hidden />}<bdi dir="auto" className="line-clamp-2">{result.title}</bdi>
                      </span>
                      {result.place && <span className="px-2 pb-2 text-xs text-[var(--rd-muted)]"><bdi dir="auto">{result.place}</bdi></span>}
                      {current && currentBadge}
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        )}
        {error && <p role="alert" className="font-medium text-critical">{error}</p>}
        <div className="flex justify-end border-t border-[var(--color-rule)] pt-4">
          <button type="button" onClick={onClose} disabled={busy !== null}
            className="inline-flex min-h-11 items-center rounded-full border border-[var(--color-control)] bg-[var(--rd-card)] px-5 font-medium text-[var(--rd-indigo)] hover:bg-[var(--rd-tint)]">
            {t('banner.close')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
