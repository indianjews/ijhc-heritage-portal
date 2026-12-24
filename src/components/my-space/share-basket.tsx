'use client';

import { forwardRef, useId, useState } from 'react';
import { ChevronUp, FileAudio, FileImage, FileText, FileVideo, Share2, X } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';
import type { MyItem } from '@/lib/items/queries';
import { shareEligibility } from '@/lib/sharing/preview';

/**
 * The selection basket on My Space (PR 4 of 4): what the person has chosen to
 * share together, kept across every filter and search. A side panel on wide
 * screens; on a phone a bar fixed to the bottom whose list opens and closes
 * (a disclosure). Each entry can be removed; the whole selection cleared; and
 * "Share selected (N)" opens the share dialog.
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
  const [open, setOpen] = useState(false);
  const count = items.length;

  return (
    <aside aria-labelledby={`${id}-heading`} data-share-basket
      className="fixed inset-x-0 bottom-0 z-30 max-h-[75vh] overflow-y-auto border-t-2 border-[var(--rd-gold)] bg-[var(--rd-card)] px-4 py-3 shadow-[0_-8px_24px_rgba(27,42,74,0.12)] lg:sticky lg:top-6 lg:inset-x-auto lg:bottom-auto lg:z-auto lg:max-h-[calc(100vh-3rem)] lg:rounded-2xl lg:border lg:border-[var(--rd-gold)]/60 lg:p-4 lg:shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={`${id}-heading`} ref={headingRef} tabIndex={-1} className="me-auto text-lg font-medium text-[var(--rd-indigo)]">
          {t('myshare.basket.heading')} <span className="font-normal text-[var(--rd-muted)]">({t('myshare.basket.count', { count })})</span>
        </h3>
        <button type="button" aria-expanded={open} aria-controls={`${id}-list`} onClick={() => setOpen(!open)}
          className="inline-flex min-h-11 items-center gap-1 rounded-full px-3 font-medium text-[var(--rd-indigo)] underline underline-offset-4 lg:hidden">
          {t(open ? 'myshare.basket.hide' : 'myshare.basket.show')}
          <ChevronUp size={16} className={open ? '' : 'rotate-180'} aria-hidden />
        </button>
      </div>

      <div id={`${id}-list`} className={open ? 'mt-3' : 'mt-3 hidden lg:block'}>
        <ul className="divide-y divide-[var(--color-rule)]">
          {items.map((item) => {
            const filesOnly = shareEligibility(item, canShareUnapproved) === 'files-only';
            return (
              <li key={item.id} className="flex items-center gap-2 py-1.5">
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
        {count >= max && <p className="mt-2 text-sm text-[#9a420b]">{t('myshare.basket.full', { max })}</p>}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={onClear}
          className="inline-flex min-h-11 items-center rounded-full border border-[var(--color-control)] bg-[var(--rd-card)] px-4 font-medium text-[var(--rd-indigo)] hover:bg-[var(--rd-tint)]">
          {t('myshare.basket.clear')}
        </button>
        <button type="button" onClick={onShare} className="rd-cta inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full px-5 font-medium">
          <Share2 size={16} aria-hidden />{t('myshare.basket.share', { count })}
        </button>
      </div>
    </aside>
  );
});
