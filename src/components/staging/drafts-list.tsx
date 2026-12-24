'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { CloudDownload, HardDrive, Loader2, PencilRuler, Trash2 } from 'lucide-react';
import { buttonClass } from '@/components/primitives';
import { useMessages } from '@/lib/i18n/provider';
import type { MessageKey } from '@/lib/i18n/messages';
import { call, draftUrl, workbenchUrl, type DraftSummary } from '@/lib/staging/client';
import { Modal } from './modal';

/**
 * Advanced Upload drafts, in two places (0058):
 * - `staff`: every draft, on "Draft uploads" (/archive-upload/drafts) for
 *   experts and administrators, with who started each — under the page's h1;
 * - `mine`: the signed-in person's own drafts, in My Space, as its own h2
 *   section (`#my-drafts`). The server answers the same: a non-expert's list
 *   holds only drafts they created, whatever the browser asks for.
 * Published drafts are done and not listed. Before migration 0051 the API
 * answers 503, and this says so quietly instead of breaking the page.
 */
export function formatWhen(iso: string): string {
  const lang = typeof document !== 'undefined' ? document.documentElement.lang || undefined : undefined;
  return new Date(iso).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' });
}

export function SourceBadge({ source }: { source: DraftSummary['source'] }) {
  const t = useMessages();
  const Icon = source === 'google_drive' ? CloudDownload : HardDrive;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-control bg-paper px-2.5 py-0.5 text-sm font-medium text-ink">
      <Icon size={14} aria-hidden />{t(source === 'google_drive' ? 'staging.source.drive' : 'staging.source.local')}
    </span>
  );
}

