'use client';

import { AudioLines, File as FileIcon, FileText, Film, Music, Play } from 'lucide-react';
import { posterUrl } from '@/lib/files/thumbnails';
import { usePublicMedia } from '@/components/public-media';
import { PlayableVideo } from '@/components/playable-video';
import { fileKind } from '@/lib/files/validate';
import { useMessages } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import type { ItemFile } from '@/lib/types';
import { fileUrl, thumbUrl, viewableUrl } from '@/lib/files/urls';

export function FilePreview({
  file,
  alt,
  className,
  fit = 'cover',
  still = false,
  eager = false,
}: {
  file: ItemFile | null;
  alt: string;
  className?: string;
  fit?: 'cover' | 'contain';
  /**
   * A still, not a player.
   *
   * The portal grid is a wall of photographs, and a `<video controls>` in it
   * draws a black scrubber, a volume slider and an overflow menu inside a
   * frame the size of a postcard — the one tile that looks like a browser
   * chrome bug rather than a holding. A recording still deserves a plate on
   * the wall; it does not deserve to be playable from it.
   */
  still?: boolean;
  /**
   * Load now, not when scrolled to. For the one photograph a page is about.
   * A lazy image sized by its own file starts at 0×0, and the browser never
   * fetches a 0×0 lazy image, so the record page's photograph stayed empty.
   */
  eager?: boolean;
}) {
  const t = useMessages();
  const media = usePublicMedia();
  if (!file) {
    return <MediaCover kind="document" label={t('file.none')} className={className} />;
  }
  const poster = file.thumbnail_path ? posterUrl(file.id) : null;

  const kind = fileKind(file.mime_type);
  const src = fileUrl(file.id);

  if (kind === 'image') {
    return (
      // Signed URLs expire, so next/image optimisation would cache a dead URL.
      // A tile asks for a tile; the master is what the lightbox and the record
      // page open.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        {...media.props}
        src={still ? thumbUrl(file) : viewableUrl(file)}
        alt={alt}
        loading={eager ? 'eager' : 'lazy'}
        fetchPriority={eager ? 'high' : undefined}
        className={cn('h-full w-full bg-paper-2', fit === 'cover' ? 'object-cover' : 'object-contain', className)}
      />
    );
  }

  if (kind === 'audio') {
    // A tile: a cover, never a player the size of a postcard (24.12.2026).
    if (still) return <MediaCover kind="audio" label={t('cover.audio')} className={className} />;
    return (
      <div className={cn('flex h-full w-full flex-col justify-center gap-3 bg-paper-2 p-6', className)}>
        <Music size={22} className="text-muted" aria-hidden />
        <audio {...media.props} aria-label={alt} controlsList={media.protectedView ? 'nodownload noremoteplayback' : undefined} controls preload="none" src={src} className="w-full">
          {t('file.cannotPlay')}
        </audio>
      </div>
    );
  }

  if (kind === 'video') {
    if (still) {
      /*
       * A plate, and not one frame of the recording.
       *
       * This used to be a muted `<video preload="metadata">`, on the reasoning
       * that a first frame reads better than a grey box. Measured on the live
       * portal, 16.09.2026: Chrome did not stop at the metadata. It pulled the
       * whole 46 MB file to draw a card 91 pixels wide — the grid weighed 47 MB,
       * and every visitor paid it before reading a word.
       *
       * A poster exists only if a derivative was made for this file; there is
       * no frame grabber on the server. So the tile is a plate: the community
       * stripe and the title still identify the record, and the recording plays
       * on the record's own page, where somebody asked for it.
       */
      // No poster at all: the museum cover, never an empty grey box (24.12.2026).
      if (!poster && !file.preview_path) return <MediaCover kind="video" label={t('cover.video')} className={className} />;
      return (
        <span data-poster="video" className={cn('relative block h-full w-full overflow-hidden bg-surface-2', className)}>
          {poster ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img {...media.props} src={poster} alt="" loading="lazy" className="h-full w-full object-cover" />
          ) : file.preview_path && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              {...media.props}
              src={thumbUrl(file)}
              alt=""
              loading="lazy"
              className="h-full w-full object-cover opacity-90"
            />
          )}
          <span className="absolute inset-0 flex items-center justify-center">
            {/* The same round play mark the record page presses, so a tile
                says "recording" in the shape it will have when it plays. */}
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-primary text-white shadow-lift ring-4 ring-white/70">
              <Play size={26} fill="currentColor" className="translate-x-[2px]" aria-hidden />
            </span>
          </span>
          <MediaBadge kind="video" label={t('cover.badgeVideo')} />
        </span>
      );
    }
    // Large, light, and started from the button in its middle (21.09.2026).
    return (
      <PlayableVideo
        src={src}
        poster={poster ?? (file.preview_path ? thumbUrl(file) : null)}
        label={`${t('file.play')}: ${alt}`}
        name={alt}
        className={cn('aspect-video w-full rounded-xl', className)}
      />
    );
  }

  // A captured web page. Named for what it is rather than by its MIME type,
  // because "text/plain" tells a volunteer nothing about what they are holding.
  if (kind === 'text') {
    return <MediaCover kind="document" label={t('file.capturedPage')} href={still ? undefined : src} className={className} />;
  }

  if (kind === 'pdf') {
    // Its first page, drawn at upload (0056), with a "PDF" mark; else the cover. Off a tile, it opens the PDF.
    if (poster) {
      const picture = (
        <span data-poster="pdf" className={cn('relative block h-full w-full overflow-hidden bg-white', className)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img {...media.props} src={poster} alt={still ? '' : alt} loading={eager ? 'eager' : 'lazy'}
            className={cn('h-full w-full', fit === 'cover' ? 'object-cover object-top' : 'object-contain')} />
          <MediaBadge kind="pdf" label="PDF" />
        </span>
      );
      return still ? picture : (
        <a {...media.props} href={src} target="_blank" rel="noreferrer" className="block h-full w-full">
          {picture}<span className="sr-only">{t('file.open')}: {alt} ({t('file.pdf')})</span>
        </a>
      );
    }
    return <MediaCover kind="pdf" label={t('file.pdf')} href={still ? undefined : src} className={className} />;
  }

  return <MediaCover kind="document" label={t('cover.document')} href={still ? undefined : src} className={className} />;
}

