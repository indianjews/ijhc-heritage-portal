'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Check, Globe, Loader2, Sparkles, X } from 'lucide-react';
import { buttonClass } from '@/components/primitives';
import { useMessages } from '@/lib/i18n/provider';
import type { BackgroundSource } from '@/lib/ai/background';
import { cn } from '@/lib/utils';

/**
 * One duplicate text waiting for an expert (/review/duplicates, 0046).
 *
 *   top        the record's media, its state, links to it
 *   start      the text on the record now
 *   end        the new text; what the AI found new; the editable draft
 *
 * The two columns are a grid, so they follow the reading direction: in
 * Hebrew the record's text is on the right (inline-start), in English on the
 * left. Every AI action is the expert's click, metered under the daily cap.
 */
export interface DuplicateCardProps {
  /** Under a section heading (24.12.2026): every heading one level down (h3/h4/h5). */
  nested?: boolean;
  id: string;
  item: { id: string; title: string; published: boolean };
  existingText: string;
  /** Which field the record's text came from. */
  existingIsDescription: boolean;
  newText: string;
  hasNewInfo: boolean | null;
  whatsNew: string[];
  draft: string | null;
  sources: BackgroundSource[];
  media: ReactNode;
}

type Busy = 'scan' | 'web' | 'approve' | 'reject' | null;

