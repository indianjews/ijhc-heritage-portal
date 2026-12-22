import Link from 'next/link';
import { ArrowLeft, X } from 'lucide-react';
import { fieldDef } from '@/lib/fields/registry';
import { fieldLabel } from '@/lib/fields/labels';
import { getMessages } from '@/lib/i18n';
import { categoryKey, communityKey } from '@/lib/i18n/labels';
import type { MessageKey } from '@/lib/i18n/messages';
import { pagination, type FacetOption, type FacetOptions } from '@/lib/items/portal-facets';
import { countPublishedItems, getKeywordLabels, getPortalFacetOptions, listItemsByContributor, listPublishedItems } from '@/lib/items/queries';
import { presentMany } from '@/lib/translate/render';
import { CATEGORIES, COMMUNITIES, type Community, type ItemCategory } from '@/lib/types';
import type { MediaKind } from '../home-model';
import { FacetSection, type FacetLink } from './facet-section';
import { FilterDrawer } from './filter-drawer';
import { PortalSearch } from './portal-search';
import { KINDS, activePills, hasKeyword, pageHref, parsePortal, toggleHref, toggleKeywordHref, type Params, type Pill } from './portal-model';
import { ResultCard } from './result-card';

/**
 * The archive's search and browse page in the admin-only redesign preview.
 * Same data and the same URL as the classic /portal (queries.ts, the classic
 * parameter names), drawn as a faceted sidebar beside a museum grid. Counts
 * come from the server's facet projection, never from the browser.
 */
const PER_PAGE = 48;
const KIND_MEDIA: Record<(typeof KINDS)[number], MediaKind> = { photograph: 'photo', document: 'document', audio: 'audio', video: 'video' };

