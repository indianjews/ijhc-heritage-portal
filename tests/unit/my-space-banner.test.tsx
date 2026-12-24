import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessagesProvider } from '@/lib/i18n/provider';
import { en, format, type MessageKey } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import {
  BANNER_TEXT, SAFE_SCRIM, TARGET_CONTRAST, automaticPick, bannerPool, contrast, hexToRgb, humanize, isBannerFile,
  matchesImageSearch, resolveBanner, scrimFor, temperature, worstContrast, type PoolImage, type Rgb,
} from '@/lib/my-space/banner';

/**
 * The My Space banner (0054): the migration, PATCH /api/my-space/banner, the
 * photographs found in public/images/, the automatic pick, the scrim's
 * contrast guarantee, the banner's layout and its picker.
 */

const ME = '0aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const HE = { ...en, ...(he as Record<string, string>) } as Record<string, string>;
const m = vi.hoisted(() => ({
  profile: null as null | Record<string, unknown>,
  update: vi.fn(),
  answer: { data: [{ id: 'x' }], error: null } as { data: unknown; error: unknown },
  items: [] as Record<string, unknown>[],
  tables: {} as Record<string, Record<string, unknown>[]>,
  lang: 'en',
  downloads: [] as string[],
}));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t: (k: MessageKey, v?: Record<string, string | number>) => format(en[k], v), language: { code: m.lang } }) }));
vi.mock('@/lib/supabase/server', () => ({ getCurrentProfile: async () => m.profile }));
/** Profiles take the banner update; items answer the archive reads; Storage serves a real JPEG to measure. */
vi.mock('@/lib/supabase/admin', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const jpeg = fs.readFileSync(path.join(process.cwd(), 'public/images/hero-synagogue.jpg'));
  return {
    createAdminSupabase: () => ({
      from: (table: string) => {
        if (table === 'profiles') {
          return { update: (patch: unknown) => { m.update(patch); return { eq: (_c: string, id: string) => ({ select: async () => ({ ...m.answer, _id: id }) }) }; } };
        }
        let rows = [...(table === 'items' ? m.items : m.tables[table] ?? [])];
        const like = (pattern: string) => pattern.replace(/^%|%$/g, '').replace(/\\(.)/g, '$1').toLocaleLowerCase();
        const builder = {
          select: () => builder,
          eq: (col: string, value: unknown) => { rows = rows.filter((r) => r[col] === value); return builder; },
          not: (col: string, _op: string, _v: unknown) => { rows = rows.filter((r) => r[col] !== null && r[col] !== undefined); return builder; },
          is: (col: string, value: unknown) => { rows = rows.filter((r) => (r[col] ?? null) === value); return builder; },
          or: (filter: string) => {
            const parts = filter.split(',').map((part) => /^(\w+)\.ilike\.%(.*)%$/.exec(part)!);
            rows = rows.filter((r) => parts.some(([, col, term]) => String(r[col] ?? '').toLocaleLowerCase().includes(term.replace(/\\(.)/g, '$1').toLocaleLowerCase())));
            return builder;
          },
          in: (col: string, values: unknown[]) => { rows = rows.filter((r) => values.includes(r[col])); return builder; },
          ilike: (col: string, pattern: string) => { rows = rows.filter((r) => String(r[col] ?? '').toLocaleLowerCase().includes(like(pattern))); return builder; },
          overlaps: (col: string, values: string[]) => { rows = rows.filter((r) => values.some((v) => (r[col] as string[] | undefined)?.includes(v))); return builder; },
          contains: (col: string, values: string[]) => { rows = rows.filter((r) => values.every((v) => (r[col] as string[] | undefined)?.includes(v))); return builder; },
          order: () => builder,
          limit: (n: number) => { rows = rows.slice(0, n); return builder; },
          maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
          then: (resolve: (v: unknown) => unknown) => resolve({ data: rows, error: null }),
        };
        return builder;
      },
      storage: { from: () => ({ download: async (key: string) => { m.downloads.push(key); return { data: new Blob([jpeg]), error: null }; } }) },
    }),
  };
});
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const { PATCH } = await import('@/app/api/my-space/banner/route');
const images = await import('@/app/api/my-space/banner-images/route');
const { listBannerImages, loadMyBanner } = await import('@/lib/my-space/banner-server');
const { MySpaceBanner } = await import('@/components/my-space/my-space-banner');

