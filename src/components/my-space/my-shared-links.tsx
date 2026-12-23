'use client';

import { useId, useState } from 'react';
import { Copy, ExternalLink, Link2, Loader2, XCircle } from 'lucide-react';
import { Modal } from '@/components/staging/modal';
import { useMessages } from '@/lib/i18n/provider';
import { revokeShare, shareUrl, type MyShareLink } from '@/lib/sharing/client';
import { formatDate } from '@/lib/utils';

/**
 * "My shared links" on My Space (PR 4 of 4): every link the person made,
 * newest first, active or revoked — with Copy link, Open preview and Revoke
 * (confirmed; DELETE /api/my-shares/[id]). New links arrive at the top
 * without a reload. Before 0053 (or if the list cannot be read) a calm note.
 */
const action = 'inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--color-control)] bg-[var(--rd-card)] px-4 font-medium text-[var(--rd-indigo)] hover:bg-[var(--rd-tint)]';

export function MySharedLinks({ links, available, onRevoked }: {
  links: MyShareLink[];
  available: boolean;
  onRevoked: (id: string, revokedAt: string) => void;
}) {
  const t = useMessages();
  const id = useId();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');
  const [confirming, setConfirming] = useState<MyShareLink | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  async function revoke() {
    if (!confirming) return;
    setBusy(true);
    setError(null);
    const answer = await revokeShare(confirming.id, t('error.didNotGoThrough'));
    setBusy(false);
    if (!answer.ok) { setError(answer.message); return; }
    onRevoked(confirming.id, new Date().toISOString());
    setAnnounce(t('myshare.links.revokedNamed', { name: label(confirming) }));
    setConfirming(null);
  }

  return (
    <section aria-labelledby={`${id}-heading`} className="mt-12" data-my-shared-links>
      <h2 id={`${id}-heading`} className="font-display text-2xl text-[var(--rd-indigo)]">{t('myshare.links.heading')}</h2>
      <span aria-hidden className="mt-2 block h-px w-16 bg-[var(--rd-gold)]" />
      <p aria-live="polite" className="sr-only">{announce}</p>

      {!available ? (
        <p className="mt-4 rounded-xl bg-[var(--rd-tint)] p-4 text-[var(--rd-text)]">{t('myshare.unavailable')}</p>
      ) : links.length === 0 ? (
        <p className="mt-4 rounded-xl bg-[var(--rd-tint)] p-4 text-[var(--rd-text)]">{t('myshare.links.empty')}</p>
      ) : (
        <ul className="mt-4 grid gap-4 md:grid-cols-2">
          {links.map((link) => {
            const active = !link.revokedAt;
            return (
              <li key={link.id}>
                <article className={`flex h-full flex-col gap-2 rounded-xl border p-4 ${active ? 'border-[var(--color-rule)] bg-[var(--rd-card)]' : 'border-dashed border-[var(--color-control)] bg-[var(--rd-tint)]'}`}>
                  <div className="flex flex-wrap items-start gap-2">
                    <h3 dir="auto" className="me-auto flex items-center gap-2 text-lg font-medium text-[var(--rd-indigo)]">
                      <Link2 size={18} aria-hidden />{label(link)}
                    </h3>
                    <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${active ? 'bg-[#1b2a4a] text-white' : 'border border-[var(--color-control)] text-[var(--rd-text)]'}`}>
                      {t(active ? 'myshare.links.active' : 'myshare.links.revoked')}
                    </span>
                  </div>
                  <p className="text-sm text-[var(--rd-text)]"><span dir="auto">{badge(link)}</span></p>
                  <p className="text-sm text-[var(--rd-muted)]">
                    {t('myshare.links.created', { date: formatDate(link.createdAt) })}
                    {link.revokedAt && <> · {t('myshare.links.revokedOn', { date: formatDate(link.revokedAt) })}</>}
                  </p>
                  {active && (
                    <div className="mt-auto flex flex-wrap items-center gap-2 pt-2">
                      <button type="button" className={action} onClick={() => copy(link)}>
                        <Copy size={15} aria-hidden />{t('myshare.copy')}<span className="sr-only">: {label(link)}</span>
                      </button>
                      <a href={link.path} target="_blank" rel="noopener noreferrer" className={action}>
                        <ExternalLink size={15} aria-hidden />{t('myshare.links.preview')}<span className="sr-only">: {label(link)}{t('myshare.newTab')}</span>
                      </a>
                      <button type="button" onClick={() => { setError(null); setConfirming(link); }}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-critical px-4 font-medium text-critical hover:bg-critical/8">
                        <XCircle size={15} aria-hidden />{t('myshare.links.revoke')}<span className="sr-only">: {label(link)}</span>
                      </button>
                      {copiedId === link.id && <span className="text-sm font-medium text-[var(--rd-indigo)]">{t('myshare.copied')}</span>}
                    </div>
                  )}
                </article>
              </li>
            );
          })}
        </ul>
      )}

      {confirming && (
        <Modal alert title={t('myshare.links.confirmTitle')} onClose={() => setConfirming(null)} closeDisabled={busy}>
          <div className="space-y-4">
            <p>{t('myshare.links.confirmBody', { name: label(confirming) })}</p>
            {error && <p role="alert" className="font-medium text-critical">{error}</p>}
            <div className="flex flex-wrap justify-end gap-3">
              <button type="button" className={action} disabled={busy} onClick={() => setConfirming(null)}>{t('myshare.links.keep')}</button>
              <button type="button" disabled={busy} onClick={revoke}
                className="inline-flex min-h-11 items-center gap-2 rounded-full bg-critical px-5 font-medium text-white disabled:opacity-60">
                {busy && <Loader2 size={16} className="animate-spin" aria-hidden />}{t('myshare.links.confirmRevoke')}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
