import { renderToStaticMarkup } from 'react-dom/server';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessagesProvider } from '@/lib/i18n/provider';
import { en, format, type MessageKey } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import type { FacetOptions } from '@/lib/items/portal-facets';
import type { Item, ItemFile } from '@/lib/types';

/**
 * The admin-only redesign preview, PR 2 of 2: /portal as a faceted search.
 * Non-admins keep the classic page byte for byte; an administrator in the
 * preview gets the sidebar with counts, the search with tag suggestions,
 * removable filter pills, media-aware cards with tag chips, and a way home.
 */

const HE = { ...en, ...(he as Record<string, string>) } as Record<string, string>;
const m = vi.hoisted(() => ({
  profile: null as null | { id: string; role: string; email: string },
  cookie: undefined as string | undefined,
  pathname: '/portal',
  code: 'en',
  push: vi.fn(),
  items: [] as unknown[],
  total: 0,
  options: null as unknown,
  search: '',
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 'ijhc_ui_preview' && m.cookie !== undefined ? { name, value: m.cookie } : undefined), getAll: () => [] }),
  headers: async () => new Headers(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => m.pathname, useRouter: () => ({ refresh: vi.fn(), push: m.push, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(m.search), redirect: vi.fn(), notFound: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({ getCurrentProfile: async () => m.profile }));
vi.mock('@/lib/i18n', () => ({
  getMessages: async () => {
    const catalogue = m.code === 'he' ? HE : (en as Record<string, string>);
    return { t: (key: MessageKey, vars?: Record<string, string | number>) => format(catalogue[key] ?? en[key], vars), language: { code: m.code }, dir: m.code === 'he' ? 'rtl' : 'ltr', catalogue };
  },
}));
vi.mock('@/components/file-preview', () => ({ FilePreview: ({ file, alt }: { file: ItemFile | null; alt: string }) => <span data-file={file?.id ?? ''} data-alt={alt} /> }));
vi.mock('@/components/item-card', () => ({
  ItemCard: ({ item }: { item: { id: string; title: string } }) => <a href={`/portal/${item.id}`}>{item.title}</a>,
  ItemRow: ({ item }: { item: { id: string; title: string } }) => <a href={`/portal/${item.id}`}>{item.title}</a>,
}));
vi.mock('@/components/reveal', () => ({ Reveal: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/lib/translate/render', () => ({ presentMany: async (items: unknown[]) => ({ items }) }));
vi.mock('@/lib/items/queries', () => ({
  countPublishedItems: async () => m.total,
  listPublishedItems: async () => m.items,
  getPortalFacetOptions: async () => m.options,
  listItemsByContributor: async () => [],
  getKeywordLabels: async () => (m.code === 'he' ? { Wedding: 'חתונה' } : {}),
}));

const { default: PortalPage } = await import('@/app/portal/page');
const { RedesignPortal } = await import('@/components/redesign/portal/redesign-portal');
const model = await import('@/components/redesign/portal/portal-model');
const { matchesFacets, hasPortalFilters } = await import('@/lib/items/portal-facets');
const { PrimaryNav } = await import('@/components/site-nav');
const { RedesignProvider } = await import('@/components/redesign/redesign-context');
const { HeroImage } = await import('@/components/redesign/hero-image');
const { waveBars } = await import('@/components/redesign/portal/result-media');

const t = (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars);
const ADMIN = { id: 'a', role: 'admin', email: 'a@example.org' };
const EXPERT = { id: 'v', role: 'volunteer', email: 'v@example.org' };
const PENDING = { id: 'p', role: 'pending', email: 'p@example.org' };

const file = (id: string, mime: string, preview: string | null = null) => ({ id, mime_type: mime, preview_path: preview } as unknown as ItemFile);
const record = (id: string, over: Partial<Item>, f: ItemFile | null) =>
  ({ id, title: `Record ${id}`, category: 'documents', period: null, origin_place: null, keywords: [], ...over, file: f } as unknown as Item & { file: ItemFile | null });

const empty = (): FacetOptions => ({ community: [], category: [], keyword: [], family: [], period: [], origin: [], kind: [], language: [], field: [] });
function options(): FacetOptions {
  return {
    ...empty(),
    category: [{ value: 'documents', label: 'documents', count: 5 }, { value: 'material_culture', label: 'material_culture', count: 2 }],
    kind: [{ value: 'audio', label: 'audio', count: 1 }, { value: 'photograph', label: 'photograph', count: 4 }],
    period: [{ value: '1950s', label: '1950s', count: 3 }],
    keyword: [{ value: 'Synagogue', label: 'Synagogue', count: 2 }, { value: 'Wedding', label: 'Wedding', count: 4 }, { value: 'Sybil', label: 'Sybil', count: 1 }],
    community: [{ value: 'cochin', label: 'cochin', count: 6 }],
  };
}
const RECORDS = () => [
  record('p1', { keywords: ['Wedding', 'Synagogue', 'Bombay', 'Family'], period: '1950s', origin_place: 'Bombay' }, file('fp', 'image/jpeg')),
  record('d1', { category: 'documents' }, file('fd', 'application/pdf')),
  record('d2', {}, file('fd2', 'application/pdf', 'page.jpg')),
  record('a1', { category: 'oral_histories' }, file('fa', 'audio/mpeg')),
  record('v1', {}, file('fv', 'video/mp4')),
];

beforeEach(() => {
  m.profile = null; m.cookie = undefined; m.pathname = '/portal'; m.code = 'en'; m.push.mockReset(); m.search = '';
  m.items = RECORDS(); m.total = 5; m.options = options();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const page = (params: Record<string, string | string[]> = {}) => PortalPage({ searchParams: Promise.resolve(params) });
async function renderRedesign(params: Record<string, string | string[]> = {}, catalogue: Record<string, string> = en) {
  m.profile = ADMIN;
  m.cookie = 'redesign';
  const out = await page(params);
  expect(out.type).toBe(RedesignPortal);
  return render(<MessagesProvider catalogue={catalogue}>{await RedesignPortal({ params })}</MessagesProvider>);
}

describe('who gets which /portal', () => {
  it('signed-out visitors, pending accounts and content experts get the classic page byte for byte, cookie or not', async () => {
    const markup = async () => renderToStaticMarkup(<MessagesProvider catalogue={en}>{await page({ q: 'wedding' })}</MessagesProvider>);
    const baseline = await markup();
    for (const who of [null, PENDING, EXPERT]) {
      m.profile = who;
      m.cookie = 'redesign';
      expect(await markup()).toBe(baseline);
    }
    // An administrator who has not asked for the preview gets it too.
    m.profile = ADMIN;
    m.cookie = 'classic';
    expect(await markup()).toBe(baseline);
    expect(baseline).not.toContain(t('rd.portal.backHome'));
  });
});

describe('the redesigned /portal', () => {
  it('a way home, one h1, a named sidebar and results, and facet counts from the server', async () => {
    await renderRedesign();
    const back = screen.getByRole('link', { name: t('rd.portal.backHome') });
    expect(back).toHaveAttribute('href', '/');
    expect(back).toHaveClass('min-h-11');
    expect(back.querySelector('svg')!.getAttribute('class')).toContain('rtl:rotate-180');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 2, name: t('rd.portal.filters') })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: t('rd.portal.results') })).toBeInTheDocument();

    const sidebar = screen.getByRole('complementary', { name: t('rd.portal.filters') });
    const sections = within(sidebar).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(sections).toEqual([t('filters.category'), t('filters.kind'), t('filters.period'), t('rd.portal.tags'), t('filters.community')]);
    const category = within(sidebar).getByRole('link', { name: `${t('category.documents')} (5)` });
    expect(category).toHaveAttribute('href', '/portal?category=documents');
    // Media types in the fixed order, labelled in words.
    expect(within(sidebar).getByRole('link', { name: `${t('rd.media.photo')} (4)` })).toHaveAttribute('href', '/portal?kind=photograph');
    expect(within(sidebar).getByRole('link', { name: '1950s (3)' })).toHaveAttribute('href', '/portal?period=1950s');
    // Tags: most-used first.
    const tagSection = within(sidebar).getByRole('button', { name: t('rd.portal.tags') }).closest('div')!;
    expect(within(tagSection).getAllByRole('link').map((a) => a.textContent)).toEqual(['Wedding (4)', 'Synagogue (2)', 'Sybil (1)']);
    expect(screen.getByRole('status')).toHaveTextContent(t('rd.portal.showing', { first: 1, last: 5, total: 5 }));
    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');
    // No filter, no pills and no "Clear all".
    expect(screen.queryByRole('link', { name: t('rd.portal.clearAll') })).toBeNull();
  });

  it('a facet section folds and unfolds by its button', async () => {
    await renderRedesign();
    const toggle = screen.getByRole('button', { name: t('filters.period') });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)).not.toBeVisible();
  });

  it('active filters: saffron pills that each remove one filter, selected facets, and Clear all', async () => {
    const params = { q: 'wedding', category: 'documents', kind: 'audio', period: '1950s', keyword: ['Synagogue', 'Wedding'] };
    await renderRedesign(params);
    // The pills (the sidebar's selected options remove the same filters, under the same names).
    const pills = screen.getByRole('region', { name: t('rd.portal.results') });
    const remove = (name: string) => within(pills).getByRole('link', { name: t('rd.portal.removeFilter', { name }) });
    const searchPill = remove(`${t('rd.portal.pillSearch')}: wedding`);
    expect(searchPill).toHaveAttribute('href', '/portal?category=documents&kind=audio&period=1950s&keyword=Synagogue&keyword=Wedding');
    expect(searchPill.parentElement).toHaveClass('bg-[var(--rd-saffron)]', 'text-white', 'rd-on-saffron');
    expect(remove(`${t('filters.category')}: ${t('category.documents')}`)).toHaveAttribute('href', '/portal?q=wedding&kind=audio&period=1950s&keyword=Synagogue&keyword=Wedding');
    expect(remove(`${t('filters.kind')}: ${t('rd.media.audio')}`)).toHaveAttribute('href', '/portal?q=wedding&category=documents&period=1950s&keyword=Synagogue&keyword=Wedding');
    expect(remove(`${t('rd.portal.pillTag')}: Synagogue`)).toHaveAttribute('href', '/portal?q=wedding&category=documents&kind=audio&period=1950s&keyword=Wedding');
    // The selected option in the sidebar says it removes.
    const sidebar = screen.getByRole('complementary');
    expect(within(sidebar).getByRole('link', { name: t('rd.portal.removeFilter', { name: `${t('filters.category')}: ${t('category.documents')}` }) }))
      .toHaveAttribute('href', '/portal?q=wedding&kind=audio&period=1950s&keyword=Synagogue&keyword=Wedding');
    // Clear all, beside the pills and at the foot of the sidebar.
    const clears = screen.getAllByRole('link', { name: t('rd.portal.clearAll') });
    expect(clears).toHaveLength(2);
    for (const link of clears) expect(link).toHaveAttribute('href', '/portal');
    // The mobile toggle counts them.
    expect(screen.getByRole('button', { name: t('rd.portal.filterToggle', { count: 6 }) })).toBeInTheDocument();
  });

  it('cards: a different frame for photo, document, audio and video, metadata below, and tag chips that toggle', async () => {
    await renderRedesign({ keyword: 'Wedding' });
    const results = screen.getByRole('region', { name: t('rd.portal.results') });
    const cards = within(results).getAllByRole('article');
    expect(cards).toHaveLength(5);
    const media = cards.map((c) => c.querySelector('[data-media]')!.getAttribute('data-media'));
    expect(media).toEqual(['photo', 'document', 'document', 'audio', 'video']);
    // A document with a rendered page shows it; one without gets the parchment page.
    expect(cards[2].querySelector('img')!.getAttribute('alt')).toBe('Record d2');
    expect(cards[1].querySelector('img')).toBeNull();
    // The audio frame is a waveform with a play mark, not a grey box.
    expect(cards[3].querySelector('svg rect')).not.toBeNull();

    const first = within(cards[0]);
    expect(first.getByRole('heading', { level: 3 })).toHaveTextContent('Record p1');
    expect(first.getByRole('link', { name: 'Record p1' })).toHaveAttribute('href', '/portal/p1');
    expect(cards[0]).toHaveTextContent('1950s · Bombay');
    expect(first.getByText(t('category.documents'))).toHaveClass('bg-[var(--rd-indigo)]', 'text-white');
    expect(first.getByText(t('rd.media.photo'))).toBeInTheDocument();
    // Three tags at most; the active one removes itself, the others add.
    expect(first.getByRole('link', { name: t('rd.portal.removeTagFilter', { tag: 'Wedding' }) })).toHaveAttribute('href', '/portal');
    expect(first.getByRole('link', { name: t('rd.portal.addTag', { tag: 'Synagogue' }) })).toHaveAttribute('href', '/portal?keyword=Wedding&keyword=Synagogue');
    expect(first.getByText(t('rd.portal.moreTags', { count: 1 }))).toBeInTheDocument();
    expect(first.queryByRole('link', { name: t('rd.portal.addTag', { tag: 'Family' }) })).toBeNull();
  });

  it('tag suggestions: ↓ and Enter add the tag and keep the search text; Escape closes; Enter alone searches', async () => {
    await renderRedesign({ q: 'wedding', keyword: 'Wedding' });
    const box = screen.getByRole('combobox', { name: t('rd.portal.searchLabel') });
    expect(box).toHaveValue('wedding');
    expect(box).toHaveAccessibleDescription(t('rd.portal.searchHint'));
    fireEvent.change(box, { target: { value: 'sy' } });
    const list = screen.getByRole('listbox', { name: t('rd.portal.suggestions') });
    // Already-chosen tags are not offered again.
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual([`Synagogue${t('rd.portal.tagCount', { count: 2 })}`, `Sybil${t('rd.portal.tagCount', { count: 1 })}`]);
    expect(box).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    const option = within(list).getAllByRole('option')[0];
    expect(option).toHaveAttribute('aria-selected', 'true');
    expect(box).toHaveAttribute('aria-activedescendant', option.id);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(m.push).toHaveBeenCalledWith('/portal?q=wedding&keyword=Wedding&keyword=Synagogue');

    fireEvent.change(box, { target: { value: 'syb' } });
    expect(screen.getByRole('listbox')).toBeVisible();
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(box).toHaveAttribute('aria-expanded', 'false');
    m.push.mockReset();
    fireEvent.change(box, { target: { value: 'ketubah' } });
    fireEvent.submit(box.closest('form')!);
    expect(m.push).toHaveBeenCalledWith('/portal?q=ketubah&keyword=Wedding');
  });

  it('without JavaScript the search is a GET form that keeps the other filters', async () => {
    await renderRedesign({ q: 'x', category: 'documents', keyword: ['A', 'B'], page: '3' });
    const form = screen.getByRole('search', { name: t('rd.portal.searchLabel') });
    expect(form).toHaveAttribute('action', '/portal');
    const hidden = [...form.querySelectorAll('input[type="hidden"]')].map((i) => `${i.getAttribute('name')}=${i.getAttribute('value')}`);
    expect(hidden).toEqual(['category=documents', 'keyword=A', 'keyword=B']);
  });

  it('no results: a clear message and one click to clear the filters', async () => {
    m.items = []; m.total = 0;
    await renderRedesign({ category: 'oral_histories' });
    expect(screen.getByRole('status')).toHaveTextContent(t('rd.portal.none'));
    const clear = screen.getByRole('link', { name: t('rd.portal.clearFilters') });
    expect(clear).toHaveAttribute('href', '/portal');
    expect(clear).toHaveClass('rd-cta', 'min-h-11');
  });

  it('pagination keeps the filters', async () => {
    m.total = 120;
    await renderRedesign({ category: 'documents', page: '2' });
    const nav = screen.getByRole('navigation', { name: t('filters.page', { page: 2, pages: 3 }) });
    expect(within(nav).getByRole('link', { name: t('filters.previous') })).toHaveAttribute('href', '/portal?category=documents&page=1');
    expect(within(nav).getByRole('link', { name: t('filters.next') })).toHaveAttribute('href', '/portal?category=documents&page=3');
  });

  it('the filters fold behind a toggle on narrow screens; Escape closes it and returns focus', async () => {
    await renderRedesign({ category: 'documents' });
    const toggle = screen.getByRole('button', { name: t('rd.portal.filterToggle', { count: 1 }) });
    const panel = document.getElementById(toggle.getAttribute('aria-controls')!)!;
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(panel).toHaveClass('hidden', 'lg:block');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(panel).toHaveClass('block');
    fireEvent.keyDown(within(panel).getAllByRole('link')[0], { key: 'Escape' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveFocus();
  });

  it('links from the redesigned home page land with matching pills', async () => {
    await renderRedesign({ q: 'ketubah' });
    expect(within(screen.getByRole('region', { name: t('rd.portal.results') })).getByRole('link', { name: t('rd.portal.removeFilter', { name: `${t('rd.portal.pillSearch')}: ketubah` }) })).toBeInTheDocument();
    cleanup();
    await renderRedesign({ category: 'material_culture' });
    expect(within(screen.getByRole('region', { name: t('rd.portal.results') })).getByRole('link', { name: t('rd.portal.removeFilter', { name: `${t('filters.category')}: ${t('category.material_culture')}` }) })).toBeInTheDocument();
  });

  it('reads in Hebrew: the way home, the sidebar, the pills and the translated tag', async () => {
    m.code = 'he';
    await renderRedesign({ keyword: 'Wedding' }, HE);
    expect(screen.getByRole('link', { name: 'חזרה לדף הבית' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'סינון התוצאות' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: HE['rd.portal.removeFilter'].replace('{name}', `${HE['rd.portal.pillTag']}: חתונה`) })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'נקה הכל' }).length).toBeGreaterThan(0);
  });
});