let ip = 0;
const patch = (body: unknown) => PATCH(new NextRequest('https://a.example/api/my-space/banner', {
  method: 'PATCH', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.4.${ip++ % 250}.2` }, body: JSON.stringify(body),
}));
const code = async (response: Response) => ((await response.json()) as { error?: { code: string } }).error?.code;

const ITEM = '7f8c1b2e-0d4a-4b6e-9a51-2f3c4d5e6f70';
const PENDING_ITEM = '7f8c1b2e-0d4a-4b6e-9a51-000000000002';
const archiveItem = (id: string, over: Record<string, unknown> = {}) => ({
  id, title: 'Wedding at Magen David, Byculla', status: 'accepted', access: 'public', category: 'documents', deleted_at: null,
  origin_place: 'Bombay', description: 'A courtyard in summer', keywords: ['Wedding'], created_at: '2026-12-01',
  item_files: [{ id: `f-${id.slice(-4)}`, mime_type: 'image/jpeg', preview_path: null, storage_path: `items/${id}/photo.jpg`, position: 0 }], ...over,
});

beforeEach(() => {
  m.items = [
    archiveItem(ITEM),
    archiveItem(PENDING_ITEM, { status: 'pending', category: null, title: 'Wedding letter, unreviewed' }),
    archiveItem('7f8c1b2e-0d4a-4b6e-9a51-000000000003', { status: 'rejected', title: 'Wedding, rejected' }),
    archiveItem('7f8c1b2e-0d4a-4b6e-9a51-000000000004', { deleted_at: '2026-12-02', title: 'Wedding, binned' }),
    archiveItem('7f8c1b2e-0d4a-4b6e-9a51-000000000005', { access: 'restricted', title: 'Wedding, restricted' }),
    archiveItem('7f8c1b2e-0d4a-4b6e-9a51-000000000006', { title: 'Wedding recording', item_files: [{ id: 'f-audio', mime_type: 'audio/mpeg', preview_path: null, storage_path: 'a.mp3', position: 0 }] }),
    archiveItem('7f8c1b2e-0d4a-4b6e-9a51-000000000007', { title: 'Synagogue plan', description: 'An architect’s drawing', keywords: ['wedding-hall'], item_files: [{ id: 'f-pdf', mime_type: 'application/pdf', preview_path: 'r/plan.webp', storage_path: 'plan.pdf', position: 0 }] }),
  ];
  m.downloads = [];
  m.tables = {};
  m.lang = 'en';
  m.profile = { id: ME, role: 'pending', email: 'me@example.org', my_space_banner_image: null };
  m.update.mockReset();
  m.answer = { data: [{ id: ME }], error: null };
});
afterEach(cleanup);

describe('0054_my_space_banner.sql', () => {
  const sql = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/0054_my_space_banner.sql'), 'utf8').replace(/--.*$/gm, '');
  it('follows 0053; one nullable column whose values cannot be paths; no new policy', () => {
    const names = fs.readdirSync(path.join(process.cwd(), 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
    expect(names[names.indexOf('0054_my_space_banner.sql') - 1]).toBe('0053_family_sharing_and_permissions.sql');
    expect(sql).toMatch(/add column if not exists my_space_banner_image text;/);
    expect(sql).toMatch(/my_space_banner_image ~ '\^\[A-Za-z0-9\]\[A-Za-z0-9\._-\]\*\$'/);
    expect(sql).toMatch(/position\('\.\.' in my_space_banner_image\) = 0/);
    expect(sql).not.toMatch(/create policy|grant /i);
  });
  it('the runbook has its undo', () => {
    const row = fs.readFileSync(path.join(process.cwd(), 'docs/RUNBOOK.md'), 'utf8').split('\n').find((l) => l.startsWith('| 0054 |'))!;
    expect(row).toContain('drop constraint if exists profiles_my_space_banner_image_check');
    expect(row).toContain('drop column if exists my_space_banner_image');
  });
});

describe('PATCH /api/my-space/banner', () => {
  it('401 signed out', async () => {
    m.profile = null;
    expect((await patch({ image: 'none' })).status).toBe(401);
    expect(m.update).not.toHaveBeenCalled();
  });

  it('accepts a file in public/images/, "none" and null — and writes only that column', async () => {
    const response = await patch({ image: 'hero-synagogue.jpg' });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.choice).toBe('hero-synagogue.jpg');
    expect(body.data.display).toMatchObject({ kind: 'image', file: 'hero-synagogue.jpg', automatic: false });
    expect(m.update).toHaveBeenLastCalledWith({ my_space_banner_image: 'hero-synagogue.jpg' });
    expect((await (await patch({ image: 'none' })).json()).data.display).toEqual({ kind: 'gradient' });
    expect((await (await patch({ image: null })).json()).data.display).toMatchObject({ kind: 'image', automatic: true });
    expect(m.update).toHaveBeenLastCalledWith({ my_space_banner_image: null });
  });

  it('400 for anything path-like, unknown names and extra fields — nothing is written', async () => {
    for (const image of ['../hero-synagogue.jpg', 'images/hero-synagogue.jpg', '..\\x.jpg', 'a\\b.jpg', '/etc/passwd', '..']) {
      const response = await patch({ image });
      expect(response.status).toBe(400);
      expect(await code(response)).toBe('invalid_image');
    }
    expect(await code(await patch({ image: 'not-there.jpg' }))).toBe('unknown_image');
    expect(await code(await patch({ image: 'logo.png' }))).toBe('unknown_image');
    expect((await patch({ image: 'none', profileId: 'someone-else' })).status).toBe(400);
    expect((await patch({ image: 42 })).status).toBe(400);
    expect(m.update).not.toHaveBeenCalled();
  });

  it('accepts a published archive photograph as item:<uuid>, measured for its own scrim; refuses any other item', async () => {
    const response = await patch({ image: `item:${ITEM}` });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.display).toMatchObject({ kind: 'image', source: 'archive', file: `item:${ITEM}`, src: `/api/files/f-${ITEM.slice(-4)}`, nameEn: 'Wedding at Magen David, Byculla', automatic: false });
    expect(body.data.display.scrim.family).toBe('indigo');
    expect(m.downloads).toEqual([`items/${ITEM}/photo.jpg`]);
    expect(m.update).toHaveBeenLastCalledWith({ my_space_banner_image: `item:${ITEM}` });
    for (const id of [PENDING_ITEM, '7f8c1b2e-0d4a-4b6e-9a51-000000000003', '7f8c1b2e-0d4a-4b6e-9a51-000000000004', '7f8c1b2e-0d4a-4b6e-9a51-000000000005', '7f8c1b2e-0d4a-4b6e-9a51-000000000006', '7f8c1b2e-0d4a-4b6e-9a51-0000000000ff']) {
      expect(await code(await patch({ image: `item:${id}` }))).toBe('unknown_image');
    }
    expect(await code(await patch({ image: `item:${ITEM.toUpperCase()}` }))).toBe('unknown_image');
    expect(await code(await patch({ image: 'item:../x' }))).toBe('invalid_image');
    expect(m.update).toHaveBeenCalledTimes(1);
  });

  it('503, not 500, when 0055 is missing and the old constraint refuses item:<uuid>', async () => {
    m.answer = { data: null, error: { code: '23514', message: 'violates check constraint' } };
    expect(await code(await patch({ image: `item:${ITEM}` }))).toBe('migration_required');
  });

  it('a clean 503 before 0054 is applied', async () => {
    m.answer = { data: null, error: { code: 'PGRST204', message: 'column not found' } };
    const response = await patch({ image: 'none' });
    expect(response.status).toBe(503);
    expect(await code(response)).toBe('migration_required');
  });
});

describe('the photographs in public/images/', () => {
  it('are discovered from the folder, hero-synagogue.jpg included, with friendly names and a measured scrim', async () => {
    const pool = await listBannerImages();
    const hero = pool.find((image) => image.file === 'hero-synagogue.jpg')!;
    expect(hero).toMatchObject({ nameEn: 'Synagogue', nameHe: 'בית הכנסת' });
    expect(hero.scrim.family).toBe('indigo'); // warm, sunlit stone
    expect(hero.scrim.alpha).toBeGreaterThanOrEqual(0.45);
    expect(hero.scrim.alpha).toBeLessThanOrEqual(0.95);
  });

  it('the photographs in the folder today, each web-sized, with their English and Hebrew names', async () => {
    const fs = await import('node:fs');
    const pool = await listBannerImages();
    expect(pool.map(({ file, nameEn, nameHe }) => ({ file, nameEn, nameHe }))).toEqual(expect.arrayContaining([
      { file: 'hero-synagogue.jpg', nameEn: 'Synagogue', nameHe: 'בית הכנסת' },
      { file: 'sea.jpeg', nameEn: 'Coast', nameHe: 'חוף הים' },
      { file: 'village.jpeg', nameEn: 'Village', nameHe: 'כפר' },
    ]));
    // RUNBOOK: about 1920 px wide and well under half a megabyte, so a banner never costs a camera file.
    for (const image of pool) expect(fs.statSync(`public/images/${image.file}`).size, image.file).toBeLessThan(500_000);
  });

  it('photographs only, safe names only; a new file is named from its file name', () => {
    expect(bannerPool(['b-goa-beach.webp', 'a.png', 'favicon.ico', 'logo.png', 'icon-192.png', 'notes.txt', '..evil.jpg', 'x y.jpg', 'hero-synagogue.jpg', 'a.png']).map((i) => i.file))
      .toEqual(['a.png', 'b-goa-beach.webp', 'hero-synagogue.jpg']);
    expect(isBannerFile('Kerala_backwaters.JPEG')).toBe(true);
    expect(isBannerFile('site-logo.jpg')).toBe(false);
    expect(humanize('kerala_backwaters-at-dusk.jpeg')).toBe('Kerala backwaters at dusk');
    expect(bannerPool(['mumbai-gateway.jpg'])[0]).toEqual({ file: 'mumbai-gateway.jpg', nameEn: 'Mumbai gateway', nameHe: 'Mumbai gateway' });
  });

  it('search by English name, Hebrew name or file name', () => {
    const [hero] = bannerPool(['hero-synagogue.jpg']);
    for (const query of ['syn', 'SYNAGOGUE', 'בית', 'hero-', '']) expect(matchesImageSearch(hero, query)).toBe(true);
    expect(matchesImageSearch(hero, 'beach')).toBe(false);
  });
});

describe('the automatic pick', () => {
  const pool = ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'].map((file) => ({ file }));
  it('is the same for the same account on every call and in any order, and spreads accounts across the pool', () => {
    const one = automaticPick(ME, pool);
    expect(automaticPick(ME, [...pool].reverse())).toEqual(one);
    const picks = new Set(Array.from({ length: 40 }, (_, i) => automaticPick(`user-${i}`, pool)!.file));
    expect(picks.size).toBe(4);
    expect(automaticPick(ME, [])).toBeNull();
  });

  it('resolves the stored choice: null → automatic, "none" or a removed file → the gradient', () => {
    const images: PoolImage[] = bannerPool(['a.jpg', 'b.jpg']).map((image) => ({ ...image, scrim: SAFE_SCRIM }));
    expect(resolveBanner(null, ME, images)).toMatchObject({ kind: 'image', automatic: true });
    expect(resolveBanner('b.jpg', ME, images)).toMatchObject({ kind: 'image', file: 'b.jpg', automatic: false });
    expect(resolveBanner('none', ME, images)).toEqual({ kind: 'gradient' });
    expect(resolveBanner('gone.jpg', ME, images)).toEqual({ kind: 'gradient' });
    expect(resolveBanner(null, ME, [])).toEqual({ kind: 'gradient' });
  });

  it('an archive banner withdrawn later falls back to the automatic curated photograph', async () => {
    expect((await loadMyBanner({ id: ME, my_space_banner_image: `item:${ITEM}` })).display).toMatchObject({ kind: 'image', source: 'archive' });
    m.items[0] = { ...m.items[0], status: 'pending' };
    const after = await loadMyBanner({ id: ME, my_space_banner_image: `item:${ITEM}` });
    expect(after.choice).toBe(`item:${ITEM}`);
    // The automatic curated pick for this account, whatever photographs public/images/ holds today.
    const expected = automaticPick(ME, await listBannerImages())!;
    expect(after.display).toMatchObject({ kind: 'image', source: 'preset', automatic: true, src: `/images/${expected.file}` });
    m.items = [];
    expect((await loadMyBanner({ id: ME, my_space_banner_image: `item:${ITEM}` })).display).toMatchObject({ source: 'preset', automatic: true });
  });

  it('before 0054 the column is absent: automatic, and no picker', async () => {
    const banner = await loadMyBanner({ id: ME });
    expect(banner.editable).toBe(false);
    expect(banner.display).toMatchObject({ kind: 'image', automatic: true });
  });
});

describe('the scrim: every word on the banner at 4.5:1 or more', () => {
  const random = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return seed % 256; };
  it('over any photograph — white walls, golden sand, blue sea, green fields, noise', () => {
    const next = random(7);
    const photos: Rgb[][] = [
      [[255, 255, 255]], [[250, 240, 220], [200, 160, 90]], [[40, 110, 200], [210, 230, 255]], [[60, 140, 60], [180, 220, 150]],
      Array.from({ length: 400 }, () => [next(), next(), next()] as Rgb),
    ];
    for (const pixels of photos) {
      const scrim = scrimFor(pixels);
      expect(worstContrast(pixels, scrim)).toBeGreaterThanOrEqual(4.5);
      expect(worstContrast(pixels, scrim)).toBeGreaterThanOrEqual(TARGET_CONTRAST);
    }
  });

  it('warm photographs get deep indigo, cool ones deep umber; the safe default holds over pure white', () => {
    expect(temperature([[230, 180, 110], [250, 220, 160]])).toBe('warm');
    expect(scrimFor([[230, 180, 110]]).color).toBe('#1B2A4A');
    expect(temperature([[40, 110, 200], [90, 160, 230]])).toBe('cool');
    expect(scrimFor([[40, 110, 200]]).color).toBe('#2F1708');
    expect(scrimFor([[50, 150, 60]]).family).toBe('umber');
    expect(SAFE_SCRIM.color).toBe('#1B2A4A');
    expect(worstContrast([[255, 255, 255]], SAFE_SCRIM)).toBeGreaterThanOrEqual(4.5);
  });

  it('the gradient (no photograph) is legible for both text colours, end to end', () => {
    for (const ground of ['#1B2A4A', '#283C63']) for (const text of BANNER_TEXT) expect(contrast(text, hexToRgb(ground))).toBeGreaterThanOrEqual(4.5);
  });
});

describe('the banner', () => {
  const POOL: PoolImage[] = [
    { file: 'hero-synagogue.jpg', nameEn: 'Synagogue', nameHe: 'בית הכנסת', scrim: { family: 'indigo', color: '#1B2A4A', alpha: 0.78 } },
    { file: 'goa-beach.jpg', nameEn: 'Goa beach', nameHe: 'Goa beach', scrim: { family: 'umber', color: '#2F1708', alpha: 0.7 } },
  ];
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });
  const show = (over: Partial<Parameters<typeof MySpaceBanner>[0]> = {}, catalogue: Record<string, string> = en as Record<string, string>) => render(
    <MessagesProvider catalogue={catalogue}>
      <MySpaceBanner name="Ruth Levi" approved={3} pending={2} userId={ME} lang={catalogue === HE ? 'he' : 'en'}
        initialChoice="hero-synagogue.jpg" initialDisplay={{ kind: 'image', ...POOL[0], src: '/images/hero-synagogue.jpg', source: 'preset', automatic: false }} pool={POOL} editable {...over} />
    </MessagesProvider>,
  );

  it('the name as the page heading; unframed two-row counts; the photograph decorative under its computed scrim', () => {
    const { container } = show();
    expect(screen.getByRole('heading', { level: 1, name: 'Ruth Levi' })).toBeTruthy();
    const counts = container.querySelector('[data-banner-counts]') as HTMLTableElement;
    expect([...counts.querySelectorAll('thead tr > *')].map((c) => c.textContent)).toEqual(['Items:', 'Approved', 'Pending']);
    expect([...counts.querySelectorAll('tbody td')].map((c) => c.textContent)).toEqual(['', '3', '2']);
    // Unframed: no border, no background box.
    expect(counts.className.split(/\s+/).filter((c) => /^(border|bg-|rounded|shadow)/.test(c) && !/^border-(separate|spacing)/.test(c))).toEqual([]);
    expect(within(counts).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Approved', 'Pending']);
    const img = container.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('/images/hero-synagogue.jpg');
    expect(img.getAttribute('alt')).toBe('');
    expect((container.querySelector('[data-scrim-layer]') as HTMLElement).style.backgroundColor).toBe('rgba(27, 42, 74, 0.78)');
  });

  it('the only control is a pencil: no words on it, a name and a tooltip, 44px, on a dark-surface focus ring', () => {
    const { container } = show();
    const button = screen.getByRole('button', { name: 'Change the banner image' });
    expect(button.textContent).toBe('');
    expect(button.getAttribute('title')).toBe('Change the banner image');
    expect(button.className).toMatch(/min-h-11/);
    expect(button.className).toMatch(/min-w-11/);
    expect(container.querySelector('[data-my-space-banner]')!.className).toMatch(/rd-on-dark/);
    expect(container.innerHTML).not.toMatch(/outline-none/);
  });

  it('no picker before 0054; the gradient when there is no photograph', () => {
    const { container } = show({ editable: false, initialChoice: 'none', initialDisplay: { kind: 'gradient' } });
    expect(screen.queryByRole('button', { name: 'Change the banner image' })).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-gradient]')).not.toBeNull();
  });

  it('the picker: search by name, the current choice marked, then "No image" saves and the banner changes at once', async () => {
    const { container } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Change the banner image' }));
    const dialog = screen.getByRole('dialog', { name: 'Choose your banner image' });
    const options = within(dialog).getByRole('group', { name: 'Banner images' });
    expect(within(options).getByRole('button', { name: /Synagogue/ }).getAttribute('aria-pressed')).toBe('true');
    expect(within(options).getByRole('button', { name: /^Automatic/ })).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Find an image by name'), { target: { value: 'goa' } });
    expect(within(options).queryByRole('button', { name: /Synagogue/ })).toBeNull();
    expect(within(options).getByRole('button', { name: 'Goa beach' })).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Find an image by name'), { target: { value: 'zzz' } });
    expect(within(dialog).getByText(en['banner.noMatch'])).toBeTruthy();

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: { choice: 'none', display: { kind: 'gradient' } } }), { status: 200 }));
    fireEvent.click(within(options).getByRole('button', { name: 'No image' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetchMock.mock.calls[0][0]).toBe('/api/my-space/banner');
    expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ image: 'none' });
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-my-space-banner]')!.getAttribute('data-scrim')).toBe('gradient');
    expect(screen.getByText(en['banner.saved'])).toBeTruthy();
  });

  it('choosing a photograph applies its own scrim; a refusal is announced in the dialog', async () => {
    const { container } = show({ initialChoice: 'none', initialDisplay: { kind: 'gradient' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change the banner image' }));
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: { message: 'That image is not available.' } }), { status: 400 }));
    fireEvent.click(screen.getByRole('button', { name: 'Goa beach' }));
    expect((await screen.findByRole('alert')).textContent).toBe('That image is not available.');
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: { choice: 'goa-beach.jpg', display: { kind: 'image', ...POOL[1], src: '/images/goa-beach.jpg', source: 'preset', automatic: false } } }), { status: 200 }));
    fireEvent.click(screen.getByRole('button', { name: 'Goa beach' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(container.querySelector('[data-my-space-banner]')!.getAttribute('data-scrim')).toBe('umber');
    expect((container.querySelector('[data-scrim-layer]') as HTMLElement).style.backgroundColor).toBe('rgba(47, 23, 8, 0.7)');
  });

  it('in Hebrew: פריטים: / מאושר / בהמתנה, Hebrew image names, "ללא תמונה" and "בחירה אוטומטית"', () => {
    const { container } = show({}, HE);
    const counts = container.querySelector('[data-banner-counts]') as HTMLTableElement;
    expect([...counts.querySelectorAll('thead tr > *')].map((c) => c.textContent)).toEqual(['פריטים:', 'מאושר', 'בהמתנה']);
    fireEvent.click(screen.getByRole('button', { name: 'החלפת תמונת הרקע' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: /בית הכנסת/ })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'ללא תמונה' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: /^בחירה אוטומטית/ })).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('חיפוש תמונה לפי שם'), { target: { value: 'בית' } });
    expect(within(dialog).queryByRole('button', { name: 'Goa beach' })).toBeNull();
    expect(dialog.querySelector('[data-banner-option="hero-synagogue.jpg"]')).not.toBeNull();
  });
});

describe('GET /api/my-space/banner-images', () => {
  const search = (q: string) => images.GET(new NextRequest(`https://a.example/api/my-space/banner-images?q=${encodeURIComponent(q)}`, { headers: { 'x-forwarded-for': `10.5.${ip++ % 250}.3` } }));
  const titles = async (q: string) => ((await (await search(q)).json()).data.results as { title: string }[]).map((r) => r.title);

  it('401 signed out; nothing for fewer than two characters; never cached', async () => {
    m.profile = null;
    expect((await search('wedding')).status).toBe(401);
    m.profile = { id: ME, role: 'pending' };
    expect(await titles('w')).toEqual([]);
    expect((await search('wedding')).headers.get('cache-control')).toBe('private, no-store');
  });

  it('published photographs only — never pending, rejected, binned, restricted, or items without a picture', async () => {
    expect(await titles('wedding')).toEqual(['Wedding at Magen David, Byculla']);
    expect(await titles('byculla')).toEqual(['Wedding at Magen David, Byculla']);
    expect(await titles('courtyard')).toEqual(['Wedding at Magen David, Byculla']);
    // A PDF with an image rendition is a picture; its thumbnail goes through the rendition.
    const plan = (await (await search('wedding-hall')).json()).data.results;
    expect(plan).toEqual([{ id: '7f8c1b2e-0d4a-4b6e-9a51-000000000007', title: 'Synagogue plan', place: 'Bombay', thumb: '/api/files/f-pdf?rendition&thumb' }]);
  });

  it('every stored language: a Hebrew search finds an English-titled item by its Hebrew translation, and the other way round', async () => {
    const HEBREW_TITLED = '7f8c1b2e-0d4a-4b6e-9a51-000000000008';
    m.items.push(archiveItem(HEBREW_TITLED, { title: 'חנוכייה מכסף', origin_place: 'כוצ׳ין', description: 'עבודת כסף', keywords: ['טקס'] }));
    m.tables.item_translations = [
      { item_id: ITEM, lang: 'he', field: 'title', value: 'חתונה בבית הכנסת מגן דוד, ביקולה' },
      { item_id: ITEM, lang: 'he', field: 'origin_place', value: 'בומביי' },
      { item_id: HEBREW_TITLED, lang: 'en', field: 'title', value: 'Silver Hanukkah lamp' },
      // A pending item's translation is never a way in.
      { item_id: PENDING_ITEM, lang: 'he', field: 'title', value: 'מכתב חתונה' },
    ];
    expect(await titles('חתונה')).toEqual(['Wedding at Magen David, Byculla']);
    expect(await titles('hanukkah')).toEqual(['חנוכייה מכסף']);
    // Tags whose translated label matches.
    m.tables.keyword_translations = [{ label: 'Ceremony', lang: 'en', keywords: { term: 'טקס' } }];
    expect(await titles('ceremony')).toEqual(['חנוכייה מכסף']);
  });

  it('titles (and places) come back in the reader’s language when a translation exists, the record’s own otherwise', async () => {
    m.tables.item_translations = [
      { item_id: ITEM, lang: 'he', field: 'title', value: 'חתונה בבית הכנסת מגן דוד, ביקולה' },
      { item_id: ITEM, lang: 'he', field: 'origin_place', value: 'בומביי' },
    ];
    m.lang = 'he';
    const results = (await (await search('wedding')).json()).data.results as { id: string; title: string; place: string }[];
    expect(results.find((r) => r.id === ITEM)).toMatchObject({ title: 'חתונה בבית הכנסת מגן דוד, ביקולה', place: 'בומביי' });
    // No Hebrew translation: the record's own title and place.
    expect(((await (await search('plan')).json()).data.results as unknown[])[0]).toMatchObject({ title: 'Synagogue plan', place: 'Bombay' });
    // The search itself spans every language whatever the reader's: in English, a Hebrew word still finds it, titled in English.
    m.lang = 'en';
    expect(await titles('חתונה')).toEqual(['Wedding at Magen David, Byculla']);
  });

  it('LIKE wildcards in the query are literal', async () => {
    expect(await titles('%%')).toEqual([]);
    expect(await titles('_d')).toEqual([]);
  });
});

describe('the picker: search field and the whole archive', () => {
  const POOL: PoolImage[] = [{ file: 'hero-synagogue.jpg', nameEn: 'Synagogue', nameHe: 'בית הכנסת', scrim: { family: 'indigo', color: '#1B2A4A', alpha: 0.78 } }];
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });
  afterEach(() => vi.useRealTimers());
  const open = (catalogue: Record<string, string> = en as Record<string, string>) => {
    render(
      <MessagesProvider catalogue={catalogue}>
        <MySpaceBanner name="Ruth" approved={1} pending={0} userId={ME} lang={catalogue === HE ? 'he' : 'en'} initialChoice={null}
          initialDisplay={{ kind: 'image', ...POOL[0], src: '/images/hero-synagogue.jpg', source: 'preset', automatic: true }} pool={POOL} editable />
      </MessagesProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: catalogue === HE ? 'החלפת תמונת הרקע' : 'Change the banner image' }));
    return screen.getByRole('dialog');
  };

  it('the icon sits in its own slot beside a full-width input (no overlap), with a clear button once there is text — in RTL too', () => {
    const dialog = open(HE);
    const field = dialog.querySelector('[data-search-field]') as HTMLElement;
    expect(field.className).toMatch(/\bflex\b/);
    const [icon, input] = [field.children[0] as HTMLElement, field.querySelector('input')!];
    expect(icon.getAttribute('class')).toMatch(/shrink-0/);
    expect(icon.getAttribute('class')).not.toMatch(/absolute/);
    expect(input.className).toMatch(/flex-1/);
    expect(input.className).toMatch(/min-w-0/);
    expect(input.className).toMatch(/w-full/);
    expect(input.className).not.toMatch(/\bps-9\b/);
    // Empty: the page's direction (placeholder and caret at the right in Hebrew); typed: dir="auto" (24.12.2026).
    expect(input.hasAttribute('dir')).toBe(false);
    expect(input.className).toMatch(/text-start/);
    expect(within(dialog).queryByRole('button', { name: 'ניקוי החיפוש' })).toBeNull();
    const long = 'בית הכנסת מגן דוד בביקולה בבומביי בשנות החמישים — חתונה גדולה עם כל המשפחה המורחבת'.repeat(2);
    fireEvent.change(input, { target: { value: long } });
    expect(input.value).toBe(long);
    expect(input.getAttribute('dir')).toBe('auto');
    const clear = within(dialog).getByRole('button', { name: 'ניקוי החיפוש' });
    expect(clear.className).toMatch(/min-h-11 min-w-11/);
    fireEvent.click(clear);
    expect(input.value).toBe('');
    expect(input.hasAttribute('dir')).toBe(false);
    expect(document.activeElement).toBe(input);
  });

  it('presets show while empty; typing searches the archive (debounced) and an archive photograph can be chosen', async () => {
    vi.useFakeTimers();
    const dialog = open();
    expect(within(dialog).getByRole('button', { name: 'Synagogue' })).toBeTruthy();
    expect(dialog.querySelector('[data-archive-results]')).toBeNull();
    fireEvent.change(within(dialog).getByLabelText('Find an image by name'), { target: { value: 'wedd' } });
    expect(within(dialog).getByText(en['banner.searching'])).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: { results: [{ id: ITEM, title: 'Wedding at Magen David, Byculla', place: 'Bombay', thumb: '/api/files/f1?thumb' }] } }), { status: 200 }));
    await vi.advanceTimersByTimeAsync(350);
    vi.useRealTimers();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/my-space/banner-images?q=wedd');
    const results = await within(dialog).findByRole('group', { name: 'From the archive' });
    expect(within(dialog).getByText('1 photographs from the archive')).toBeTruthy();
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: { choice: `item:${ITEM}`, display: { kind: 'image', file: `item:${ITEM}`, src: '/api/files/f1', source: 'archive', nameEn: 'Wedding at Magen David, Byculla', nameHe: 'Wedding at Magen David, Byculla', scrim: { family: 'umber', color: '#2F1708', alpha: 0.81 }, automatic: false } } }), { status: 200 }));
    fireEvent.click(within(results).getByRole('button', { name: /Wedding at Magen David/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toEqual({ image: `item:${ITEM}` });
    const banner = document.querySelector('[data-my-space-banner]')!;
    expect(banner.querySelector('img')!.getAttribute('src')).toBe('/api/files/f1');
    expect(banner.getAttribute('data-scrim')).toBe('umber');
    expect((banner.querySelector('[data-scrim-layer]') as HTMLElement).style.backgroundColor).toBe('rgba(47, 23, 8, 0.81)');
  });

  it('an archive search that fails says so calmly; the presets still work', async () => {
    const dialog = open();
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: false }), { status: 500 }));
    fireEvent.change(within(dialog).getByLabelText('Find an image by name'), { target: { value: 'syn' } });
    expect(await within(dialog).findByText(en['banner.archiveFailed'])).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Synagogue' })).toBeTruthy();
  });
});
