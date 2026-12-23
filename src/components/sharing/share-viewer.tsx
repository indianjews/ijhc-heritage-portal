import Link from 'next/link';
import { ArrowUpRight, Hourglass } from 'lucide-react';
import { categoryKey } from '@/lib/i18n/labels';
import type { MessageKey } from '@/lib/i18n/messages';
import type { ShareEntry } from '@/lib/sharing/engine';
import type { ItemCategory } from '@/lib/types';
import { ShareMedia } from './share-media';

type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

/**
 * A family share link, as its visitor sees it (0053). Only what the server
 * resolved is drawn: published items with their public catalogue data, and
 * pending items as files only — "Item 3" and its pages, nothing else.
 */
export function ShareViewer({ token, title, ownerName, entries, t }: {
  token: string; title: string | null; ownerName: string | null; entries: ShareEntry[]; t: T;
}) {
  const filesOnly = entries.some((entry) => entry.kind === 'files-only');
  return (
    <div className="mx-auto max-w-7xl px-4 pt-8 pb-14 sm:px-6">
      <p className="text-sm font-medium tracking-[0.14em] text-[var(--rd-muted)] uppercase">{t('share.eyebrow')}</p>
      <h1 className="mt-2 font-display text-3xl text-[var(--rd-indigo)] sm:text-4xl"><bdi dir="auto">{title || t('share.untitled')}</bdi></h1>
      <p className="mt-2 text-[var(--rd-muted)]">
        {ownerName && <>{t('share.by')} <bdi dir="auto" className="font-medium text-[var(--rd-text)]">{ownerName}</bdi> · </>}
        {t(entries.length === 1 ? 'share.countOne' : 'share.count', { count: entries.length })}
      </p>
      <span aria-hidden className="mt-3 block h-px w-24 bg-[var(--rd-gold)]" />
      {filesOnly && (
        <p className="mt-5 flex max-w-3xl items-start gap-2 rounded-xl border border-[var(--rd-gold)]/60 bg-[var(--rd-tint)] px-4 py-3 text-[var(--rd-text)]">
          <Hourglass size={18} className="mt-0.5 shrink-0 text-[var(--rd-indigo-2)]" aria-hidden />{t('share.pendingNotice')}
        </p>
      )}

      {entries.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-dashed border-[var(--rd-gold)] bg-[var(--rd-tint)] p-10 text-center">
          <h2 className="text-xl font-medium text-[var(--rd-indigo)]">{t('share.empty')}</h2>
        </div>
      ) : (
        <section aria-labelledby="share-items" className="mt-8">
          <h2 id="share-items" className="sr-only">{t('share.itemsHeading')}</h2>
          <ul className="grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-3">
            {entries.map((entry) => (
              <li key={entry.kind === 'published' ? entry.id : `files-${entry.label}`}>
                {entry.kind === 'published' ? (
                  <article className="flex h-full flex-col overflow-hidden rounded-xl border border-[var(--color-rule)] bg-[var(--rd-card)] p-3 shadow-sm">
                    <ShareMedia token={token} files={entry.files} label={entry.title} />
                    <div className="flex flex-1 flex-col gap-2 px-1 pt-3">
                      <h3 dir="auto" className="text-lg font-medium leading-snug text-[var(--rd-indigo)]">{entry.title}</h3>
                      {(entry.period || entry.place) && (
                        <p className="text-sm text-[var(--rd-muted)]">{[entry.period, entry.place].filter(Boolean).map((v, i) => <span key={i}>{i > 0 && ' · '}<bdi dir="auto">{v}</bdi></span>)}</p>
                      )}
                      <p className="flex flex-wrap items-center gap-1.5 text-xs font-medium">
                        <span className="rounded-full bg-[var(--rd-indigo)] px-2.5 py-1 text-white">{t(categoryKey(entry.category as ItemCategory))}</span>
                        {entry.tags.slice(0, 5).map((tag) => <span key={tag} dir="auto" className="rounded-full border border-[var(--color-control)] px-2.5 py-1 text-[var(--rd-text)]">{tag}</span>)}
                      </p>
                      <Link href={entry.href} className="rd-cta mt-auto inline-flex min-h-11 w-fit items-center gap-1.5 rounded-full px-5 font-medium">
                        {t('share.viewRecord')}<ArrowUpRight size={16} className="rtl:-scale-x-100" aria-hidden /><span className="sr-only">: {entry.title}</span>
                      </Link>
                    </div>
                  </article>
                ) : (
                  <article className="flex h-full flex-col overflow-hidden rounded-xl border border-[var(--color-rule)] bg-[var(--rd-card)] p-3 shadow-sm" data-files-only>
                    <ShareMedia token={token} files={entry.files} label={t('share.itemLabel', { n: entry.label })} />
                    <div className="flex flex-col gap-2 px-1 pt-3">
                      <h3 className="text-lg font-medium text-[var(--rd-indigo)]">{t('share.itemLabel', { n: entry.label })}</h3>
                      <p className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[var(--rd-indigo)]/40 px-3 py-1 text-sm text-[var(--rd-indigo)]">
                        <Hourglass size={14} aria-hidden />{t('share.filesOnlyBadge')}
                      </p>
                    </div>
                  </article>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
