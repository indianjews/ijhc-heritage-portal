'use client';

import { useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, FileText } from 'lucide-react';
import { useMessages } from '@/lib/i18n/provider';
import type { SharedFile } from '@/lib/sharing/engine';

/**
 * The files of one shared item, page by page, from
 * /api/shares/[token]/files/[id] only (never a Storage URL in the page, which
 * would outlive a revoked link): an image (or a PDF's first-page preview), an
 * audio or video player, or a file card, and "Open the file" for a PDF or
 * anything else. No PDF frame: the redirect lands on Storage, which the
 * site's frame-src does not allow (the public record page does the same).
 * A multi-page item has Previous/Next and "Page 2 of 5".
 */
export function ShareMedia({ token, files, label }: { token: string; files: SharedFile[]; label: string }) {
  const t = useMessages();
  const [at, setAt] = useState(0);
  const file = files[Math.min(at, files.length - 1)];
  if (!file) return <p className="p-6 text-center text-[var(--rd-muted)]">{t('share.noFiles')}</p>;
  const original = `/api/shares/${token}/files/${file.id}`;
  const src = file.hasRendition ? `${original}?rendition` : original;
  const name = files.length > 1 ? t('share.pageLabel', { label, page: at + 1, count: files.length }) : label;
  const kind = file.mimeType.startsWith('image/') || file.hasRendition ? 'image'
    : file.mimeType.startsWith('audio/') ? 'audio'
      : file.mimeType.startsWith('video/') ? 'video' : 'other';
  const openable = !file.mimeType.startsWith('image/') && !file.mimeType.startsWith('audio/') && !file.mimeType.startsWith('video/');
  const tool = 'inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--color-control)] bg-[var(--rd-card)] px-4 text-sm font-medium text-[var(--rd-indigo)] disabled:opacity-50';

  return (
    <div className="space-y-3">
      <div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-lg bg-[var(--rd-tint)]">
        {kind === 'image' && (
          // A short-lived signed URL behind our own route: next/image would cache it past its life.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt={name} loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-contain" />
        )}
        {kind === 'audio' && <audio src={src} controls preload="none" aria-label={name} className="w-4/5" />}
        {kind === 'video' && <video src={src} controls preload="metadata" aria-label={name} className="h-full w-full bg-[#1b2a4a]" />}
        {kind === 'other' && <span className="flex flex-col items-center gap-2 text-[var(--rd-muted)]"><FileText size={32} aria-hidden />{t('share.fileCard')}</span>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {files.length > 1 && (
          <>
            <button type="button" className={tool} disabled={at === 0} onClick={() => setAt(at - 1)}>
              <ChevronLeft size={16} className="rtl:rotate-180" aria-hidden />{t('share.previous')}
            </button>
            <p role="status" className="text-sm font-medium text-[var(--rd-indigo)]">{t('share.page', { page: at + 1, count: files.length })}</p>
            <button type="button" className={tool} disabled={at >= files.length - 1} onClick={() => setAt(at + 1)}>
              {t('share.next')}<ChevronRight size={16} className="rtl:rotate-180" aria-hidden />
            </button>
          </>
        )}
        {openable && (
          <a href={original} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 px-2 text-sm font-medium text-[var(--rd-saffron-hover)] underline underline-offset-4">
            <ExternalLink size={14} aria-hidden />{t('share.open')}<span className="sr-only">: {name}</span>
          </a>
        )}
      </div>
    </div>
  );
}