export type CoverKind = 'audio' | 'video' | 'pdf' | 'document';
const COVER_ICON = { audio: AudioLines, video: Film, pdf: FileText, document: FileIcon } as const;

/**
 * The museum cover (24.12.2026): what a tile shows when a file has no picture
 * — an audio recording, a text, a video or PDF with no poster yet — instead of
 * a blank grey box. Parchment, a gold frame and a faint arch, an indigo medal
 * with the medium's icon, and the medium named in words. The same everywhere
 * (fixed colours, not the page's theme). Indigo on parchment 12.4:1, the
 * icon parchment on indigo 12.4:1, the "Open" link 5.5:1; the gold frame is
 * decoration only (never text, never a control's edge). It scales from the
 * home page's six-up row to a record page.
 */
export function MediaCover({ kind, label, href, className }: { kind: CoverKind; label: string; href?: string; className?: string }) {
  const t = useMessages();
  const media = usePublicMedia();
  const Icon = COVER_ICON[kind];
  const content = (
    <>
      <span aria-hidden className="pointer-events-none absolute inset-1.5 rounded-[inherit] border border-[#c59b27]/80" />
      <span aria-hidden className="pointer-events-none absolute inset-x-[18%] top-3 bottom-1.5 rounded-t-full border border-b-0 border-[#1b2a4a]/15" />
      <span aria-hidden className="relative flex aspect-square w-[34%] max-w-16 min-w-9 items-center justify-center rounded-full bg-[#1b2a4a] text-[#f5efe6] shadow-sm ring-2 ring-[#c59b27]/70">
        <Icon className="h-1/2 w-1/2" strokeWidth={1.75} />
      </span>
      <span className="relative line-clamp-2 max-w-full px-2 text-xs leading-snug font-medium break-words sm:text-sm">{label}</span>
      {href && <span className="relative text-xs text-[#9e4609] underline underline-offset-2">{t('file.open')}</span>}
    </>
  );
  const classes = cn('relative flex h-full w-full flex-col items-center justify-center gap-2 overflow-hidden bg-[#f5efe6] p-3 text-center text-[#1b2a4a]', className);
  return href ? (
    <a {...media.props} href={href} target="_blank" rel="noreferrer" data-media-cover={kind} className={cn(classes, 'hover:bg-[#efe6d6]')}>{content}</a>
  ) : (
    <span {...media.props} data-media-cover={kind} className={classes}>{content}</span>
  );
}

/** "Video" / "PDF" on a made poster, so a still never reads as a photograph. White on indigo 14.2:1. */
export function MediaBadge({ kind, label }: { kind: 'video' | 'pdf'; label: string }) {
  return (
    <span data-media-badge={kind} className="absolute start-2 top-2 inline-flex items-center gap-1 rounded-full bg-[#1b2a4a] px-2 py-0.5 text-xs font-semibold text-white shadow-sm">
      {kind === 'video' ? <Play size={11} fill="currentColor" aria-hidden /> : <FileText size={11} aria-hidden />}
      {label}
    </span>
  );
}
