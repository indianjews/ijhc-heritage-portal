'use client';

import { useId, useRef, useState } from 'react';
import { Copy, ExternalLink, FileAudio, FileText, FileVideo, Link2, Loader2, PauseCircle, RotateCcw, Trash2, XCircle } from 'lucide-react';
import { Modal } from '@/components/staging/modal';
import { useMessages } from '@/lib/i18n/provider';
import { deleteShare, renewShare, revokeShare, shareUrl, type MyShareLink, type SharePreview } from '@/lib/sharing/client';
import { formatDate } from '@/lib/utils';

/**
 * "My shared links" on My Space (PR 4 of 4): every link the person made,
 * newest first, active or deactivated — with Copy link, Open preview and
 * "Remove link", which offers two clear choices (24.12.2026): deactivate (the
 * address stops at once; the link stays listed, without pictures, and can be
 * renewed) or delete permanently (gone from the list, never works again). A
 * deactivated link offers "Renew link" (unless an administrator blocked the
 * person's sharing) and "Delete permanently". Everything updates in place and
 * is announced. Before 0053 (or if the list cannot be read) a calm note.
 *
 * Each card is a wide rectangle: one header row (name, what it holds, date,
 * status, actions), then — for an active link only — a gold hairline and a
 * stack of up to four of its items, overlapping and darkening towards the
 * back, with an open envelope as the fifth. A revoked link shows no pictures
 * (and the server sends none).
 */
const DARKEN = [0, 0.22, 0.4, 0.55];

/** An open envelope in deep indigo with gold lines, the last of the stack. */
export function OpenEnvelope({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 96 80" aria-hidden focusable="false" className={className} data-envelope>
      <path d="M8 34 L48 6 L88 34 Z" fill="#14203A" stroke="#C59B27" strokeWidth="1.5" strokeLinejoin="round" />
      <rect x="20" y="14" width="56" height="40" rx="2" fill="#F5EFE6" opacity="0.92" />
      <path d="M28 24 H68 M28 31 H62 M28 38 H66" stroke="#9A420B" strokeWidth="2" strokeLinecap="round" opacity="0.7" />
      <path d="M8 34 V74 H88 V34 L48 58 Z" fill="#1B2A4A" stroke="#C59B27" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M8 74 L40 52 M88 74 L56 52" stroke="#C59B27" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function PreviewTile({ preview, depth }: { preview: SharePreview; depth: number }) {
  const Icon = preview.kind === 'audio' ? FileAudio : preview.kind === 'video' ? FileVideo : FileText;
  return (
    <span data-preview-tile style={{ zIndex: 10 - depth }}
      className={`relative block h-20 w-20 shrink-0 overflow-hidden rounded-lg border-2 border-[var(--rd-card)] bg-[var(--rd-tint)] shadow-md sm:h-24 sm:w-24 ${depth ? '-ms-8 sm:-ms-10' : ''}`}>
      {preview.thumb ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={preview.thumb} alt="" loading="lazy" className="h-full w-full object-cover" />
      ) : (
        <span className="flex h-full w-full items-center justify-center text-[var(--rd-indigo)]"><Icon size={28} aria-hidden /></span>
      )}
      {DARKEN[depth] > 0 && <span aria-hidden className="absolute inset-0 bg-[#1B2A4A]" style={{ opacity: DARKEN[depth] }} />}
    </span>
  );
}
const action = 'inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--color-control)] bg-[var(--rd-card)] px-4 font-medium text-[var(--rd-indigo)] hover:bg-[var(--rd-tint)]';

