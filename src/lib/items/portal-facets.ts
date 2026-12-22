import { fieldDef } from '@/lib/fields/registry';
import type { Community, ItemCategory } from '@/lib/types';

export const FACETS = ['community', 'category', 'keyword', 'family', 'period', 'origin', 'kind', 'language', 'field'] as const;
export type Facet = typeof FACETS[number];
export type FacetFilters = Partial<Record<Facet, string>> & {
  from?: string;
  to?: string;
  /** A contributor or collector name, matched whole against `source` and `collector_name`. */
  person?: string;
  /**
   * Several tags at once, all required (AND). Only the redesign preview's
   * portal sends it (repeated `keyword` params); the classic page uses the
   * single `keyword` facet and never sets this.
   */
  keywords?: string[];
};
export interface FacetRow {
  id: string;
  created_at: string;
  reviewed_at: string | null;
  category: ItemCategory | null;
  community: Community | null;
  keywords: string[];
  period: string | null;
  origin_place: string | null;
  language: string | null;
  item_fields: { field_key: string; value: string }[];
  item_files: { mime_type: string }[];
  item_families: { families: { id: string; name: string } | null }[];
  /** The name shown as the record's contributor. Free text, as typed at upload. */
  source?: string | null;
  collector_name?: string | null;
}
export interface FacetOption { value: string; label: string; count: number }
export type FacetOptions = Record<Facet, FacetOption[]>;

export function discreteField(key: string): boolean {
  const def = fieldDef(key);
  return Boolean(def && !def.column && (def.type === 'facet' || def.type === 'enum'));
}

export function fieldValue(key: string, value: string): string {
  return JSON.stringify([key, value]);
}

export function facetValues(row: FacetRow, facet: Facet): { value: string; label: string }[] {
  const values = (entries: (string | null)[]) => [...new Set(entries.filter((s): s is string => Boolean(s)))].map(value => ({ value, label: value }));
  switch (facet) {
    case 'keyword': return values(row.keywords);
    case 'family': return row.item_families.flatMap(({ families }) => families ? [{ value: families.id, label: families.name }] : []);
    case 'origin': return values([row.origin_place]);
    case 'kind': return values(row.item_files.map(file => {
      if (file.mime_type.startsWith('image/')) return 'photograph';
      if (file.mime_type.startsWith('audio/')) return 'audio';
      if (file.mime_type.startsWith('video/')) return 'video';
      return file.mime_type === 'application/pdf' || file.mime_type.startsWith('text/') ? 'document' : null;
    }));
    case 'field': return row.item_fields.filter(f => discreteField(f.field_key)).map(f => ({ value: fieldValue(f.field_key, f.value), label: f.value }));
    default: return values([row[facet]]);
  }
}

export function validDay(day: string | undefined): string | undefined {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day ? day : undefined;
}

/**
 * A name as it is compared: Unicode-normalised, spaces collapsed, case folded.
 * Whole-name equality, not a substring, because these are free text and
 * "Levi" must not also find "Levine".
 */
export function personKey(name: string | null | undefined): string {
  return (name ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase();
}

/** Whether a record names this person as its contributor or its collector. */
export function matchesPerson(row: Pick<FacetRow, 'source' | 'collector_name'>, person: string | undefined): boolean {
  const wanted = personKey(person);
  if (!wanted) return true;
  return personKey(row.source) === wanted || personKey(row.collector_name) === wanted;
}

/** The portal, filtered to everything published that names this person. */
export function personHref(name: string): string {
  return `/portal?${new URLSearchParams({ person: name.normalize('NFC').replace(/\s+/g, ' ').trim() })}`;
}

export function matchesFacets(row: FacetRow, filters: FacetFilters, except?: Facet): boolean {
  if (!FACETS.every(key => key === except || !filters[key] || facetValues(row, key).some(v => v.value === filters[key]))) return false;
  if (!matchesPerson(row, filters.person)) return false;
  if (filters.keywords?.length && !filters.keywords.every(term => row.keywords.includes(term))) return false;
  const from = validDay(filters.from);
  const to = validDay(filters.to);
  const day = row.reviewed_at?.slice(0, 10);
  return (!from || Boolean(day && day >= from)) && (!to || Boolean(day && day <= to));
}

/** Counts are distinct records, not occurrences or files. Each facet excludes itself. */
export function facetOptions(rows: FacetRow[], filters: FacetFilters = {}): FacetOptions {
  return Object.fromEntries(FACETS.map(key => {
    const counts = new Map<string, FacetOption>();
    for (const row of rows.filter(row => matchesFacets(row, filters, key))) {
      for (const entry of new Map(facetValues(row, key).map(v => [v.value, v])).values()) {
        const old = counts.get(entry.value);
        counts.set(entry.value, { ...entry, count: (old?.count ?? 0) + 1 });
      }
    }
    return [key, [...counts.values()].sort((a, b) => a.label.localeCompare(b.label))];
  })) as FacetOptions;
}

/** Characters people type as quotation marks, in English and Hebrew. */
const QUOTES = '"\u201C\u201D\u201E\u00AB\u00BB\u05F4';
const QUOTED_PHRASE = new RegExp(`(^|\\s)[${QUOTES}]([^${QUOTES}]+)[${QUOTES}](?=\\s|$)`, 'gu');
const EDGE_QUOTES = new RegExp(`^[${QUOTES}]+|[${QUOTES}]+$`, 'gu');

/**
 * The terms a portal search is made of. Every term must match (AND); each is
 * matched as a substring with `ilike`.
 *
 * Words in quotes are one term — `"Ezra synagogue"` finds that phrase, not
 * every record with both words. A quotation mark only counts at the edge of a
 * word: inside one it is part of the word, because Hebrew writes acronyms
 * with it (ד"ר, ביה"כ), and searching for those must keep working. A quote
 * left unclosed is dropped rather than searched for.
 */
export function searchWords(query: string): string[] {
  const text = query.normalize('NFC').toLowerCase();
  const terms: string[] = [];
  const rest = text.replace(QUOTED_PHRASE, (_whole, lead: string, phrase: string) => {
    const clean = phrase.replace(/\s+/gu, ' ').trim();
    if (clean) terms.push(clean);
    return lead + ' ';
  });
  for (const word of rest.split(/\s+/u)) {
    const clean = word.replace(EDGE_QUOTES, '');
    if (clean) terms.push(clean);
  }
  return [...new Set(terms)];
}

export function intersectIds(groups: string[][]): string[] {
  if (!groups.length) return [];
  const sets = groups.slice(1).map(group => new Set(group));
  return [...new Set(groups[0])].filter(id => sets.every(group => group.has(id)));
}

export function portalHref(key: string, value: string): string {
  return `/portal?${new URLSearchParams({ [key]: value })}`;
}

export function hasPortalFilters(filters: FacetFilters & { query?: string }): boolean {
  return Boolean(filters.query?.trim() || filters.person?.trim() || FACETS.some(key => filters[key]) || validDay(filters.from) || validDay(filters.to) || filters.keywords?.length);
}

export function pagination(total: number, requested: string | undefined, size = 48) {
  const input = Number(requested);
  const pages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(Number.isSafeInteger(input) && input > 0 ? input : 1, pages);
  return { page, pages, offset: (page - 1) * size };
}
