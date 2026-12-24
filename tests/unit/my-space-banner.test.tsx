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
}));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t: (k: MessageKey, v?: Record<string, string | number>) => format(en[k], v), language: { code: 'en' } }) }));
vi.mock('@/lib/supabase/server', () => ({ getCurrentProfile: async () => m.profile }));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminSupabase: () => ({
    from: () => ({ update: (patch: unknown) => { m.update(patch); return { eq: (_c: string, id: string) => ({ select: async () => ({ ...m.answer, _id: id }) }) }; } }),
  }),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const { PATCH } = await import('@/app/api/my-space/banner/route');
const { listBannerImages, loadMyBanner } = await import('@/lib/my-space/banner-server');
const { MySpaceBanner } = await import('@/components/my-space/my-space-banner');

let ip = 0;
const patch = (body: unknown) => PATCH(new NextRequest('https://a.example/api/my-space/banner', {
  method: 'PATCH', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.4.${ip++ % 250}.2` }, body: JSON.stringify(body),
}));
const code = async (response: Response) => ((await response.json()) as { error?: { code: string } }).error?.code;

beforeEach(() => {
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
        initialChoice="hero-synagogue.jpg" initialDisplay={{ kind: 'image', ...POOL[0], automatic: false }} pool={POOL} editable {...over} />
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
    expect(within(dialog).getByRole('status').textContent).toBe(en['banner.noMatch']);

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
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: { choice: 'goa-beach.jpg', display: { kind: 'image', ...POOL[1], automatic: false } } }), { status: 200 }));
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
