/**
 * My Personal Space (0052), filtering as pure functions so the page, its
 * tests and the next PR (a multi-select basket and sharing on top of the same
 * list) all agree on what "matches" means.
 */
import { myItemState, type MyItemState } from './my-items';

export type StatusFilter = 'all' | 'approved' | 'pending';

export interface MySpaceRow {
  id: string; title: string; status: string; keywords: string[]; contributor_keywords: string[];
  contributor_description: string | null; period: string | null; origin_place: string | null;
  /** Translations of the title, description, period, place and tags: matched too, in every language. */
  searchText?: string[];
}

/** Every tag a person sees on their own item: the catalogue's and their own suggestions. */
export function rowTags(row: Pick<MySpaceRow, 'keywords' | 'contributor_keywords'>): string[] {
  return [...new Set([...(row.keywords ?? []), ...(row.contributor_keywords ?? [])])];
}

export function filterMyItems<T extends MySpaceRow>(rows: T[], filter: { text: string; status: StatusFilter; tag: string }): T[] {
  const needle = filter.text.normalize('NFC').trim().toLocaleLowerCase();
  return rows.filter((row) => {
    const state: MyItemState = myItemState(row.status);
    if (filter.status !== 'all' && state !== filter.status) return false;
    if (filter.tag && !rowTags(row).includes(filter.tag)) return false;
    if (!needle) return true;
    return [row.title, row.contributor_description, row.period, row.origin_place, ...rowTags(row), ...(row.searchText ?? [])]
      .some((value) => value?.normalize('NFC').toLocaleLowerCase().includes(needle));
  });
}

export function myCounts(rows: Pick<MySpaceRow, 'status'>[]) {
  const states = rows.map((row) => myItemState(row.status));
  return { total: rows.length, approved: states.filter((s) => s === 'approved').length, pending: states.filter((s) => s === 'pending').length };
}
