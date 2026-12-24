'use client';

import { forwardRef, useId } from 'react';
import { FileAudio, FileImage, FileText, FileVideo, Share2, X } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';
import type { MyItem } from '@/lib/items/queries';
import { shareEligibility } from '@/lib/sharing/preview';

/**
 * The selection on My Space: a framed panel below the items list with its own
 * scrolling area (a named, focusable region, so the keyboard scrolls it too),
 * holding everything chosen across every search and filter. Each entry can be
 * removed, the whole selection cleared, and "Share selected (N)" opens the
 * share dialog. The far-edge tab on the page jumps here (its heading takes focus).
 */
function MediaIcon({ mime }: { mime: string | undefined }) {
  const props = { size: 18, 'aria-hidden': true, className: 'shrink-0 text-[var(--rd-indigo)]' } as const;
  if (mime?.startsWith('image/')) return <FileImage {...props} />;
  if (mime?.startsWith('audio/')) return <FileAudio {...props} />;
  if (mime?.startsWith('video/')) return <FileVideo {...props} />;
  return <FileText {...props} />;
}

export const ShareBasket = forwardRef<HTMLHeadingElement, {
  items: MyItem[];
  canShareUnapproved: boolean;
  max: number;
  onRemove: (item: MyItem) => void;
  onClear: () => void;
  onShare: () => void;
}>(function ShareBasket({ items, canShareUnapproved, max, onRemove, onClear, onShare }, headingRef) {
  const t = useMessages();
  const id = useId();
  const count = items.length;

  return (
    <section aria-labelledby={`${id}-heading`} data-share-basket
      className="mt-8 scroll-mt-6 rounded-2xl border border-[var(--rd-gold)]/70 bg-[var(--rd-card)] p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-center gap-3">
        <h3 id={`${id}-heading`} ref={headingRef} tabIndex={-1} className="me-auto scroll-mt-6 text-xl font-medium text-[var(--rd-indigo)]">
          {t('myshare.basket.heading')} <span className="font-normal text-[var(--rd-muted)]">({t('myshare.basket.count', { count })})</span>
        </h3>
        <button type="button" onClick={onClear}
          className="inline-flex min-h-11 items-center rounded-full border border-[var(--color-control)] bg-[var(--rd-card)] px-4 font-medium text-[var(--rd-indigo)] hover:bg-[var(--rd-tint)]">
          {t('myshare.basket.clear')}
        </button>
        <button type="button" onClick={onShare} className="rd-cta inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 font-medium">
          <Share2 size={16} aria-hidden />{t('myshare.basket.share', { count })}
        </button>
      </div>
      <span aria-hidden className="mt-3 block h-px bg-[var(--rd-gold)]/70" />

      <div role="region" aria-label={t('myshare.basket.scroll')} tabIndex={0} data-selection-scroll
        className="mt-2 max-h-72 overflow-y-auto scroll-smooth overscroll-contain rounded-lg pe-1 motion-reduce:scroll-auto">
        <ul className="grid gap-x-4 divide-y divide-[var(--color-rule)] sm:grid-cols-2 sm:divide-y-0">
          {items.map((item) => {
            const filesOnly = shareEligibility(item, canShareUnapproved) === 'files-only';
            return (
              <li key={item.id} className="flex items-center gap-2 border-[var(--color-rule)] py-1.5 sm:border-b">
                <MediaIcon mime={item.file?.mime_type} />
                <span className="min-w-0 flex-1">
                  <span dir="auto" className="block truncate font-medium text-[var(--rd-text)]">{item.title}</span>
                  <span className={`mt-0.5 inline-block rounded-full px-2 py-0.5 text-xs font-medium ${filesOnly ? 'bg-[#9a420b] text-white' : 'bg-[#1b2a4a] text-white'}`}>
                    {t(filesOnly ? 'myshare.badge.filesOnly' : 'myshare.badge.approved')}
                  </span>
                </span>
                <button type="button" onClick={() => onRemove(item)} aria-label={t('myshare.basket.remove', { title: item.title })}
                  className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-[var(--rd-muted)] hover:bg-[var(--rd-tint)] hover:text-[var(--rd-text)]">
                  <X size={18} aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      {count >= max && <p className="mt-2 text-sm text-[#9a420b]">{t('myshare.basket.full', { max })}</p>}
    </section>
  );
});
