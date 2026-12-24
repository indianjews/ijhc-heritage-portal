import { SearchInput } from '@/components/search-input';
import Link from 'next/link';
import { ArrowRight, FileText, Image as ImageIcon, Music, Search, Video } from 'lucide-react';
import { FilePreview } from '@/components/file-preview';
import { getMessages } from '@/lib/i18n';
import { categoryKey } from '@/lib/i18n/labels';
import type { MessageKey } from '@/lib/i18n/messages';
import { listCategoryShowcase, listRecentlyPublished } from '@/lib/items/queries';
import { presentMany } from '@/lib/translate/render';
import { CategorySlider, type CategoryCard } from './category-slider';
import { HeroImage } from './hero-image';
import { featuredCategories, mediaKind, pickCover, type MediaKind } from './home-model';

/**
 * The redesigned home page (admin-only preview; see src/lib/ui-preview.ts).
 * Hero with the archive search, the fixed categories as a row of arch cards,
 * the newest published records, and three featured categories. Every number
 * and picture comes from published records; nothing is invented.
 */
/** Six newest records, one compact row of six on wide screens (24.12.2026). */
export const RECENT = 6;
const categoryHref = (category: string) => `/portal?category=${encodeURIComponent(category)}`;
const MEDIA_ICON: Record<MediaKind, typeof ImageIcon> = { photo: ImageIcon, document: FileText, audio: Music, video: Video };