export function MySharedLinks({ links, available, sharingBlocked = false, onRevoked, onRenewed, onDeleted }: {
  links: MyShareLink[];
  available: boolean;
  /** Blocked by an administrator: no renewing (the server refuses it too). */
  sharingBlocked?: boolean;
  onRevoked: (id: string, revokedAt: string) => void;
  onRenewed: (link: MyShareLink) => void;
  onDeleted: (id: string) => void;
}) {
  const t = useMessages();
  const id = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');
  /** remove: an active link, choose deactivate or delete; delete: a deactivated link, confirm. */
  const [dialog, setDialog] = useState<{ link: MyShareLink; kind: 'remove' | 'delete' } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);

  function label(link: MyShareLink) {
    if (link.title) return link.title;
    if (link.mode === 'single') return t('myshare.links.fallbackSingle');
    if (link.mode === 'selection') return t('myshare.links.fallbackSelection', { count: link.itemCount ?? 0 });
    return t('myshare.links.fallbackTags', { tags: link.tagFilters.join(', ') });
  }

  function badge(link: MyShareLink) {
    if (link.mode === 'single') return t('myshare.links.modeSingle');
    if (link.mode === 'selection') return t('myshare.links.modeSelection', { count: link.itemCount ?? 0 });
    const tags = t('myshare.links.modeTags', { tags: link.tagFilters.join(', ') });
    return link.tagFilters.length >= 2 ? `${tags} · ${t(link.tagMatchMode === 'or' ? 'myshare.links.anyTag' : 'myshare.links.allTags')}` : tags;
  }

  async function copy(link: MyShareLink) {
    try {
      await navigator.clipboard.writeText(shareUrl(link.path));
      setCopiedId(link.id);
      setAnnounce(t('myshare.copiedNamed', { name: label(link) }));
    } catch {
      setCopiedId(null);
      setAnnounce(t('myshare.copyFailed'));
    }
  }

  /** The button that opened an action may be gone (its card changed or left): land on the section's heading. */
  const settle = () => requestAnimationFrame(() => headingRef.current?.focus());

  async function deactivate() {
    if (!dialog) return;
    const link = dialog.link;
    setBusy('deactivate');
    setError(null);
    const answer = await revokeShare(link.id, t('error.didNotGoThrough'));
    setBusy(null);
    if (!answer.ok) { setError(answer.message); return; }
    onRevoked(link.id, new Date().toISOString());
    setAnnounce(t('myshare.links.deactivatedNamed', { name: label(link) }));
    setDialog(null);
    settle();
  }

  async function removeForGood() {
    if (!dialog) return;
    const link = dialog.link;
    setBusy('delete');
    setError(null);
    const answer = await deleteShare(link.id, t('error.didNotGoThrough'));
    setBusy(null);
    if (!answer.ok) { setError(answer.message); return; }
    onDeleted(link.id);
    setAnnounce(t('myshare.links.deletedNamed', { name: label(link) }));
    setDialog(null);
    settle();
  }

  async function renew(link: MyShareLink) {
    setBusy(`renew:${link.id}`);
    setRowError(null);
    const answer = await renewShare(link.id, t('error.didNotGoThrough'));
    setBusy(null);
    if (!answer.ok) { setRowError({ id: link.id, message: answer.message }); return; }
    onRenewed(answer.data);
    setAnnounce(t('myshare.links.renewedNamed', { name: label(link) }));
    settle();
  }

  return (
    <section aria-labelledby={`${id}-heading`} className="mt-12" data-my-shared-links>
      <h2 id={`${id}-heading`} ref={headingRef} tabIndex={-1} className="font-display text-2xl text-[var(--rd-indigo)]">{t('myshare.links.heading')}</h2>
      <span aria-hidden className="mt-2 block h-px w-16 bg-[var(--rd-gold)]" />
      <p aria-live="polite" className="sr-only">{announce}</p>

      {!available ? (
        <p className="mt-4 rounded-xl bg-[var(--rd-tint)] p-4 text-[var(--rd-text)]">{t('myshare.unavailable')}</p>
      ) : links.length === 0 ? (
        <p className="mt-4 rounded-xl bg-[var(--rd-tint)] p-4 text-[var(--rd-text)]">{t('myshare.links.empty')}</p>
      ) : (
        <ul className="mt-4 grid gap-4">
          {links.map((link) => {
            const active = !link.revokedAt;
            const previews = active ? link.previews ?? [] : [];
            return (
              <li key={link.id}>
                <article data-link-card={active ? 'active' : 'revoked'}
                  className={`rounded-2xl border px-4 py-3 sm:px-5 ${active ? 'border-[var(--color-rule)] bg-[var(--rd-card)] shadow-sm' : 'border-dashed border-[var(--color-control)] bg-[var(--rd-tint)]'}`}>
                  <div data-link-header className="flex flex-wrap items-center gap-x-4 gap-y-2 lg:flex-nowrap">
                    <h3 dir="auto" className="flex min-w-0 items-center gap-2 text-lg font-medium text-[var(--rd-indigo)]">
                      <Link2 size={18} className="shrink-0" aria-hidden /><span className="truncate">{label(link)}</span>
                    </h3>
                    <p className="text-sm text-[var(--rd-text)]"><span dir="auto">{badge(link)}</span></p>
                    <p className="text-sm whitespace-nowrap text-[var(--rd-muted)]">
                      {t('myshare.links.created', { date: formatDate(link.createdAt) })}
                      {link.revokedAt && <> · {t('myshare.links.revokedOn', { date: formatDate(link.revokedAt) })}</>}
                    </p>
                    <span className={`rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap ${active ? 'bg-[#1b2a4a] text-white' : 'border border-[var(--color-control)] text-[var(--rd-text)]'}`}>
                      {t(active ? 'myshare.links.active' : 'myshare.links.revoked')}
                    </span>
                    {active && (
                      <div className="flex flex-wrap items-center gap-2 lg:ms-auto lg:flex-nowrap">
                        {copiedId === link.id && <span className="text-sm font-medium whitespace-nowrap text-[var(--rd-indigo)]">{t('myshare.copied')}</span>}
                        <button type="button" className={action} onClick={() => copy(link)}>
                          <Copy size={15} aria-hidden />{t('myshare.copy')}<span className="sr-only">: {label(link)}</span>
                        </button>
                        <a href={link.path} target="_blank" rel="noopener noreferrer" className={action}>
                          <ExternalLink size={15} aria-hidden />{t('myshare.links.preview')}<span className="sr-only">: {label(link)}{t('myshare.newTab')}</span>
                        </a>
                        <button type="button" onClick={() => { setError(null); setDialog({ link, kind: 'remove' }); }}
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-critical px-4 font-medium whitespace-nowrap text-critical hover:bg-critical/8">
                          <XCircle size={15} aria-hidden />{t('myshare.links.remove')}<span className="sr-only">: {label(link)}</span>
                        </button>
                      </div>
                    )}
                    {!active && (
                      <div data-inactive-actions className="flex flex-wrap items-center gap-2 lg:ms-auto lg:flex-nowrap">
                        {!sharingBlocked && (
                          <button type="button" className={action} disabled={busy !== null} onClick={() => renew(link)}>
                            {busy === `renew:${link.id}` ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <RotateCcw size={15} aria-hidden />}
                            {t('myshare.links.renew')}<span className="sr-only">: {label(link)}</span>
                          </button>
                        )}
                        <button type="button" onClick={() => { setError(null); setDialog({ link, kind: 'delete' }); }}
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-critical bg-[var(--rd-card)] px-4 font-medium whitespace-nowrap text-critical hover:bg-critical/8">
                          <Trash2 size={15} aria-hidden />{t('myshare.links.deleteForever')}<span className="sr-only">: {label(link)}</span>
                        </button>
                      </div>
                    )}
                  </div>
                  {rowError?.id === link.id && <p role="alert" className="mt-2 font-medium text-critical">{rowError.message}</p>}
                  {active && (
                    <>
                      <span aria-hidden className="mt-3 block h-px bg-[#C59B27]" />
                      <div data-preview-strip aria-hidden className="flex items-end py-3 ps-1">
                        {previews.map((preview, index) => <PreviewTile key={index} preview={preview} depth={index} />)}
                        <span style={{ zIndex: 1 }} className={`relative block shrink-0 ${previews.length ? '-ms-8 sm:-ms-10' : ''}`}>
                          <OpenEnvelope className="h-20 w-24 drop-shadow-md sm:h-24 sm:w-28" />
                        </span>
                      </div>
                    </>
                  )}
                </article>
              </li>
            );
          })}
        </ul>
      )}

      {dialog?.kind === 'remove' && (
        <Modal alert title={t('myshare.links.removeTitle')} onClose={() => setDialog(null)} closeDisabled={busy !== null}>
          <div className="space-y-4">
            <p><bdi dir="auto" className="font-medium">{label(dialog.link)}</bdi> — {t('myshare.links.removeBody')}</p>
            <div role="group" aria-label={t('myshare.links.removeChoices')} className="grid gap-3">
              <button type="button" disabled={busy !== null} onClick={deactivate} aria-labelledby={`${id}-deactivate`} aria-describedby={`${id}-deactivate-hint`}
                className="flex min-h-11 items-start gap-3 rounded-xl border-2 border-[var(--rd-indigo)] bg-[var(--rd-card)] p-3 text-start hover:bg-[var(--rd-tint)] disabled:opacity-60">
                {busy === 'deactivate' ? <Loader2 size={20} className="mt-0.5 shrink-0 animate-spin text-[var(--rd-indigo)]" aria-hidden /> : <PauseCircle size={20} className="mt-0.5 shrink-0 text-[var(--rd-indigo)]" aria-hidden />}
                <span>
                  <span id={`${id}-deactivate`} className="block font-medium text-[var(--rd-indigo)]">{t('myshare.links.deactivate')}</span>
                  <span id={`${id}-deactivate-hint`} className="block text-sm text-[var(--rd-text)]">{t('myshare.links.deactivateHint')}</span>
                </span>
              </button>
              <button type="button" disabled={busy !== null} onClick={removeForGood} aria-labelledby={`${id}-delete`} aria-describedby={`${id}-delete-hint`}
                className="flex min-h-11 items-start gap-3 rounded-xl border-2 border-critical bg-[var(--rd-card)] p-3 text-start hover:bg-critical/8 disabled:opacity-60">
                {busy === 'delete' ? <Loader2 size={20} className="mt-0.5 shrink-0 animate-spin text-critical" aria-hidden /> : <Trash2 size={20} className="mt-0.5 shrink-0 text-critical" aria-hidden />}
                <span>
                  <span id={`${id}-delete`} className="block font-medium text-critical">{t('myshare.links.deletePermanent')}</span>
                  <span id={`${id}-delete-hint`} className="block text-sm text-[var(--rd-text)]">{t('myshare.links.deleteHint')}</span>
                </span>
              </button>
            </div>
            {error && <p role="alert" className="font-medium text-critical">{error}</p>}
            <div className="flex justify-end">
              <button type="button" className={action} disabled={busy !== null} onClick={() => setDialog(null)}>{t('myshare.links.keep')}</button>
            </div>
          </div>
        </Modal>
      )}

      {dialog?.kind === 'delete' && (
        <Modal alert title={t('myshare.links.deleteTitle')} onClose={() => setDialog(null)} closeDisabled={busy !== null}>
          <div className="space-y-4">
            <p><bdi dir="auto" className="font-medium">{label(dialog.link)}</bdi> — {t('myshare.links.deleteHint')}</p>
            {error && <p role="alert" className="font-medium text-critical">{error}</p>}
            <div className="flex flex-wrap justify-end gap-3">
              <button type="button" className={action} disabled={busy !== null} onClick={() => setDialog(null)}>{t('myshare.links.keep')}</button>
              <button type="button" disabled={busy !== null} onClick={removeForGood}
                className="inline-flex min-h-11 items-center gap-2 rounded-full bg-critical px-5 font-medium text-white disabled:opacity-60">
                {busy === 'delete' && <Loader2 size={16} className="animate-spin" aria-hidden />}{t('myshare.links.deleteForever')}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
