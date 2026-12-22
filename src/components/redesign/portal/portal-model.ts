/**
 * The redesigned portal's URL, as pure functions (client-safe, no I/O). The
 * URL is the state: every filter, pill, tag chip and page is a link built
 * here, so the back button, shared links and the home page's links
 * (`?q=`, `?category=`) all land on the same view. Parameter names are the
 * classic portal's own; only `keyword` may repeat (several tags, all required).
 */
import { FACETS, validDay, type Facet } from '@/lib/items/portal-facets';
import { CATEGORIES, COMMUNITIES, type Community, type ItemCategory } from '@/lib/types';

export type Params = Record<string, string | string[] | undefined>;

/** The media types the `kind` facet knows (portal-facets.ts). */
export const KINDS = ['photograph', 'document', 'audio', 'video'] as const;
/** At most this many tags at once; more is never a real search. */
export const MAX_KEYWORDS = 10;

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)?.trim() || undefined;
const all = (value: string | string[] | undefined) => (Array.isArray(value) ? value : value ? [value] : []);

export interface ParsedPortal {
  query?: string;
  category?: ItemCategory;
  community?: Community;
  keywords: string[];
  contributor?: string;
  page?: string;
  /** What queries.ts takes (PortalFilters without paging). */
  filters: Partial<Record<Facet, string>> & {
    query?: string; category?: ItemCategory; community?: Community; from?: string; to?: string; person?: string; keywords?: string[];
  };
}

export function parsePortal(params: Params): ParsedPortal {
  const category = CATEGORIES.includes(one(params.category) as ItemCategory) ? one(params.category) as ItemCategory : undefined;
  const community = COMMUNITIES.includes(one(params.community) as Community) ? one(params.community) as Community : undefined;
  const keywords = [...new Set(all(params.keyword).map((k) => k.trim()).filter(Boolean))].slice(0, MAX_KEYWORDS);
  const query = one(params.q);
  const others = Object.fromEntries(
    FACETS.filter((key) => !['category', 'community', 'keyword'].includes(key)).map((key) => [key, one(params[key])]),
  ) as Partial<Record<Facet, string>>;
  if (others.kind && !(KINDS as readonly string[]).includes(others.kind)) others.kind = undefined;
  return {
    query, category, community, keywords, contributor: one(params.contributor), page: one(params.page),
    filters: {
      ...others, query, category, community,
      from: validDay(one(params.from)), to: validDay(one(params.to)),
      person: one(params.person)?.slice(0, 200),
      ...(keywords.length ? { keywords } : {}),
    },
  };
}

/** The current URL as search params, repeated `keyword` kept. */
export function toSearch(params: Params): URLSearchParams {
  const out = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) for (const v of all(value)) if (v) out.append(key, v);
  return out;
}

const href = (search: URLSearchParams) => { const text = search.toString(); return text ? `/portal?${text}` : '/portal'; };

/** Sets (or, with null, removes) single-valued params; any change goes back to page 1. */
export function hrefWith(params: Params, changes: Record<string, string | null>): string {
  const next = toSearch(params);
  next.delete('page');
  for (const [key, value] of Object.entries(changes)) { if (value) next.set(key, value); else next.delete(key); }
  return href(next);
}

/** A facet option: choosing the selected value again removes it. */
export function toggleHref(params: Params, key: string, value: string): string {
  return hrefWith(params, { [key]: one(params[key]) === value ? null : value });
}

export function hasKeyword(params: Params, term: string): boolean {
  return all(params.keyword).includes(term);
}

/** Adds a tag (keeping the search text and every other filter), or removes it if present. */
export function toggleKeywordHref(params: Params, term: string): string {
  const next = toSearch(params);
  next.delete('page');
  const current = next.getAll('keyword');
  next.delete('keyword');
  const kept = current.includes(term) ? current.filter((k) => k !== term) : [...current, term].slice(0, MAX_KEYWORDS);
  for (const k of kept) next.append('keyword', k);
  return href(next);
}

export function pageHref(params: Params, page: number): string {
  const next = toSearch(params);
  next.set('page', String(page));
  return href(next);
}

/** Every filter the URL holds, each with the link that removes it. */
export const PILL_KEYS = ['q', 'category', 'kind', 'period', 'community', 'family', 'origin', 'language', 'field', 'person', 'contributor', 'from', 'to'] as const;
export type PillKey = typeof PILL_KEYS[number] | 'keyword';
export interface Pill { key: PillKey; value: string; removeHref: string }

export function activePills(params: Params): Pill[] {
  const parsed = parsePortal(params);
  const valid: Record<string, string | undefined> = {
    q: parsed.query, category: parsed.category, community: parsed.community, contributor: parsed.contributor,
    from: parsed.filters.from, to: parsed.filters.to, person: parsed.filters.person,
    kind: parsed.filters.kind, period: parsed.filters.period, family: parsed.filters.family, origin: parsed.filters.origin,
    language: parsed.filters.language, field: parsed.filters.field,
  };
  const pills: Pill[] = PILL_KEYS.flatMap((key) => (valid[key] ? [{ key, value: valid[key]!, removeHref: hrefWith(params, { [key]: null }) }] : []));
  for (const term of parsed.keywords) pills.push({ key: 'keyword', value: term, removeHref: toggleKeywordHref(params, term) });
  return pills;
}
