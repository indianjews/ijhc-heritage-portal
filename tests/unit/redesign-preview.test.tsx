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
 * The admin-only redesign preview (PR 1 of 2): the switch, the server-side
 * gate, the layout's two shells and the redesigned home page. Everyone but an
 * administrator who asked for it gets the classic site, cookie or not.
 */

const HE = { ...en, ...(he as Record<string, string>) } as Record<string, string>;
const m = vi.hoisted(() => ({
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
  return { Heebo: font, IBM_Plex_Mono: font, Inter: font, Noto_Naskh_Arabic: font, Noto_Sans_Devanagari: font, Noto_Sans_Malayalam: font };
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
vi.mock('@/components/time-passage', () => ({ TimePassage: () => null }));
vi.mock('@/lib/translate/render', () => ({ presentMany: async (items: unknown[]) => ({ items }) }));
vi.mock('@/lib/items/queries', () => ({
  listPublishedItems: async () => [], getCommunityCounts: async () => null, countPublishedItems: async () => 0,
  listRecentlyPublished: async () => m.recent, listCategoryShowcase: async () => m.showcase,
}));

const { POST } = await import('@/app/api/ui-preview/route');
const { isRedesignActive, isRedesignRoute, parseUiMode } = await import('@/lib/ui-preview');
const { resolveUiPreview } = await import('@/lib/ui-preview-server');
const { default: RootLayout } = await import('@/app/layout');
const { default: Home } = await import('@/app/page');
const { RedesignHome } = await import('@/components/redesign/redesign-home');
const { PreviewBar } = await import('@/components/redesign/preview-bar');
const { featuredCategories, mediaKind, pickCover } = await import('@/components/redesign/home-model');

const t = (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars);
const ADMIN = { id: 'a', role: 'admin', email: 'a@example.org' };
const EXPERT = { id: 'v', role: 'volunteer', email: 'v@example.org' };
const PENDING = { id: 'p', role: 'pending', email: 'p@example.org' };

const file = (id: string, mime: string, preview: string | null = null) => ({ id, mime_type: mime, preview_path: preview } as unknown as ItemFile);
const item = (id: string, over: Partial<Item> = {}, f: ItemFile | null = file(`f-${id}`, 'image/jpeg')) =>
  ({ id, title: `Record ${id}`, category: 'documents', period: null, ...over, file: f } as unknown as Item & { file: ItemFile | null });

const post = (body?: unknown) => POST(new Request('http://x/api/ui-preview', { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) }));

beforeEach(() => {
  m.profile = null; m.cookie = undefined; m.pathname = '/'; m.code = 'en'; m.refresh.mockReset();
  m.showcase = []; m.recent = [];
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('POST /api/ui-preview', () => {
  it('401 signed out; 403 for pending accounts and content experts; nothing is set', async () => {
    const out = await post({ mode: 'redesign' });
    expect(out.status).toBe(401);
    expect(out.headers.get('set-cookie')).toBeNull();
    for (const who of [PENDING, EXPERT]) {
      m.profile = who;
      const refused = await post({ mode: 'redesign' });
      expect(refused.status).toBe(403);
      expect(refused.headers.get('set-cookie')).toBeNull();
    }
  });

  it('an administrator sets the mode, or toggles it, in an HttpOnly preference cookie', async () => {
    m.profile = ADMIN;
    const on = await post({ mode: 'redesign' });
    expect(on.status).toBe(200);
    expect((await on.json()).data).toEqual({ mode: 'redesign' });
    const set = on.headers.get('set-cookie')!;
    expect(set).toMatch(/ijhc_ui_preview=redesign/);
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/Path=\//);
    expect(set).toMatch(/SameSite=lax/i);
    // No mode: toggle from what the cookie says.
    m.cookie = 'redesign';
    expect((await (await post()).json()).data).toEqual({ mode: 'classic' });
    m.cookie = 'classic';
    expect((await (await post()).json()).data).toEqual({ mode: 'redesign' });
  });

  it('refuses anything but classic or redesign', async () => {
    m.profile = ADMIN;
    expect((await post({ mode: 'dark' })).status).toBe(400);
    expect((await post({ mode: 'redesign', extra: 1 })).status).toBe(400);
  });
});

describe('the server-side gate', () => {
  it('only an administrator with the cookie is in the preview', () => {
    expect(isRedesignActive('admin', 'redesign')).toBe(true);
    for (const role of ['volunteer', 'pending', null, undefined, 'Admin']) expect(isRedesignActive(role, 'redesign')).toBe(false);
    expect(isRedesignActive('admin', 'classic')).toBe(false);
    expect(isRedesignActive('admin', undefined)).toBe(false);
    expect(parseUiMode('REDESIGN')).toBe('classic');
    expect(isRedesignRoute('/')).toBe(true);
    expect(isRedesignRoute('/review')).toBe(false);
  });

  it('resolveUiPreview reads the role on the server: a cookie alone never turns it on', async () => {
    m.cookie = 'redesign';
    for (const who of [null, PENDING, EXPERT]) {
      m.profile = who;
      expect(await resolveUiPreview()).toMatchObject({ isAdmin: false, active: false });
    }
    m.profile = ADMIN;
    expect(await resolveUiPreview()).toEqual({ isAdmin: true, mode: 'redesign', active: true });
  });
});

describe('the layout', () => {
  const page = async () => new DOMParser().parseFromString(renderToStaticMarkup(await RootLayout({ children: <h1>Page</h1> })), 'text/html');
  const classicMarkup = async () => { m.profile = null; m.cookie = undefined; return renderToStaticMarkup(await RootLayout({ children: <h1>Page</h1> })); };

  it('non-admins get exactly the classic markup, even with the redesign cookie set', async () => {
    const baseline = await classicMarkup();
    for (const who of [null, PENDING, EXPERT]) {
      m.profile = who;
      m.cookie = 'redesign';
      expect(renderToStaticMarkup(await RootLayout({ children: <h1>Page</h1> }))).toBe(baseline);
    }
    const doc = await page();
    expect(doc.querySelector('[data-ui-theme]')).toBeNull();
    expect(doc.body.textContent).not.toContain(t('preview.tryNew'));
  });

  it('an administrator in classic mode sees the classic site plus "Try new design"', async () => {
    m.profile = ADMIN;
    const doc = await page();
    expect(doc.querySelector('[data-ui-theme]')).toBeNull();
    const button = [...doc.querySelectorAll('button')].find((b) => b.textContent === t('preview.tryNew'))!;
    expect(button.className).toContain('min-h-11');
    expect(doc.body.textContent).toContain(t('preview.adminsOnly'));
    expect(doc.querySelector('footer')!.className).not.toContain('rd-on-dark');
  });

  it('an administrator in the preview gets the redesigned shell on /, and the classic one elsewhere', async () => {
    m.profile = ADMIN;
    m.cookie = 'redesign';
    let doc = await page();
    const themed = doc.querySelector('[data-ui-theme="redesign"]')!;
    expect(themed).not.toBeNull();
    expect(themed.querySelectorAll('main#main-content')).toHaveLength(1);
    const footer = doc.querySelector('footer')!;
    expect(footer.className).toContain('bg-[var(--rd-indigo)]');
    expect([...footer.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/portal', '/upload', '/guides', '/handling', '/privacy', '/terms', '/accessibility']);
    expect(doc.querySelectorAll('footer')).toHaveLength(1);
    expect(doc.body.textContent).toContain(t('preview.backToClassic'));

    m.pathname = '/review';
    doc = await page();
    expect(doc.querySelector('[data-ui-theme="redesign"]')).toBeNull();
    expect(doc.querySelector('footer')!.className).not.toContain('rd-on-dark');
    // The way back is still there.
    expect(doc.body.textContent).toContain(t('preview.backToClassic'));
  });
});

describe('the switch', () => {
  const renderBar = (active: boolean, catalogue: Record<string, string> = en) =>
    render(<MessagesProvider catalogue={catalogue}><PreviewBar active={active} /></MessagesProvider>);

  it('asks the server, announces the change, and refreshes the page', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { mode: 'redesign' } })));
    vi.stubGlobal('fetch', fetcher);
    renderBar(false);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('preview.tryNew') })); });
    expect(fetcher).toHaveBeenCalledWith('/api/ui-preview', expect.objectContaining({ method: 'POST', body: JSON.stringify({ mode: 'redesign' }) }));
    expect(m.refresh).toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent(t('preview.nowNew'));
  });

  it('a refusal is an alert and nothing refreshes', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 403 })));
    renderBar(true);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('preview.backToClassic') })); });
    expect(screen.getByRole('alert')).toHaveTextContent(t('preview.error'));
    expect(m.refresh).not.toHaveBeenCalled();
  });

  it('reads in Hebrew', () => {
    renderBar(false, HE);
    expect(screen.getByRole('button', { name: 'תצוגת עיצוב חדש' })).toBeInTheDocument();
    cleanup();
    renderBar(true, HE);
    expect(screen.getByRole('button', { name: 'חזור לעיצוב המקורי' })).toBeInTheDocument();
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
    const out = await Home();
    const element = out.type === RedesignHome ? await RedesignHome() : out;
    return render(<MessagesProvider catalogue={catalogue}>{element}</MessagesProvider>);
  }

  it('non-admins with the redesign cookie get the classic front door', async () => {
    m.cookie = 'redesign';
    for (const who of [null, PENDING, EXPERT]) {
      m.profile = who;
      expect((await Home()).type).not.toBe(RedesignHome);
    }
    m.profile = ADMIN;
    m.cookie = 'classic';
    expect((await Home()).type).not.toBe(RedesignHome);
  });

  it('an administrator in the preview gets the hero, the categories, the newest records and three featured cards', async () => {
    m.profile = ADMIN;
    m.cookie = 'redesign';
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

  it('with nothing published yet it still renders, with placeholders and no empty recent section', async () => {
    m.profile = ADMIN;
    m.cookie = 'redesign';
    m.showcase = showcase().map((s) => ({ ...s, count: 0, items: [] }));
    await renderHome();
    expect(screen.queryByRole('region', { name: t('rd.recent.heading') })).toBeNull();
    expect(within(screen.getByRole('region', { name: t('rd.featured.heading') })).getAllByRole('heading', { level: 3 })).toHaveLength(3);
  });

  it('reads in Hebrew, with the arrows mirrored', async () => {
    m.code = 'he';
    m.profile = ADMIN;
    m.cookie = 'redesign';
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

describe('the redesign palette (WCAG 2.0 AA)', () => {
  const css = fs.readFileSync(path.join(process.cwd(), 'src/components/redesign/redesign.css'), 'utf8');
  const token = (name: string) => css.match(new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i'))![1];
  const lum = (hex: string) => {
    const [r, g, b] = hex.slice(1).match(/../g)!.map((x) => parseInt(x, 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const grounds = ['--color-paper', '--color-paper-2', '--color-paper-3', '--rd-card', '--color-accent-wash', '--color-primary-wash'];

  it('every scope selector is the redesign attribute: nothing applies to the classic site', () => {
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
