import Link from 'next/link';
import { FileText, Image as ImageIcon, Music, Video } from 'lucide-react';
import type { Item, ItemFile } from '@/lib/types';
import { mediaKind, type MediaKind } from '../home-model';
import { ResultMedia } from './result-media';
import { hasKeyword, toggleKeywordHref, type Params } from './portal-model';

const ICON: Record<MediaKind, typeof ImageIcon> = { photo: ImageIcon, document: FileText, audio: Music, video: Video };
/** Tags shown on a card; the rest are on the record. Keeps every card the same height. */
export const CARD_TAGS = 3;

/**
 * A result: the uniform 4:3 frame, then everything to read below it on white
 * (never over the picture): the title as the link to the record, period and
 * place, an indigo category pill, the media type, and up to three tags that
 * each toggle that tag as a filter.
 */
export function ResultCard({ item, params, t, categoryLabel, mediaLabel, tagLabel }: {
  item: Item & { file: ItemFile | null };
  params: Params;
  t: (key: 'rd.portal.addTag' | 'rd.portal.removeTagFilter' | 'rd.portal.moreTags', vars?: Record<string, string | number>) => string;
  categoryLabel: string;
  mediaLabel: (kind: MediaKind) => string;
  tagLabel: (term: string) => string;
}) {
  const kind = mediaKind(item.file);
  const Icon = ICON[kind];
  const tags = item.keywords ?? [];
  const place = [item.period, item.origin_place].filter(Boolean) as string[];
  return (
    <article className="flex h-full flex-col overflow-hidden rounded-xl border border-[var(--color-rule)] bg-[var(--rd-card)] shadow-[0_1px_3px_rgb(27_42_74/0.08)]">
      <div className="aspect-[4/3] overflow-hidden border-b border-[var(--rd-gold)]/40">
        <ResultMedia file={item.file} kind={kind} title={item.title} seed={item.id} />
      </div>
      <div className="flex flex-1 flex-col gap-2.5 p-4">
        <h3 className="text-lg leading-snug font-medium">
          <Link href={`/portal/${item.id}`} dir="auto" className="line-clamp-2 text-[var(--rd-indigo)] underline-offset-4 hover:underline">{item.title}</Link>
        </h3>
        {place.length > 0 && (
          <p className="text-sm text-[var(--rd-muted)]">{place.map((p, i) => <span key={i}>{i > 0 && ' · '}<bdi dir="auto">{p}</bdi></span>)}</p>
        )}
        <p className="flex flex-wrap items-center gap-2 text-xs font-medium">
          <span className="rounded-full bg-[var(--rd-indigo)] px-2.5 py-1 text-white">{categoryLabel}</span>
          <span className="inline-flex items-center gap-1 rounded-full border border-[var(--rd-indigo)]/25 px-2.5 py-1 text-[var(--rd-indigo)]">
            <Icon size={13} aria-hidden />{mediaLabel(kind)}
          </span>
        </p>
        {tags.length > 0 && (
          <ul className="mt-auto flex flex-wrap items-center gap-1.5 pt-1">
            {tags.slice(0, CARD_TAGS).map((term) => {
              const on = hasKeyword(params, term);
              const label = tagLabel(term);
              return (
                <li key={term}>
                  <Link href={toggleKeywordHref(params, term)} scroll={false}
                    aria-label={t(on ? 'rd.portal.removeTagFilter' : 'rd.portal.addTag', { tag: label })}
                    className={`inline-flex min-h-11 items-center rounded-full border px-3 text-sm ${on ? 'border-[var(--rd-indigo)] bg-[var(--rd-indigo)] text-white' : 'border-[var(--color-control)] bg-[var(--rd-bg)] text-[var(--rd-text)] hover:bg-[var(--rd-tint)]'}`}>
                    <bdi dir="auto">#{label}</bdi>
                  </Link>
                </li>
              );
            })}
            {tags.length > CARD_TAGS && <li className="text-sm text-[var(--rd-muted)]">{t('rd.portal.moreTags', { count: tags.length - CARD_TAGS })}</li>}
          </ul>
        )}
      </div>
    </article>
  );
}