export async function RedesignHome() {
  const [{ t }, showcase, newest] = await Promise.all([
    getMessages(),
    listCategoryShowcase().catch(() => []),
    listRecentlyPublished(RECENT).catch(() => []),
  ]);
  const { items: recent } = await presentMany(newest);
  const label = (category: Parameters<typeof categoryKey>[0]) => t(categoryKey(category));

  const cards: CategoryCard[] = showcase.map((entry) => {
    const cover = pickCover(entry.items);
    return {
      category: entry.category,
      label: label(entry.category),
      countLabel: t(entry.count === 1 ? 'rd.categories.one' : 'rd.categories.count', { count: entry.count }),
      href: categoryHref(entry.category),
      cover: cover?.file ? { file: cover.file, alt: cover.title } : null,
    };
  });
  const featured = featuredCategories(showcase);

  return (
    <div className="pb-6">
      {/* ── hero ─────────────────────────────────────────────────────────── */}
      {/* Proportions (24.12.2026), scaled to the compact recent row: padding py-20/sm:py-28 → py-10/sm:py-14,
          headline text-4xl/sm:text-6xl → text-3xl/sm:text-5xl, gaps mt-4/mt-5/mt-9 → mt-2/mt-3/mt-6.
          About 600px → 340px tall on a laptop, so the categories show above the fold. */}
      <section aria-labelledby="rd-hero-title" data-home-section="hero" className="mx-auto max-w-7xl px-4 pt-4 sm:px-6">
        <div data-hero-panel className="rd-hero rd-on-dark relative isolate overflow-hidden rounded-[1.5rem] px-6 py-10 text-center shadow-lg sm:py-14">
          <HeroImage />
          <span aria-hidden className="rd-hero-scrim absolute inset-0" />
          {/* A quiet arch, drawn in gold, behind the words. */}
          <span aria-hidden className="pointer-events-none absolute inset-x-[12%] top-5 bottom-0 rounded-t-full border border-b-0 border-[var(--rd-gold)]/50" />
          <div className="relative mx-auto max-w-3xl">
            <p className="text-xs font-medium tracking-[0.18em] text-[var(--rd-on-dark)] uppercase sm:text-sm">{t('site.name')}</p>
            <h1 id="rd-hero-title" className="mt-2 font-display text-3xl leading-tight font-medium text-white sm:text-5xl">{t('rd.hero.title')}</h1>
            <p className="mx-auto mt-3 max-w-2xl text-base leading-relaxed text-[var(--rd-on-dark)] sm:text-lg">{t('rd.hero.subtitle')}</p>
            {/* A plain GET form: works without JavaScript, lands on the archive's own search. */}
            <form action="/portal" method="get" role="search" aria-label={t('rd.hero.searchLabel')} className="mx-auto mt-6 flex max-w-xl items-center gap-2 rounded-full bg-[var(--rd-card)] p-1.5 shadow-md">
              <label htmlFor="rd-hero-q" className="sr-only">{t('rd.hero.searchLabel')}</label>
              <Search size={18} className="ms-3 shrink-0 text-[var(--rd-muted)]" aria-hidden />
              <SearchInput id="rd-hero-q" name="q" required placeholder={t('rd.hero.searchHint')}
                className="min-h-11 min-w-0 flex-1 rounded-full bg-transparent px-2 text-[var(--rd-text)]" />
              <button type="submit" className="rd-cta inline-flex min-h-11 shrink-0 items-center rounded-full px-6 font-medium">{t('rd.hero.searchButton')}</button>
            </form>
          </div>
        </div>
      </section>

      {/* ── categories ───────────────────────────────────────────────────── */}
      {/* Spacing (24.12.2026): hero → here mt-5 (was mt-16); heading → cards mb-1 + rule mb-3 (was mb-2 + mb-6 + the arrow row). */}
      <section aria-labelledby="rd-categories" data-home-section="categories" className="mx-auto mt-5 max-w-7xl px-4 sm:px-6">
        <div className="mb-1 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="rd-categories" className="font-display text-3xl text-[var(--rd-indigo)]">{t('rd.categories.heading')}</h2>
            <p className="mt-1 text-[var(--rd-muted)]">{t('rd.categories.intro')}</p>
          </div>
        </div>
        <span aria-hidden className="mb-3 block h-px w-24 bg-[var(--rd-gold)]" />
        <CategorySlider cards={cards} />
      </section>

      {/* ── recently added ───────────────────────────────────────────────── */}
      {recent.length > 0 && (
        // Spacing: categories → here mt-9 (was mt-14); inside top pt-3.5 (was 14); inside bottom pb-6 (was 14).
        <section aria-labelledby="rd-recent" data-home-section="recent" className="mt-9 bg-[var(--rd-tint)] pt-3.5 pb-6">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-3">
              <h2 id="rd-recent" className="font-display text-3xl text-[var(--rd-indigo)]">{t('rd.recent.heading')}</h2>
              <Link href="/portal" className="inline-flex min-h-11 items-center gap-1.5 font-medium text-[var(--rd-saffron-hover)] underline-offset-4 hover:underline">
                {t('rd.recent.all')}<ArrowRight size={16} className="rtl:rotate-180" aria-hidden />
              </Link>
            </div>
            <ul data-recent-grid className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {recent.map((item) => {
                const kind = mediaKind(item.file);
                const Icon = MEDIA_ICON[kind];
                return (
                  <li key={item.id}>
                    <Link href={`/portal/${item.id}`} data-recent-card className="group flex h-full min-w-0 flex-col overflow-hidden rounded-xl border border-[var(--rd-gold)]/60 bg-[var(--rd-card)] shadow-sm transition-shadow hover:shadow-md focus-visible:outline-offset-4">
                      <span className="block aspect-[4/3] bg-[var(--rd-tint)] p-1.5">
                        <span className="block h-full w-full overflow-hidden rounded-md">
                          <FilePreview file={item.file} alt={item.title} still fit="contain" />
                        </span>
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-1 p-2.5">
                        <span className="inline-flex w-fit max-w-full items-center gap-1 truncate rounded-full border border-[var(--rd-indigo)]/20 bg-[var(--rd-bg)] px-2 py-0.5 text-xs font-medium text-[var(--rd-indigo)]">
                          <Icon size={12} className="shrink-0" aria-hidden />{t(`rd.media.${kind}` as MessageKey)}
                        </span>
                        <span dir="auto" className="line-clamp-2 text-sm leading-snug font-medium break-words text-[var(--rd-indigo)] group-hover:underline">{item.title}</span>
                        <span className="mt-auto line-clamp-2 text-xs text-[var(--rd-muted)]">
                          {label(item.category)}{item.period ? <> · <bdi dir="auto">{item.period}</bdi></> : null}
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
      )}

      {/* ── featured categories ──────────────────────────────────────────── */}
      {/* Spacing: recently added → here mt-5 (was mt-16). Proportions (24.12.2026): rule mt-2 mb-8 → mt-1 mb-3;
          cards p-5 rounded-3xl → p-3.5 rounded-2xl, picture 4:3 → 16:9, title text-2xl → text-lg,
          words → text-sm, CTA mt-6 → mt-3; grid gap-6 → gap-4, two columns from sm. */}
      <section aria-labelledby="rd-featured" data-home-section="featured" className="mx-auto mt-5 max-w-7xl px-4 sm:px-6">
        <h2 id="rd-featured" className="font-display text-3xl text-[var(--rd-indigo)]">{t('rd.featured.heading')}</h2>
        <span aria-hidden className="mt-1 mb-3 block h-px w-24 bg-[var(--rd-gold)]" />
        <ul data-featured-grid className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {featured.map((entry) => {
            const cover = pickCover(entry.items);
            return (
              <li key={entry.category} data-featured-card className="rd-on-dark flex min-w-0 flex-col rounded-2xl bg-[var(--rd-indigo)] p-3.5 shadow-md">
                <span className="block aspect-[16/9] overflow-hidden rounded-xl border border-[var(--rd-gold)] bg-[var(--rd-indigo-2)]">
                  {cover?.file ? <FilePreview file={cover.file} alt="" still /> : (
                    <span aria-hidden className="flex h-full items-center justify-center text-[var(--rd-on-dark-muted)]"><ImageIcon size={28} /></span>
                  )}
                </span>
                <h3 className="mt-3 text-lg font-medium break-words text-white">{label(entry.category)}</h3>
                <p className="mt-1 flex-1 text-sm leading-relaxed break-words text-[var(--rd-on-dark-muted)]">{t(`rd.category.${entry.category}` as MessageKey)}</p>
                <Link href={categoryHref(entry.category)} className="rd-cta mt-3 inline-flex min-h-11 w-fit max-w-full items-center gap-2 rounded-full px-4 text-sm font-medium">
                  {t('rd.featured.cta', { category: label(entry.category) })}<ArrowRight size={16} className="rtl:rotate-180" aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
