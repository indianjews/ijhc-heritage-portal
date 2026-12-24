'use client';

import { FileText, Play } from 'lucide-react';
import { FilePreview, MediaBadge } from '@/components/file-preview';
import { posterUrl } from '@/lib/files/thumbnails';
import { usePublicMedia } from '@/components/public-media';
import { thumbUrl } from '@/lib/files/urls';
import type { ItemFile } from '@/lib/types';
import type { MediaKind } from '../home-model';

/**
 * The 4:3 frame on a result card, drawn for what the record is:
 * a photograph on a parchment mat; a document as its first page when one was
 * rendered, else a parchment page with ruled lines; a recording as an indigo
 * waveform with a play mark (it plays on the record's page, not here); a video
 * as its poster plate. Every frame is the same size, so the grid stays even.
 * The frame is decorative except a photograph or page, which carries the
 * record's title as its alt text.
 */
export function ResultMedia({ file, kind, title, seed }: { file: ItemFile | null; kind: MediaKind; title: string; seed: string }) {
  const media = usePublicMedia();
  if (kind === 'audio') return <AudioWave seed={seed} />;
  if (kind === 'document') {
    // A PDF's first page drawn at upload (0056), with its "PDF" mark.
    if (file?.thumbnail_path) {
      return (
        <span className="relative flex h-full w-full items-center justify-center bg-[var(--rd-tint)] p-3" data-media="document">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img {...media.props} src={posterUrl(file.id)} alt={title} loading="lazy" className="h-full w-auto max-w-full rounded-sm border border-[var(--rd-gold)]/60 bg-white object-contain shadow-sm" />
          <MediaBadge kind="pdf" label="PDF" />
        </span>
      );
    }
    if (file?.preview_path) {
      return (
        <span className="flex h-full w-full items-center justify-center bg-[var(--rd-tint)] p-3" data-media="document">
          {/* A signed, expiring URL: next/image would cache it past its life. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img {...media.props} src={thumbUrl(file)} alt={title} loading="lazy" className="h-full w-auto max-w-full rounded-sm border border-[var(--rd-gold)]/60 bg-white object-contain shadow-sm" />
        </span>
      );
    }
    return (
      <span aria-hidden className="flex h-full w-full items-center justify-center bg-[var(--rd-tint)] p-4" data-media="document">
        <span className="relative flex h-full w-[58%] flex-col gap-2 rounded-sm border border-[var(--rd-gold)]/70 bg-[#fffdf8] px-4 pt-6 shadow-sm">
          {[90, 75, 85, 60, 80, 45].map((w, i) => <span key={i} className="h-1 rounded-full bg-[var(--rd-indigo)]/15" style={{ width: `${w}%` }} />)}
          <FileText size={22} className="absolute end-2 bottom-2 text-[var(--rd-indigo-2)]" />
        </span>
      </span>
    );
  }
  return (
    <span className="block h-full w-full bg-[var(--rd-tint)] p-2" data-media={kind}>
      <span className="block h-full w-full overflow-hidden rounded-lg">
        <FilePreview file={file} alt={title} still />
      </span>
    </span>
  );
}

/** A waveform that is the same for the same record (seeded by its id), so it never jumps. */
export function waveBars(seed: string, count = 28): number[] {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    h = Math.imul(h ^ (h >>> 13), 0x5bd1e995) + i;
    bars.push(18 + (Math.abs(h) % 64));
  }
  return bars;
}

export function AudioWave({ seed }: { seed: string }) {
  const bars = waveBars(seed);
  return (
    <span aria-hidden className="relative flex h-full w-full items-center justify-center bg-[var(--rd-indigo)]" data-media="audio">
      <svg viewBox="0 0 280 100" preserveAspectRatio="none" className="h-1/2 w-4/5">
        {bars.map((height, i) => (
          <rect key={i} x={i * 10 + 2} y={(100 - height) / 2} width="5" height={height} rx="2.5" fill={i % 3 === 0 ? '#e07a22' : '#f5efe6'} opacity={i % 3 === 0 ? 1 : 0.85} />
        ))}
      </svg>
      <span className="absolute flex h-14 w-14 items-center justify-center rounded-full bg-[var(--rd-bg)] text-[var(--rd-indigo)] shadow-md ring-4 ring-[var(--rd-gold)]/60">
        <Play size={24} fill="currentColor" className="translate-x-[2px] rtl:-translate-x-[2px]" />
      </span>
    </span>
  );
}