describe('the header in the redesign', () => {
  it('adds an explicit Home link (current on /) only inside the redesign', () => {
    m.pathname = '/';
    render(<MessagesProvider catalogue={en}><RedesignProvider value><PrimaryNav layout="bar" /></RedesignProvider></MessagesProvider>);
    const home = screen.getByRole('link', { name: t('rd.nav.home') });
    expect(home).toHaveAttribute('href', '/');
    expect(home).toHaveAttribute('aria-current', 'page');
    // The archive link is not lit on the home page.
    expect(screen.getByRole('link', { name: t('nav.portal') })).not.toHaveAttribute('aria-current');
    cleanup();
    m.pathname = '/portal';
    render(<MessagesProvider catalogue={en}><RedesignProvider value><PrimaryNav layout="bar" /></RedesignProvider></MessagesProvider>);
    expect(screen.getByRole('link', { name: t('rd.nav.home') })).not.toHaveAttribute('aria-current');
    cleanup();
    render(<MessagesProvider catalogue={en}><PrimaryNav layout="bar" /></MessagesProvider>);
    expect(screen.queryByRole('link', { name: t('rd.nav.home') })).toBeNull();
  });
});

describe('the hero photograph', () => {
  it('asked for first, decorative, invisible until loaded, and gone (gradient only) when the file is missing', () => {
    const { container } = render(<HeroImage />);
    const img = container.querySelector('img')!;
    expect(img).toHaveAttribute('src', '/images/hero-synagogue.jpg');
    expect(img).toHaveAttribute('alt', '');
    expect(img).toHaveAttribute('fetchpriority', 'high');
    expect(img).toHaveAttribute('loading', 'eager');
    expect(img).toHaveClass('absolute', 'inset-0', 'object-cover', 'opacity-0');
    act(() => { fireEvent.load(img); });
    expect(img).toHaveClass('opacity-100');
    cleanup();
    const again = render(<HeroImage />);
    act(() => { fireEvent.error(again.container.querySelector('img')!); });
    expect(again.container.querySelector('img')).toBeNull();
  });
});