export async function RedesignPortal({ params }: { params: Params }) {
  const parsed = parsePortal(params);
  const { filters } = parsed;
  const [{ t, language }, contributions, archiveTotal] = await Promise.all([
    getMessages(),
    parsed.contributor ? listItemsByContributor(parsed.contributor, filters) : Promise.resolve(null),
    countPublishedItems(filters),
  ]);
  const options = await getPortalFacetOptions(filters, contributions?.map((item) => item.id));
  const total = contributions?.length ?? archiveTotal;
  const { page, pages, offset } = pagination(total, parsed.page, PER_PAGE);
  const found = contributions ? contributions.slice(offset, offset + PER_PAGE) : await listPublishedItems({ ...filters, offset, limit: PER_PAGE });
  const { items } = await presentMany(found);

  const tagTerms = [...new Set([...options.keyword.map((o) => o.value), ...items.flatMap((i) => i.keywords ?? []), ...parsed.keywords])];
  const tagNames = await getKeywordLabels(tagTerms, language.code).catch(() => ({} as Record<string, string>));
  const tagLabel = (term: string) => tagNames[term] ?? term;
  const mediaLabel = (kind: MediaKind) => t(`rd.media.${kind}` as MessageKey);

  function valueLabel(key: string, value: string): string {
    if (key === 'category') return t(categoryKey(value as ItemCategory));
    if (key === 'community') return t(communityKey(value as Community));
    if (key === 'kind') return mediaLabel(KIND_MEDIA[value as (typeof KINDS)[number]] ?? 'document');
    if (key === 'keyword') return tagLabel(value);
    if (key === 'field') {
      try { const def = fieldDef(JSON.parse(value)[0]); if (def) return `${fieldLabel(t, def)}: ${JSON.parse(value)[1]}`; } catch { /* a malformed URL stays removable */ }
    }
    if (key === 'family') return options.family.find((o) => o.value === value)?.label ?? value;
    return value;
  }
  const keyLabel = (key: Pill['key']) => t(key === 'q' ? 'rd.portal.pillSearch' : key === 'keyword' ? 'rd.portal.pillTag' : `filters.${key}` as MessageKey);
  const pills = activePills(params);

  const links = (key: keyof FacetOptions, list: FacetOption[], order?: readonly string[]): FacetLink[] => {
    const selected = key === 'keyword' ? parsed.keywords : [((key === 'category' ? parsed.category : key === 'community' ? parsed.community : filters[key]) ?? '') as string].filter(Boolean);
    const known = new Map(list.map((o) => [o.value, o]));
    for (const value of selected) if (!known.has(value)) known.set(value, { value, label: value, count: 0 });
    let all = [...known.values()];
    if (order) all = all.sort((a, b) => order.indexOf(a.value) - order.indexOf(b.value));
    if (key === 'keyword') all = all.sort((a, b) => b.count - a.count || tagLabel(a.value).localeCompare(tagLabel(b.value)));
    return all.map((o) => ({
      value: o.value, label: valueLabel(key, o.value), count: o.count,
      selected: key === 'keyword' ? hasKeyword(params, o.value) : selected.includes(o.value),
      href: key === 'keyword' ? toggleKeywordHref(params, o.value) : toggleHref(params, key, o.value),
    }));
  };

  const first = total ? offset + 1 : 0;
  const last = Math.min(offset + PER_PAGE, total);

  return (
    <div className="mx-auto max-w-7xl px-4 pt-5 pb-14 sm:px-6">
      <Link href="/" className="inline-flex min-h-11 items-center gap-2 rounded-full font-medium text-[var(--rd-indigo)] underline-offset-4 hover:underline">
        <ArrowLeft size={18} className="rtl:rotate-180" aria-hidden />{t('rd.portal.backHome')}
      </Link>
      <header className="mt-2 mb-6">
        <h1 className="font-display text-3xl text-[var(--rd-indigo)] sm:text-4xl">{t('rd.portal.title')}</h1>
        <p className="mt-1 text-[var(--rd-muted)]">{t('rd.portal.intro')}</p>
        <span aria-hidden className="mt-3 block h-px w-24 bg-[var(--rd-gold)]" />
      </header>

      <div className="gap-8 lg:grid lg:grid-cols-[17rem_minmax(0,1fr)]">
        <FilterDrawer active={pills.length}>
          <aside aria-labelledby="rd-filters" className="rounded-2xl border border-[var(--rd-gold)]/50 bg-[var(--rd-tint)] p-4">
            <h2 id="rd-filters" className="px-1 text-xl font-medium text-[var(--rd-indigo)]">{t('rd.portal.filters')}</h2>
            <FacetSection title={t('filters.category')} options={links('category', options.category, CATEGORIES)} />
            <FacetSection title={t('filters.kind')} options={links('kind', options.kind, KINDS)} />
            <FacetSection title={t('filters.period')} options={links('period', options.period)} />
            <FacetSection title={t('rd.portal.tags')} options={links('keyword', options.keyword)} />
            <FacetSection title={t('filters.community')} options={links('community', options.community, COMMUNITIES)} defaultOpen={Boolean(parsed.community)} />
            {pills.length > 0 && (
              <Link href="/portal" className="mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-full border border-[var(--rd-indigo)] bg-[var(--rd-card)] font-medium text-[var(--rd-indigo)] hover:bg-[var(--rd-bg)]">
                {t('rd.portal.clearAll')}
              </Link>
            )}
          </aside>
        </FilterDrawer>

        <section aria-labelledby="rd-results" className="min-w-0">
          <h2 id="rd-results" className="sr-only">{t('rd.portal.results')}</h2>
          <PortalSearch params={params} query={parsed.query ?? ''}
            tags={options.keyword.map((o) => ({ term: o.value, label: tagLabel(o.value), count: o.count }))} />

          {pills.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <span className="sr-only">{t('rd.portal.active')}</span>
              {pills.map((pill) => {
                const name = `${keyLabel(pill.key)}: ${valueLabel(pill.key, pill.value)}`;
                return (
                  <span key={`${pill.key}-${pill.value}`} className="rd-on-saffron inline-flex min-h-11 max-w-full items-center gap-1 rounded-full bg-[var(--rd-saffron)] ps-4 pe-1 text-sm font-medium text-white">
                    <bdi dir="auto" className="min-w-0 break-words">{name}</bdi>
                    <Link href={pill.removeHref} scroll={false} aria-label={t('rd.portal.removeFilter', { name })}
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full hover:bg-[var(--rd-saffron-hover)]">
                      <X size={16} aria-hidden />
                    </Link>
                  </span>
                );
              })}
              <Link href="/portal" className="inline-flex min-h-11 items-center px-2 font-medium text-[var(--rd-saffron-hover)] underline underline-offset-4">{t('rd.portal.clearAll')}</Link>
            </div>
          )}

          <p role="status" aria-live="polite" className="mt-4 text-[var(--rd-muted)]">
            {total ? t('rd.portal.showing', { first, last, total }) : t('rd.portal.none')}
          </p>

          {items.length === 0 ? (
            <div className="mt-6 rounded-2xl border border-dashed border-[var(--rd-gold)] bg-[var(--rd-tint)] p-10 text-center">
              <p className="text-xl font-medium text-[var(--rd-indigo)]">{t('rd.portal.emptyTitle')}</p>
              <p className="mx-auto mt-2 max-w-md text-[var(--rd-muted)]">{t('rd.portal.emptyBody')}</p>
              {pills.length > 0 && <Link href="/portal" className="rd-cta mt-6 inline-flex min-h-11 items-center rounded-full px-6 font-medium">{t('rd.portal.clearFilters')}</Link>}
            </div>
          ) : (
            <ul className="mt-5 grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-3">
              {items.map((item) => (
                <li key={item.id}>
                  <ResultCard item={item} params={params} t={(key, vars) => t(key, vars)} tagLabel={tagLabel} mediaLabel={mediaLabel}
                    categoryLabel={t(categoryKey(item.category))} />
                </li>
              ))}
            </ul>
          )}

          {pages > 1 && (
            <nav aria-label={t('filters.page', { page, pages })} className="mt-8 flex flex-wrap items-center justify-center gap-3">
              {page > 1 && <Link href={pageHref(params, page - 1)} className="inline-flex min-h-11 items-center rounded-full border border-[var(--rd-indigo)] px-5 font-medium text-[var(--rd-indigo)] hover:bg-[var(--rd-tint)]">{t('filters.previous')}</Link>}
              <span className="text-[var(--rd-muted)]">{t('filters.page', { page, pages })}</span>
              {page < pages && <Link href={pageHref(params, page + 1)} className="inline-flex min-h-11 items-center rounded-full border border-[var(--rd-indigo)] px-5 font-medium text-[var(--rd-indigo)] hover:bg-[var(--rd-tint)]">{t('filters.next')}</Link>}
            </nav>
          )}
        </section>
      </div>
    </div>
  );
}