export function DuplicateCard(props: DuplicateCardProps) {
  const t = useMessages();
  const id = useId();
  const [H2, H3, H4] = (props.nested ? ['h3', 'h4', 'h5'] : ['h2', 'h3', 'h4']) as ['h2' | 'h3', 'h3' | 'h4', 'h4' | 'h5'];
  const [hasNewInfo, setHasNewInfo] = useState(props.hasNewInfo);
  const [whatsNew, setWhatsNew] = useState(props.whatsNew);
  const [sources, setSources] = useState(props.sources);
  const [text, setText] = useState(props.draft ?? [props.existingText, props.newText].filter(Boolean).join('\n\n'));
  const [busy, setBusy] = useState<Busy>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const doneRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => { if (done) doneRef.current?.focus(); }, [done]);

  async function call(path: string, body?: unknown) {
    const response = await fetch(`/api/duplicates/${props.id}/${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
    });
    const result = await response.json().catch(() => null);
    if (!result?.ok) throw new Error(result?.error?.message ?? t('error.didNotGoThrough'));
    return result.data;
  }

  async function run(kind: Exclude<Busy, null>, work: () => Promise<void>) {
    setBusy(kind);
    setError(null);
    setStatus(null);
    try { await work(); }
    catch (e) { setError(e instanceof Error ? e.message : t('error.didNotGoThrough')); }
    finally { setBusy(null); }
  }

  const scan = () => run('scan', async () => {
    const data = await call('scan-merge') as { hasNewInfo: boolean; whatsNew: string[]; mergedDraft: string };
    setHasNewInfo(data.hasNewInfo);
    setWhatsNew(data.whatsNew);
    if (data.mergedDraft) setText(data.mergedDraft);
    setStatus(t(data.hasNewInfo ? 'dup.scanned' : 'dup.scannedNothing'));
  });
  const web = () => run('web', async () => {
    const data = await call('web-enrich', { draft: text }) as { enrichedDraft: string; sources: BackgroundSource[] };
    setText(data.enrichedDraft);
    setSources(data.sources);
    setStatus(t('dup.enriched', { count: data.sources.length }));
  });
  const approve = () => run('approve', async () => {
    if (!text.trim()) throw new Error(t('dup.err.empty'));
    await call('approve', { text });
    setDone(t('dup.approved', { title: props.item.title }));
  });
  const reject = () => run('reject', async () => {
    await call('reject');
    setDone(t('dup.rejected', { title: props.item.title }));
  });

  if (done) {
    return <p ref={doneRef} role="status" tabIndex={-1} className="card p-5 text-sage">{done}</p>;
  }

  const titleId = `${id}-title`;
  return (
    <article aria-labelledby={titleId} className="card min-w-0 p-5 sm:p-6">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <H2 id={titleId} dir="auto" className="me-auto min-w-0 break-words font-display text-xl">{props.item.title}</H2>
        <span className={cn('rounded-full px-3 py-1 text-sm', props.item.published ? 'bg-sage-wash text-sage' : 'bg-paper-2 text-muted')}>
          {t(props.item.published ? 'dup.published' : 'dup.inReview')}
        </span>
      </header>
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <Link href={`/review/${props.item.id}`} className="underline underline-offset-2">{t('dup.openReview')}</Link>
        {props.item.published && <Link href={`/portal/${props.item.id}`} className="underline underline-offset-2">{t('dup.openPublic')}</Link>}
      </p>

      <div className="mt-4">{props.media}</div>

      <div className="mt-5 grid min-w-0 gap-5 md:grid-cols-2">
        <section aria-labelledby={`${id}-existing`} data-column="start" className="min-w-0 rounded-lg border border-rule bg-paper-2 p-4">
          <H3 id={`${id}-existing`} className="font-medium">
            {t(props.existingIsDescription ? 'dup.existingDescription' : 'dup.existingContributor')}
          </H3>
          <p dir="auto" className="mt-2 whitespace-pre-wrap break-words text-start">{props.existingText || t('dup.noExistingText')}</p>
        </section>

        <section aria-labelledby={`${id}-new`} data-column="end" className="min-w-0 rounded-lg border border-control p-4">
          <H3 id={`${id}-new`} className="font-medium">{t('dup.newText')}</H3>
          <p dir="auto" className="mt-2 whitespace-pre-wrap break-words text-start">{props.newText}</p>

          {hasNewInfo === false && (
            <p className="mt-3 rounded-lg border-s-4 border-caution bg-accent-wash px-3 py-2 text-sm font-medium text-caution">{t('dup.noNewInfo')}</p>
          )}
          {whatsNew.length > 0 && (
            <>
              <H4 className="mt-4 text-sm font-medium">{t('dup.whatsNew')}</H4>
              <ul className="mt-1 list-disc ps-6 text-sm">{whatsNew.map((line, index) => <li key={index} dir="auto">{line}</li>)}</ul>
            </>
          )}

          <label htmlFor={`${id}-draft`} className="mt-4 block text-sm font-medium">{t('dup.draft')}</label>
          <p id={`${id}-draft-hint`} className="text-sm text-muted">{t('dup.draftHint')}</p>
          <textarea
            id={`${id}-draft`}
            dir="auto"
            rows={10}
            value={text}
            disabled={busy !== null}
            aria-describedby={`${id}-draft-hint`}
            onChange={(e) => setText(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-control bg-paper px-3 py-2 text-start"
          />
          {sources.length > 0 && (
            <>
              <H4 className="mt-3 text-sm font-medium">{t('dup.sources')}</H4>
              <ul className="mt-1 space-y-1 text-sm">
                {sources.map((source) => (
                  <li key={source.url}>
                    <a href={source.url} dir="auto" className="break-words underline underline-offset-2" rel="noopener noreferrer">{source.title || source.url}</a>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>

      <div role="group" aria-label={t('dup.actions', { title: props.item.title })} className="mt-5 flex flex-wrap gap-3">
        <button type="button" className={buttonClass('quiet')} disabled={busy !== null} onClick={scan}>
          {busy === 'scan' ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Sparkles size={18} aria-hidden />}
          {t('dup.scanMerge')}
        </button>
        <button type="button" className={buttonClass('quiet')} disabled={busy !== null} onClick={web}>
          {busy === 'web' ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Globe size={18} aria-hidden />}
          {t('dup.webEnrich')}
        </button>
        <button type="button" className={buttonClass('primary')} disabled={busy !== null} onClick={approve}>
          {busy === 'approve' ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Check size={18} aria-hidden />}
          {t('dup.approve')}
        </button>
        <button type="button" disabled={busy !== null} onClick={reject}
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-critical px-4 font-medium text-critical transition-colors hover:bg-critical/8 disabled:opacity-50">
          {busy === 'reject' ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <X size={18} aria-hidden />}
          {t('dup.reject')}
        </button>
      </div>
      <p role="status" aria-live="polite" className="mt-3 text-sm">{busy ? t('dup.working') : status ?? ''}</p>
      {error && <p role="alert" className="mt-2 text-sm text-critical">{error}</p>}
    </article>
  );
}