describe('the URL model', () => {
  it('parses the classic names, keeps several tags, drops unknown values', () => {
    const parsed = model.parsePortal({ q: ' wedding ', category: 'nope', kind: 'hologram', keyword: ['A', 'A', ' B ', ''], period: '1950s' });
    expect(parsed.query).toBe('wedding');
    expect(parsed.category).toBeUndefined();
    expect(parsed.filters.kind).toBeUndefined();
    expect(parsed.keywords).toEqual(['A', 'B']);
    expect(parsed.filters).toMatchObject({ query: 'wedding', period: '1950s', keywords: ['A', 'B'] });
    expect(model.parsePortal({ keyword: Array.from({ length: 20 }, (_, i) => `k${i}`) }).keywords).toHaveLength(model.MAX_KEYWORDS);
  });
  it('every change goes back to page 1; a selected option removes itself', () => {
    expect(model.hrefWith({ q: 'x', page: '4' }, { category: 'documents' })).toBe('/portal?q=x&category=documents');
    expect(model.toggleHref({ category: 'documents' }, 'category', 'documents')).toBe('/portal');
    expect(model.toggleKeywordHref({ keyword: 'A', page: '2' }, 'B')).toBe('/portal?keyword=A&keyword=B');
    expect(model.pageHref({ keyword: ['A', 'B'] }, 2)).toBe('/portal?keyword=A&keyword=B&page=2');
  });
  it('several tags are all required, in the shared matcher; the classic single tag is unchanged', () => {
    const row = { id: '1', created_at: '', reviewed_at: null, category: null, community: null, keywords: ['A', 'B'], period: null, origin_place: null, language: null, item_fields: [], item_files: [], item_families: [] };
    expect(matchesFacets(row, { keywords: ['A', 'B'] })).toBe(true);
    expect(matchesFacets(row, { keywords: ['A', 'C'] })).toBe(false);
    expect(matchesFacets(row, { keyword: 'B' })).toBe(true);
    expect(hasPortalFilters({ keywords: ['A'] })).toBe(true);
    expect(hasPortalFilters({ keywords: [] })).toBe(false);
  });
  it('the waveform is stable for a record and varies between records', () => {
    expect(waveBars('a1')).toEqual(waveBars('a1'));
    expect(waveBars('a1')).not.toEqual(waveBars('b2'));
    expect(waveBars('x').every((h) => h >= 18 && h < 82)).toBe(true);
  });
});
