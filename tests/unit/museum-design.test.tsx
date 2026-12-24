import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessagesProvider } from '@/lib/i18n/provider';
import { en, format, type MessageKey } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import type { Item, ItemFile } from '@/lib/types';

/**
 * The museum design for everyone (PR #33): the frame and footers by route,
 * the home page, the palette's contrast, the upload names, and that nothing
 * of the old administrators' preview is left.
 */

const HE = { ...en, ...(he as Record<string, string>) } as Record<string, string>;
const m = vi.hoisted(() => ({
  recentLimit: 0,
  profile: null as null | { id: string; role: string; email: string },
  cookie: undefined as string | undefined,
  pathname: '/',
  code: 'en',
  refresh: vi.fn(),
  showcase: [] as unknown[],
  recent: [] as unknown[],
}));

vi.mock('next/font/google', () => {
  const font = () => ({ variable: 'font', className: 'font' });
  return { Assistant: font, Heebo: font, IBM_Plex_Mono: font, Inter: font, Noto_Naskh_Arabic: font, Noto_Sans_Devanagari: font, Noto_Sans_Malayalam: font, Rubik: font };
});
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 'ijhc_ui_preview' && m.cookie !== undefined ? { name, value: m.cookie } : undefined), getAll: () => [] }),
  headers: async () => new Headers(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => m.pathname, useRouter: () => ({ refresh: m.refresh, push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(), redirect: vi.fn(), notFound: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({ getCurrentProfile: async () => m.profile }));
vi.mock('@/lib/i18n', () => ({
  getMessages: async () => {
    const catalogue = m.code === 'he' ? HE : (en as Record<string, string>);
    return { t: (key: MessageKey, vars?: Record<string, string | number>) => format(catalogue[key] ?? en[key], vars), language: { code: m.code }, dir: m.code === 'he' ? 'rtl' : 'ltr', catalogue };
  },
}));
vi.mock('@/components/masthead', () => ({ Masthead: () => <header><nav aria-label="Main">menu</nav></header> }));
vi.mock('@/components/stats', () => ({ Stats: () => null }));
vi.mock('@/components/problem-listener', () => ({ ProblemListener: () => null }));
vi.mock('@/lib/experiment-server', () => ({ currentBucket: async () => null }));
vi.mock('@/components/file-preview', () => ({ FilePreview: ({ file, alt }: { file: ItemFile | null; alt: string }) => <span data-file={file?.id ?? ''} data-alt={alt} /> }));
vi.mock('@/lib/translate/render', () => ({ presentMany: async (items: unknown[]) => ({ items }) }));
vi.mock('@/lib/items/queries', () => ({
  listPublishedItems: async () => [], getCommunityCounts: async () => null, countPublishedItems: async () => 0,
  listRecentlyPublished: async (limit: number) => { m.recentLimit = limit; return m.recent; }, listCategoryShowcase: async () => m.showcase,
}));

const { isMuseumRoute } = await import('@/components/redesign/routes');
const { ArchiveNav } = await import('@/components/site-nav');
const { default: RootLayout } = await import('@/app/layout');
const { default: Home } = await import('@/app/page');
const { RedesignHome } = await import('@/components/redesign/redesign-home');
const { CategorySlider } = await import('@/components/redesign/category-slider');
const { featuredCategories, mediaKind, pickCover } = await import('@/components/redesign/home-model');

const t = (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars);
const ADMIN = { id: 'a', role: 'admin', email: 'a@example.org' };
const EXPERT = { id: 'v', role: 'volunteer', email: 'v@example.org' };
const PENDING = { id: 'p', role: 'pending', email: 'p@example.org' };

const file = (id: string, mime: string, preview: string | null = null) => ({ id, mime_type: mime, preview_path: preview } as unknown as ItemFile);
const item = (id: string, over: Partial<Item> = {}, f: ItemFile | null = file(`f-${id}`, 'image/jpeg')) =>
  ({ id, title: `Record ${id}`, category: 'documents', period: null, ...over, file: f } as unknown as Item & { file: ItemFile | null });

beforeEach(() => {
  m.profile = null; m.cookie = undefined; m.pathname = '/'; m.code = 'en'; m.refresh.mockReset();
  m.showcase = []; m.recent = [];
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('the frame, for every visitor', () => {
  const page = async () => new DOMParser().parseFromString(renderToStaticMarkup(await RootLayout({ children: <h1>Page</h1> })), 'text/html');

  it('the public pages are museum pages; the work areas and the rest keep the working look', () => {
    for (const path of ['/', '/portal', '/portal/123e4567-e89b-12d3-a456-426614174000']) expect(isMuseumRoute(path)).toBe(true);
    for (const path of ['/review', '/review/upload-status', '/archive-upload', '/archive-upload/workbench/x', '/manage/accounts', '/upload', '/login', '/portalx', null]) expect(isMuseumRoute(path)).toBe(false);
  });

  it.each(['/', '/portal', '/portal/abc'])('on %s every visitor gets the museum frame and the indigo footer, whatever their role or cookie', async (pathname) => {
    m.pathname = pathname;
    let baseline: string | null = null;
    for (const who of [null, PENDING, EXPERT, ADMIN]) {
      m.profile = who;
      for (const cookie of [undefined, 'classic', 'redesign']) {
        m.cookie = cookie;
        const doc = await page();
        expect(doc.querySelector('[data-ui-theme="redesign"]')).not.toBeNull();
        const footer = doc.querySelector('footer')!;
        expect(footer.className).toContain('bg-[var(--rd-indigo)]');
        expect([...footer.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/portal', '/upload', '/guides', '/handling', '/privacy', '/terms', '/accessibility']);
        expect(doc.querySelectorAll('main#main-content')).toHaveLength(1);
        expect(doc.querySelectorAll('footer')).toHaveLength(1);
        // Nobody gets a design switch any more.
        expect(doc.body.textContent).not.toMatch(/Try new design|Back to classic design/);
        // The page is the same for everyone.
        const html = doc.documentElement.outerHTML;
        baseline ??= html;
        expect(html).toBe(baseline);
      }
    }
  });

  it('the work areas keep the working footer inside the same frame', async () => {
    m.profile = EXPERT;
    m.pathname = '/review';
    const doc = await page();
    expect(doc.querySelector('[data-ui-theme]')).toBeNull();
    expect(doc.querySelector('footer')!.className).not.toContain('rd-indigo');
    expect(doc.querySelector('footer a[href="/accessibility"]')).not.toBeNull();
  });

  it('no trace of the old preview: no route, no cookie, no switch strings', () => {
    expect(fs.existsSync(path.join(process.cwd(), 'src/app/api/ui-preview'))).toBe(false);
    expect(fs.existsSync(path.join(process.cwd(), 'src/lib/ui-preview.ts'))).toBe(false);
    const sources = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true })
      .flatMap((d) => (d.isDirectory() ? sources(path.join(dir, d.name)) : /\.(ts|tsx)$/.test(d.name) ? [path.join(dir, d.name)] : []));
    const offenders = sources(path.join(process.cwd(), 'src')).filter((f) => /ijhc_ui_preview|resolveUiPreview|PreviewBar/.test(fs.readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
    expect(Object.keys(en).filter((k) => k.startsWith('preview.'))).toEqual([]);
  });
});

describe('the upload names', () => {
  it('Quick Upload / העלאה מקוצרת and Collection Upload / העלאת אוסף, in the archive menu, in both languages', () => {
    m.pathname = '/review';
    const profile = { ...EXPERT, full_name: 'V', created_at: '' } as never;
    render(<MessagesProvider catalogue={en}><ArchiveNav profile={profile} queueCount={0} layout="bar" /></MessagesProvider>);
    expect(screen.getByRole('link', { name: 'Quick Upload' })).toHaveAttribute('href', '/review/bulk-upload');
    expect(screen.getByRole('link', { name: 'Collection Upload' })).toHaveAttribute('href', '/archive-upload');
    cleanup();
    render(<MessagesProvider catalogue={HE}><ArchiveNav profile={profile} queueCount={0} layout="bar" /></MessagesProvider>);
    expect(screen.getByRole('link', { name: 'העלאה מקוצרת' })).toHaveAttribute('href', '/review/bulk-upload');
    expect(screen.getByRole('link', { name: 'העלאת אוסף' })).toHaveAttribute('href', '/archive-upload');
  });

  it('no visible English or Hebrew string still uses the old names', () => {
    const he = HE as Record<string, string>;
    const oldEnglish = /archive[- ]uploads?\b|bulk[- ]upload|uploaded in bulk/i;
    const oldHebrew = /העלא\S* ה?ארכיון|העלאה לארכיון|מרוכזת|בלוק/;
    expect(Object.entries(en).filter(([, v]) => oldEnglish.test(v)).map(([k]) => k)).toEqual([]);
    expect(Object.entries(he).filter(([k]) => k in en).filter(([, v]) => oldHebrew.test(v)).map(([k]) => k)).toEqual([]);
    expect([en['nav.bulkUpload'], en['bulk.title'], he['nav.bulkUpload'], he['bulk.title']]).toEqual(['Quick Upload', 'Quick Upload', 'העלאה מקוצרת', 'העלאה מקוצרת']);
    expect([en['nav.archiveUpload'], en['archive.title'], he['nav.archiveUpload'], he['archive.title']]).toEqual(['Collection Upload', 'Collection Upload', 'העלאת אוסף', 'העלאת אוסף']);
  });
});

describe('the home page', () => {
  const showcase = () => [
    { category: 'material_culture', count: 2, items: [item('m1', { category: 'material_culture' }, file('fa', 'application/pdf')), item('m2', { category: 'material_culture' })] },
    { category: 'documents', count: 7, items: [item('d1')] },
    { category: 'oral_histories', count: 0, items: [] },
    { category: 'archive_recording', count: 1, items: [item('r1', { category: 'archive_recording' }, file('fv', 'video/mp4'))] },
  ];
  async function renderHome(catalogue: Record<string, string> = en) {
    expect((await Home()).type).toBe(RedesignHome);
    return render(<MessagesProvider catalogue={catalogue}>{await RedesignHome()}</MessagesProvider>);
  }

  it('every visitor gets the museum home page', async () => {
    for (const who of [null, PENDING, EXPERT, ADMIN]) {
      m.profile = who;
      m.cookie = 'classic';
      expect((await Home()).type).toBe(RedesignHome);
    }
  });

  it('the hero, the categories, the newest records and three featured cards', async () => {
    m.showcase = showcase();
    m.recent = [item('n1', { period: '1950s' }), item('n2', { category: 'oral_histories' }, file('fa2', 'audio/mpeg'))];
    await renderHome();

    // One h1, in the hero; an h2 per section; no skipped levels.
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: t('rd.hero.title') })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([t('rd.categories.heading'), t('rd.recent.heading'), t('rd.featured.heading')]);

    // The hero search is a plain GET to the archive's own search.
    const search = screen.getByRole('search', { name: t('rd.hero.searchLabel') });
    expect(search).toHaveAttribute('action', '/portal');
    expect(search).toHaveAttribute('method', 'get');
    const box = within(search).getByRole('searchbox', { name: t('rd.hero.searchLabel') });
    expect(box).toHaveAttribute('name', 'q');
    expect(within(search).getByRole('button', { name: t('rd.hero.searchButton') })).toHaveClass('rd-cta', 'min-h-11');

    // Every fixed category, in order, linking to its filter; a picture where one exists.
    const slider = screen.getByRole('region', { name: t('rd.categories.heading') });
    const cards = within(slider).getAllByRole('link');
    expect(cards.map((a) => a.getAttribute('href'))).toEqual(['material_culture', 'documents', 'oral_histories', 'archive_recording'].map((c) => `/portal?category=${c}`));
    expect(cards[0]).toHaveTextContent(t('category.material_culture'));
    expect(cards[0]).toHaveTextContent(t('rd.categories.count', { count: 2 }));
    expect(cards[3]).toHaveTextContent(t('rd.categories.one'));
    // The PDF is skipped for the image; a video without a poster gets the placeholder.
    expect(cards[0].querySelector('[data-file]')!.getAttribute('data-file')).toBe('f-m2');
    expect(cards[3].querySelector('[data-file]')).toBeNull();
    for (const name of [t('rd.categories.previous'), t('rd.categories.next')]) {
      expect(within(slider).getByRole('button', { name })).toHaveClass('h-11', 'w-11');
    }

    // Newest records: title, kind, category and dating below the picture.
    const recent = screen.getByRole('region', { name: t('rd.recent.heading') });
    const records = within(recent).getAllByRole('listitem');
    expect(records).toHaveLength(2);
    expect(within(records[0]).getByRole('link')).toHaveAttribute('href', '/portal/n1');
    expect(records[0]).toHaveTextContent(t('rd.media.photo'));
    expect(records[0]).toHaveTextContent(`${t('category.documents')} · 1950s`);
    expect(records[1]).toHaveTextContent(t('rd.media.audio'));
    expect(records[0].querySelector('[data-alt]')!.getAttribute('data-alt')).toBe('Record n1');

    // Three featured: the best-populated categories, each with a saffron call to action.
    const featured = screen.getByRole('region', { name: t('rd.featured.heading') });
    const titles = within(featured).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(titles).toEqual([t('category.documents'), t('category.material_culture'), t('category.archive_recording')]);
    const ctas = within(featured).getAllByRole('link');
    expect(ctas.map((a) => a.getAttribute('href'))).toEqual(['/portal?category=documents', '/portal?category=material_culture', '/portal?category=archive_recording']);
    expect(ctas[0]).toHaveAccessibleName(t('rd.featured.cta', { category: t('category.documents') }));
    expect(ctas[0]).toHaveClass('rd-cta', 'min-h-11');
  });

  it('tighter spacing (24.12.2026): the measured classes at each boundary', async () => {
    m.showcase = showcase();
    m.recent = [item('n1')];
    const { container } = await renderHome();
    const section = (name: string) => container.querySelector(`[data-home-section="${name}"]`) as HTMLElement;
    const classes = (el: Element) => el.className.split(/\s+/);
    // Hero → categories: mt-16 (64px) → mt-5 (20px), under a third.
    expect(classes(section('categories'))).toContain('mt-5');
    expect(classes(section('categories'))).not.toContain('mt-16');
    // Heading → cards: mb-2 + rule mb-6 + the arrow row → mb-1 + rule mb-3, arrows gone from above.
    expect(classes(section('categories').firstElementChild!)).toContain('mb-1');
    expect(classes(section('categories').querySelector('span.h-px')!)).toContain('mb-3');
    // Categories → recently added: mt-14 (56px) → mt-9 (36px), about two thirds.
    expect(classes(section('recent'))).toEqual(expect.arrayContaining(['mt-9', 'pt-3.5', 'pb-6']));
    expect(classes(section('recent'))).not.toContain('py-14');
    // Recently added → featured: pb-14 + mt-16 (120px) → pb-6 + mt-5 (44px), about a third.
    expect(classes(section('featured'))).toContain('mt-5');
  });

  it('proportions (24.12.2026): a shorter hero, smaller category gates and compact featured cards', async () => {
    m.showcase = showcase();
    m.recent = [item('n1')];
    const { container } = await renderHome();
    const has = (el: Element | null, ...names: string[]) => expect(el!.className.split(/\s+/)).toEqual(expect.arrayContaining(names));
    const lacks = (el: Element | null, ...names: string[]) => names.forEach((n) => expect(el!.className.split(/\s+/)).not.toContain(n));
    // Hero: py-20/sm:py-28 → py-10/sm:py-14; headline text-4xl/sm:text-6xl → text-3xl/sm:text-5xl; still one h1.
    const panel = container.querySelector('[data-hero-panel]');
    has(panel, 'py-10', 'sm:py-14'); lacks(panel, 'py-20', 'sm:py-28');
    const h1 = container.querySelector('h1');
    has(h1, 'text-3xl', 'sm:text-5xl'); lacks(h1, 'text-4xl', 'sm:text-6xl');
    expect(container.querySelectorAll('h1')).toHaveLength(1);
    // Category gates: w-60/sm:w-64 → w-36/sm:w-44, gap-5 → gap-3, label text-xl → text-base.
    const gate = container.querySelector('[data-category-gate]');
    has(gate, 'w-36', 'sm:w-44'); lacks(gate, 'w-60', 'sm:w-64');
    has(container.querySelector('[data-category-row]'), 'gap-3');
    has(gate!.querySelector('a span.text-white'), 'text-base', 'break-words');
    // Featured: p-5/rounded-3xl → p-3.5/rounded-2xl, 4:3 → 16:9, title text-2xl → text-lg; CTA keeps 44px.
    const featured = container.querySelector('[data-featured-card]');
    has(featured, 'p-3.5', 'rounded-2xl', 'min-w-0'); lacks(featured, 'p-5', 'rounded-3xl');
    has(featured!.firstElementChild, 'aspect-[16/9]');
    has(featured!.querySelector('h3'), 'text-lg', 'break-words');
    has(featured!.querySelector('a'), 'min-h-11', 'rd-cta');
    has(container.querySelector('[data-featured-grid]'), 'gap-4', 'sm:grid-cols-2', 'lg:grid-cols-3');
    // No banned focus suppression anywhere on the page.
    expect(container.innerHTML).not.toMatch(/outline-none/);
  });

  it('recently added: asks for six, shows them in one compact row of six on wide screens', async () => {
    m.showcase = showcase();
    m.recent = Array.from({ length: 6 }, (_, i) => item(`n${i}`, { title: `A rather long record title number ${i} that needs clamping` }));
    const { container } = await renderHome();
    expect(m.recentLimit).toBe(6);
    const grid = container.querySelector('[data-recent-grid]')!;
    expect(classes(grid)).toEqual(expect.arrayContaining(['grid-cols-2', 'sm:grid-cols-3', 'lg:grid-cols-6', 'gap-3']));
    expect(grid.querySelectorAll('li')).toHaveLength(6);
    for (const card of grid.querySelectorAll('[data-recent-card]')) {
      expect(card.querySelector('[dir="auto"]')!.className).toMatch(/line-clamp-2/);
      expect(card.className).toMatch(/min-w-0/);
    }
    function classes(el: Element) { return el.className.split(/\s+/); }
  });

  it('the category arrows sit below the cards, at the writing-end side, 44px, each disabled at its edge', async () => {
    m.showcase = showcase();
    await renderHome();
    const slider = screen.getByRole('region', { name: t('rd.categories.heading') });
    const list = within(slider).getAllByRole('list')[0];
    const previous = within(slider).getByRole('button', { name: t('rd.categories.previous') });
    const next = within(slider).getByRole('button', { name: t('rd.categories.next') });
    for (const button of [previous, next]) {
      expect(list.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(button).toHaveAttribute('aria-controls', list.id);
      expect(button).toHaveClass('h-11', 'w-11');
    }
    expect(previous.closest('[data-slider-arrows]')!.className).toMatch(/justify-end/);
    // Keyboard order follows: every card, then Previous, then Next.
    const focusable = [...slider.querySelectorAll('a[href], button')];
    expect(focusable.slice(-2)).toEqual([previous, next]);
    // jsdom has no layout: at rest both edges read as reached.
    expect(previous).toBeDisabled();
  });

  it.each([['ltr', 1], ['rtl', -1]] as const)('the arrows scroll toward the end and the start in %s, and disable at each edge', async (direction, sign) => {
    const cards = ['a', 'b', 'c'].map((c) => ({ category: c, label: c, countLabel: '1', href: `/portal?category=${c}`, cover: null }));
    render(<MessagesProvider catalogue={en as Record<string, string>}><CategorySlider cards={cards} /></MessagesProvider>);
    const list = screen.getByRole('list');
    const scrollBy = vi.fn();
    let left = 0;
    Object.defineProperties(list, {
      clientWidth: { configurable: true, value: 400 }, scrollWidth: { configurable: true, value: 1200 },
      scrollLeft: { configurable: true, get: () => left },
    });
    list.scrollBy = scrollBy as never;
    const style = window.getComputedStyle;
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el) => (el === list ? ({ direction } as CSSStyleDeclaration) : style(el)));
    act(() => { list.dispatchEvent(new Event('scroll')); });
    const previous = screen.getByRole('button', { name: t('rd.categories.previous') });
    const next = screen.getByRole('button', { name: t('rd.categories.next') });
    expect(previous).toBeDisabled();
    expect(next).toBeEnabled();
    fireEvent.click(next);
    expect(scrollBy).toHaveBeenLastCalledWith({ left: 340 * sign });
    // At the far end (scrollLeft runs negative in RTL): Next disabled, Previous goes back.
    left = 800 * sign;
    act(() => { list.dispatchEvent(new Event('scroll')); });
    expect(next).toBeDisabled();
    expect(previous).toBeEnabled();
    fireEvent.click(previous);
    expect(scrollBy).toHaveBeenLastCalledWith({ left: -340 * sign });
    vi.restoreAllMocks();
  });

  it('with nothing published yet it still renders, with placeholders and no empty recent section', async () => {
    m.showcase = showcase().map((s) => ({ ...s, count: 0, items: [] }));
    await renderHome();
    expect(screen.queryByRole('region', { name: t('rd.recent.heading') })).toBeNull();
    expect(within(screen.getByRole('region', { name: t('rd.featured.heading') })).getAllByRole('heading', { level: 3 })).toHaveLength(3);
  });

  it('reads in Hebrew, with the arrows mirrored', async () => {
    m.code = 'he';
    m.showcase = showcase();
    await renderHome(HE);
    expect(screen.getByRole('heading', { level: 2, name: 'עיון לפי קטגוריות' })).toBeInTheDocument();
    const previous = screen.getByRole('button', { name: HE['rd.categories.previous'] });
    expect(previous.querySelector('svg')!.getAttribute('class')).toContain('rtl:rotate-180');
    expect(screen.getByRole('button', { name: HE['rd.hero.searchButton'] })).toBeInTheDocument();
  });
});

describe('the pure choices', () => {
  it('featuredCategories: best-populated first, ties in the fixed order, then the rest', () => {
    const s = (category: string, count: number) => ({ category, count, items: [] }) as never;
    expect(featuredCategories([s('material_culture', 3), s('documents', 3), s('oral_histories', 9), s('archive_recording', 0)]).map((x: { category: string }) => x.category))
      .toEqual(['oral_histories', 'material_culture', 'documents']);
    expect(featuredCategories([s('material_culture', 0), s('documents', 0), s('oral_histories', 0), s('archive_recording', 1)]).map((x: { category: string }) => x.category))
      .toEqual(['archive_recording', 'material_culture', 'documents']);
  });
  it('pickCover takes an image, or a video with a made poster; mediaKind names the holding', () => {
    expect(pickCover([item('a', {}, file('p', 'application/pdf')), item('b', {}, file('v', 'video/mp4', 'x.jpg'))])!.id).toBe('b');
    expect(pickCover([item('a', {}, null)])).toBeNull();
    expect([file('1', 'image/png'), file('2', 'application/pdf'), file('3', 'audio/mpeg'), file('4', 'video/mp4'), null].map(mediaKind))
      .toEqual(['photo', 'document', 'audio', 'video', 'document']);
  });
});

describe('the museum palette (WCAG 2.0 AA)', () => {
  const css = fs.readFileSync(path.join(process.cwd(), 'src/components/redesign/redesign.css'), 'utf8');
  const token = (name: string) => css.match(new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i'))![1];
  const lum = (hex: string) => {
    const [r, g, b] = hex.slice(1).match(/../g)!.map((x) => parseInt(x, 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const grounds = ['--color-paper', '--color-paper-2', '--color-paper-3', '--rd-card', '--color-accent-wash', '--color-primary-wash'];

  it('every selector is scoped to the museum pages: nothing leaks into the work areas', () => {
    const selectors = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{/g)].map((x) => x[1].trim()).filter((s) => !s.startsWith('@media'));
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) expect(selector).toMatch(/^\[data-ui-theme="redesign"\]/);
  });

  it.each(['--color-ink', '--color-muted', '--color-accent-strong', '--color-placeholder', '--rd-text', '--rd-muted', '--rd-saffron-hover'])('text in %s is at least 4.5:1 on every light ground', (fg) => {
    for (const bg of grounds) expect(ratio(token(fg), token(bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });

  it('white on the saffron CTA (and its hover) and on indigo; light text and the focus ring on indigo', () => {
    expect(ratio('#ffffff', token('--rd-saffron'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio('#ffffff', token('--rd-saffron-hover'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio('#ffffff', token('--rd-indigo'))).toBeGreaterThanOrEqual(4.5);
    for (const fg of ['--rd-on-dark', '--rd-on-dark-muted']) expect(ratio(token(fg), token('--rd-indigo'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token('--rd-ring-dark'), token('--rd-indigo'))).toBeGreaterThanOrEqual(3);
  });

  it('field edges and the focus ring are at least 3:1 on every light ground; gold is never used as text', () => {
    for (const bg of grounds) {
      expect(ratio(token('--color-control'), token(bg)), `control on ${bg}`).toBeGreaterThanOrEqual(3);
      expect(ratio(token('--color-accent-strong'), token(bg)), `ring on ${bg}`).toBeGreaterThanOrEqual(3);
    }
    const sources = fs.readdirSync(path.join(process.cwd(), 'src/components/redesign')).filter((f) => f.endsWith('.tsx'))
      .map((f) => fs.readFileSync(path.join(process.cwd(), 'src/components/redesign', f), 'utf8')).join('\n');
    expect(sources).not.toMatch(/text-\[var\(--rd-gold\)\]|text-\[#c59b27\]/i);
    expect(sources).not.toMatch(/bg-\[var\(--rd-saffron-bright\)\][^"]*text-white/);
  });

  it('the hero headline stays at least 4.5:1 even over a white photograph', () => {
    const blend = (fg: string, bg: string, a: number) => '#' + [1, 3, 5].map((i) => Math.round(a * parseInt(fg.slice(i, i + 2), 16) + (1 - a) * parseInt(bg.slice(i, i + 2), 16)).toString(16).padStart(2, '0')).join('');
    const scrim = css.match(/rgb\(15 23 42 \/ (0\.\d+)\)/)!;
    expect(ratio('#ffffff', blend('#0f172a', '#ffffff', Number(scrim[1])))).toBeGreaterThanOrEqual(4.5);
  });
});
