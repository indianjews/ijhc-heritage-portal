/**
 * Pure choices for the redesigned home page (no I/O, no React): which picture
 * stands for a category, which three categories are featured, and what kind of
 * holding a record is. Nothing here invents data: counts and pictures come from
 * published records only.
 */
import { fileKind } from '@/lib/files/validate';
import { CATEGORIES, type ItemCategory, type ItemFile } from '@/lib/types';

export type MediaKind = 'photo' | 'document' | 'audio' | 'video';

export interface ShowcaseEntry<T extends { file: ItemFile | null }> {
  category: ItemCategory;
  count: number;
  items: T[];
}

/** The first record with a still picture: an image, or a video or PDF with a made poster (0056). */
export function pickCover<T extends { file: ItemFile | null }>(items: T[]): T | null {
  return items.find((item) => {
    if (!item.file) return false;
    const kind = fileKind(item.file.mime_type);
    return kind === 'image' || Boolean(item.file.thumbnail_path && (kind === 'video' || kind === 'pdf'))
      || (kind === 'video' && Boolean(item.file.preview_path));
  }) ?? null;
}

/**
 * Three categories to feature: the best-populated first (ties keep the fixed
 * order), then the remaining fixed categories in their usual order, so the
 * section is never empty or random.
 */
export function featuredCategories<T extends { file: ItemFile | null }>(showcase: ShowcaseEntry<T>[], take = 3): ShowcaseEntry<T>[] {
  const order = (c: ItemCategory) => CATEGORIES.indexOf(c);
  const populated = showcase.filter((s) => s.count > 0).sort((a, b) => b.count - a.count || order(a.category) - order(b.category));
  const rest = showcase.filter((s) => s.count === 0).sort((a, b) => order(a.category) - order(b.category));
  return [...populated, ...rest].slice(0, take);
}

export function mediaKind(file: ItemFile | null): MediaKind {
  if (!file) return 'document';
  const kind = fileKind(file.mime_type);
  return kind === 'image' ? 'photo' : kind === 'audio' ? 'audio' : kind === 'video' ? 'video' : 'document';
}