export function StatusBadge({ status }: { status: DraftSummary['status'] }) {
  const t = useMessages();
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-sm font-medium ${status === 'failed' ? 'border-critical text-critical' : 'border-control text-ink'} bg-paper`}>
      {t(`staging.status.${status}` as MessageKey)}
    </span>
  );
}

export function DraftsList({ scope }: { scope: 'staff' | 'mine' }) {
  const t = useMessages();
  const mine = scope === 'mine';
  const id = useId();
  const [drafts, setDrafts] = useState<DraftSummary[] | null>(null);
  const [problem, setProblem] = useState<'migration' | 'error' | null>(null);
  const [deleting, setDeleting] = useState<DraftSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const keep = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let live = true;
    void call<{ drafts: DraftSummary[] }>(mine ? '/api/staging/drafts?mine=1' : '/api/staging/drafts').then((answer) => {
      if (!live) return;
      if (answer.ok) setDrafts(answer.data.drafts.filter((d) => d.status !== 'published'));
      else setProblem(answer.status === 503 ? 'migration' : 'error');
    }).catch(() => { if (live) setProblem('error'); });
    return () => { live = false; };
  }, [mine]);

  async function remove() {
    if (!deleting || busy) return;
    setBusy(true);
    setError(null);
    try {
      const answer = await call(draftUrl(deleting.id), { method: 'DELETE' });
      if (!answer.ok) { setError(answer.message || t('error.didNotGoThrough')); return; }
      setDrafts((list) => (list ?? []).filter((d) => d.id !== deleting.id));
      setNotice(t('staging.drafts.deleted', { title: deleting.title }));
      setDeleting(null);
    } catch {
      setError(t('error.didNotGoThrough'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby={`${id}-heading`} id={mine ? 'my-drafts' : undefined} data-drafts-scope={scope}
      className={mine ? 'mt-12 scroll-mt-24 space-y-4' : 'card space-y-4 p-5 sm:p-6'}>
      {mine ? (
        <>
          <h2 id={`${id}-heading`} className="flex items-center gap-2 font-display text-2xl text-[var(--rd-indigo)]">
            <PencilRuler size={22} aria-hidden /> {t('staging.drafts.mineHeading')}
          </h2>
          <span aria-hidden className="block h-px w-16 bg-[var(--rd-gold)]" />
        </>
      ) : (
        <h2 id={`${id}-heading`} className="sr-only">{t('staging.drafts.heading')}</h2>
      )}
      <p className="text-muted">{t(mine ? 'staging.drafts.mineIntro' : 'staging.drafts.intro')}</p>
      {notice && <p role="status" className="rounded-lg border-s-4 border-sage bg-sage-wash px-4 py-2 text-sm">{notice}</p>}
      {problem === 'migration' && <p role="status" className="rounded-lg border-s-4 border-caution bg-accent-wash px-4 py-3 text-sm">{t('staging.drafts.migration')}</p>}
      {problem === 'error' && <p role="alert" className="text-sm text-critical">{t('staging.drafts.loadError')}</p>}
      {!drafts && !problem && <p role="status" className="inline-flex items-center gap-2 text-sm text-muted"><Loader2 size={14} className="animate-spin" aria-hidden />{t('staging.drafts.loading')}</p>}
      {drafts && drafts.length === 0 && <p className="text-sm text-muted">{t(mine ? 'staging.drafts.mineNone' : 'staging.drafts.none')}</p>}
      {drafts && drafts.length > 0 && (
        <ul className="space-y-3">
          {drafts.map((draft) => {
            const total = draft.copies.ready + draft.copies.pending + draft.copies.failed;
            return (
              <li key={draft.id} className="rounded-xl border border-rule bg-paper p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 dir="auto" className="me-auto min-w-0 break-words font-medium">{draft.title}</h3>
                  <SourceBadge source={draft.source} />
                  <StatusBadge status={draft.status} />
                </div>
                <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink">
                  <span>{t('staging.drafts.counts', { items: draft.items, folders: draft.folders })}</span>
                  <span>{t('staging.drafts.copies', { ready: draft.copies.ready, total })}</span>
                  {draft.copies.failed > 0 && <span className="font-medium text-critical">{t('staging.drafts.copiesFailed', { count: draft.copies.failed })}</span>}
                </p>
                {!mine && (
                  <p className="mt-2 text-sm text-ink" data-draft-creator>
                    {t('staging.drafts.startedBy', { name: draft.createdBy.name ?? t('staging.drafts.someone') })}
                  </p>
                )}
                <p className="mt-1 text-sm text-muted">
                  {t('staging.drafts.updated', { name: draft.updatedBy.name ?? t('staging.drafts.someone') })}{' '}
                  <time dateTime={draft.updatedAt}>{formatWhen(draft.updatedAt)}</time>
                </p>
                <div className="mt-3 flex flex-wrap gap-3">
                  <Link href={workbenchUrl(draft.id)} className={buttonClass('quiet')}>
                    {t('staging.drafts.continue')}<span className="sr-only">: {draft.title}</span>
                  </Link>
                  <button type="button" disabled={draft.status === 'publishing'} onClick={() => { setError(null); setDeleting(draft); }}
                    className="inline-flex min-h-11 items-center gap-2 rounded-full border border-critical px-4 font-medium text-critical hover:bg-critical/8 disabled:opacity-50">
                    <Trash2 size={16} aria-hidden />{t('staging.drafts.delete')}<span className="sr-only">: {draft.title}</span>
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {deleting && (
        <Modal alert title={<span dir="auto">{t('staging.delete.title', { title: deleting.title })}</span>} describedBy={`${id}-delete-body`}
          onClose={() => !busy && setDeleting(null)} initialFocus={keep} closeDisabled={busy}>
          <p id={`${id}-delete-body`}>{t('staging.delete.body')}</p>
          {error && <p role="alert" className="mt-3 text-sm text-critical">{error}</p>}
          <div className="mt-5 flex flex-wrap gap-3">
            <button ref={keep} type="button" className={buttonClass('primary')} onClick={() => setDeleting(null)} disabled={busy}>{t('staging.delete.keep')}</button>
            <button type="button" onClick={remove} disabled={busy}
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-critical px-5 font-medium text-paper disabled:opacity-50">
              {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Trash2 size={16} aria-hidden />}{t('staging.delete.confirm')}
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
