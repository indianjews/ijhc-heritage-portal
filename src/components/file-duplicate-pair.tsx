'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Copy, FileText, X } from 'lucide-react';
import { DecisionDialog, RecycleBinIcon } from '@/components/review-decision-buttons';
import { StatusPill } from '@/components/primitives';
import { useMessages } from '@/lib/i18n/provider';
import type { ItemStatus } from '@/lib/types';
import { formatDate } from '@/lib/utils';

/**
 * One identical-file pair on /review/duplicates (24.12.2026): the original and
 * the later copy side by side, pictures first, then whether the copy brings
 * words to compare or is the same file only. The reviewer keeps the original
 * and moves the copy to the bin, rejects the copy, or keeps both (the pair is
 * then resolved as "not a duplicate" and not shown again).
 *
 * Bin and reject ask first (the shared DecisionDialog); every outcome is
 * announced and takes focus. The routes are the existing ones and gate
 * themselves: DELETE /api/items/[id]/review, POST /api/items/[id]/reject,
 * POST /api/items/[id]/duplicates.
 */
export interface PairSide { id: string; title: string; status: ItemStatus; createdAt: string; media: ReactNode }

export function FileDuplicatePair({ pairId, original, duplicate, text, duplicateText, canDecide }: {
  pairId: string;
  original: PairSide;
  duplicate: PairSide;
  text: 'new_text' | 'file_only';
  duplicateText: string | null;
  /** Whether this expert may bin or reject the copy (canEditRecord); keeping both needs no more than being an expert. */
  canDecide: boolean;
}) {
  const t = useMessages();
  const id = useId();
  const [asking, setAsking] = useState<'bin' | 'reject' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const doneRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!done) return;
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => doneRef.current?.focus()); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [done]);

  async function send(kind: 'bin' | 'reject' | 'keep') {
    setBusy(true); setError(null);
    try {
      const response = kind === 'bin'
        ? await fetch(`/api/items/${duplicate.id}/review`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: `Duplicate of ${original.id}` }) })
        : kind === 'reject'
          ? await fetch(`/api/items/${duplicate.id}/reject`, { method: 'POST' })
          : await fetch(`/api/items/${duplicate.id}/duplicates`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pairId, resolution: 'not_duplicate' }) });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) throw new Error(body?.error?.message ?? t('error.didNotGoThrough'));
      setAsking(null);
      setDone(t(kind === 'bin' ? 'dup.files.binned' : kind === 'reject' ? 'dup.files.rejected' : 'dup.files.kept'));
    } catch (e) {
      setError(e instanceof Error ? e.message : t('error.didNotGoThrough'));
    } finally {
      setBusy(false);
    }
  }

  const side = (role: 'original' | 'duplicate', record: PairSide) => (
    <div data-pair-side={role} className="min-w-0 rounded-xl border border-rule-strong bg-paper p-3">
      <p className="text-xs font-medium text-muted">{t(role === 'original' ? 'dup.files.original' : 'dup.files.duplicate')}</p>
      <div className="mt-2 aspect-[4/3] overflow-hidden rounded-lg bg-paper-2">{record.media}</div>
      <h4 className="mt-2"><Link href={`/review/${record.id}`} dir="auto" className="inline-flex min-h-11 items-center break-words font-medium underline underline-offset-2">{record.title}</Link></h4>
      <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
        <StatusPill status={record.status} />
        <span>{t('dup.files.uploaded', { date: formatDate(record.createdAt) })}</span>
      </p>
    </div>
  );

  return (
    <article id={`pair-${pairId}`} aria-labelledby={`${id}-title`} data-file-pair={text} className="card scroll-mt-6 p-4 sm:p-5">
      <h3 id={`${id}-title`} className="flex flex-wrap items-center gap-2 font-display text-lg">
        <Copy size={18} aria-hidden className="shrink-0 text-primary-strong" />
        <span dir="auto" className="min-w-0 break-words">{t('dup.files.pairTitle', { title: duplicate.title })}</span>
      </h3>
      <p className={`mt-2 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium ${text === 'new_text' ? 'bg-accent-wash text-caution' : 'bg-paper-2 text-ink'}`}>
        {text === 'new_text' ? <FileText size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
        {t(text === 'new_text' ? 'dup.files.newText' : 'dup.files.fileOnly')}
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {side('original', original)}
        {side('duplicate', duplicate)}
      </div>
      {text === 'new_text' && duplicateText && (
        <div className="mt-3 rounded-xl border border-rule-strong border-s-[3px] border-s-accent/70 bg-paper px-3 py-2.5">
          <p className="text-xs font-medium text-muted">{t('dup.files.theirText')}</p>
          <p dir="auto" className="mt-0.5 whitespace-pre-wrap break-words text-sm text-ink">{duplicateText}</p>
        </div>
      )}
      {done ? (
        <p ref={doneRef} tabIndex={-1} role="status" className="mt-4 rounded-lg border-s-[3px] border-positive bg-paper-2 px-4 py-2.5 font-medium">{done}</p>
      ) : (
        <>
          {error && !asking && <p role="alert" className="mt-3 text-critical">{error}</p>}
          <div role="group" aria-label={t('dup.files.actions', { title: duplicate.title })} className="mt-4 flex flex-wrap gap-2">
            <button type="button" disabled={!canDecide || busy} onClick={() => { setError(null); setAsking('bin'); }}
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-critical px-4 font-medium text-paper disabled:opacity-50">
              <RecycleBinIcon size={16} />{t('dup.files.binDuplicate')}
            </button>
            <button type="button" disabled={!canDecide || busy} onClick={() => { setError(null); setAsking('reject'); }}
              className="inline-flex min-h-11 items-center gap-2 rounded-full border-2 border-critical bg-paper px-4 font-medium text-critical disabled:opacity-50">
              <X size={16} aria-hidden />{t('dup.files.rejectDuplicate')}
            </button>
            <button type="button" disabled={busy} onClick={() => void send('keep')}
              className="inline-flex min-h-11 items-center rounded-full border border-rule-strong bg-paper px-4 font-medium hover:bg-paper-2 disabled:opacity-50">
              {t('dup.files.keepBoth')}
            </button>
          </div>
          {!canDecide && <p className="mt-2 text-sm text-muted">{t('dup.files.readOnly')}</p>}
        </>
      )}
      {asking && <DecisionDialog kind={asking} itemTitle={duplicate.title} busy={busy} error={error}
        onConfirm={() => void send(asking)} onClose={() => { setAsking(null); setError(null); }} />}
    </article>
  );
}
