import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessagesProvider } from '@/lib/i18n/provider';
import { en } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import type { MyItem } from '@/lib/items/queries';
import type { MyShareLink, MySharing, SharePreview } from '@/lib/sharing/client';
import type { ItemFile } from '@/lib/types';

/**
 * The redesigned My Space around the list: the search bar that hides behind a
 * magnifier tab at the writing-start edge, the framed selection with its own
 * scroll and a far-edge jump tab, and the "My shared links" cards — a photo
 * stack and an open envelope for active links, nothing at all for revoked
 * ones, on screen and from the server.
 */

const HE = { ...en, ...(he as Record<string, string>) } as Record<string, string>;
const ME = '0aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = '0bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => '/my-space' }));
vi.mock('@/components/file-preview', () => ({ FilePreview: ({ file, alt }: { file: ItemFile | null; alt: string }) => <span data-file={file?.id ?? ''} data-alt={alt} /> }));

// An in-memory copy of what withPreviews reads with the service role.
const db = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]>, inCalls: [] as { table: string; col: string; values: unknown[] }[] }));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminSupabase: () => ({
    from(table: string) {
      let rows = [...(db.tables[table] ?? [])];
      const builder = {
        select: () => builder,
        eq: (col: string, value: unknown) => { rows = rows.filter((r) => r[col] === value); return builder; },
        in: (col: string, values: unknown[]) => { db.inCalls.push({ table, col, values }); rows = rows.filter((r) => values.includes(r[col])); return builder; },
        is: (col: string, value: unknown) => { rows = rows.filter((r) => (r[col] ?? null) === value); return builder; },
        or: (filter: string) => {
          const owner = /attributed_user_id\.eq\.([0-9a-f-]+)/.exec(filter)![1];
          rows = rows.filter((r) => (r.attributed_user_id ?? r.uploaded_by) === owner);
          return builder;
        },
        order: () => builder,
        range: (from: number, to: number) => { rows = rows.slice(from, to + 1); return builder; },
        then: (resolve: (v: unknown) => unknown) => resolve({
          data: table === 'items' ? rows.map((r) => ({ ...r, item_files: (db.tables.item_files ?? []).filter((f) => f.item_id === r.id) })) : rows,
          error: null,
        }),
      };
      return builder;
    },
  }),
}));

const { MySpace } = await import('@/components/my-space/my-space');
const { MySharedLinks } = await import('@/components/my-space/my-shared-links');
const { withPreviews } = await import('@/lib/sharing/server');

const mine = (over: Partial<MyItem>): MyItem => ({
  id: 'x', title: 'X', status: 'accepted', access: 'public', category: 'documents', keywords: [], contributor_keywords: [], period: null,
  origin_place: null, community: null, contributor_description: null, created_at: '2026-12-01', reviewed_at: null,
  uploaded_by: ME, attributed_user_id: null, contributor_delete_requested: false, contributor_delete_note: null,
  contributor_delete_requested_at: null, file: null, uploadedForYou: false, ...over,
});
const ITEMS = [
  mine({ id: 'a1', title: 'Wedding in Bombay', keywords: ['Wedding'] }),
  mine({ id: 'a2', title: 'Synagogue door', keywords: ['Synagogue'] }),
  mine({ id: 'p1', title: 'Grandmother letter', status: 'pending', category: null }),
];
const sharing = (over: Partial<MySharing> = {}): MySharing => ({
  available: true, canShare: true, sharingBlocked: false, canShareUnapproved: false,
  unapprovedSharingMode: 'disabled', unapprovedSharingExpiresAt: null, links: [], ...over,
});
const link = (over: Partial<MyShareLink>): MyShareLink => ({
  id: 'l1', title: 'For the cousins', mode: 'selection', tagFilters: [], tagMatchMode: 'and', itemCount: 6,
  createdAt: '2026-12-20T10:00:00Z', revokedAt: null, path: `/share/${'k'.repeat(43)}`, previews: [], ...over,
});
const scrolls = vi.fn();
beforeEach(() => {
  scrolls.mockReset();
  Element.prototype.scrollIntoView = scrolls;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 0; });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const show = (over: Partial<MySharing> = {}, catalogue: Record<string, string> = en as Record<string, string>) =>
  render(<MessagesProvider catalogue={catalogue}><MySpace items={ITEMS} sharing={sharing(over)} /></MessagesProvider>);
/** The search bar while it is open; null while it is collapsed (it stays in the page, inert). */
const bar = () => (document.querySelector('[data-search-wrap="open"]') ? document.querySelector('[data-search-bar]') as HTMLElement : null);
const wrap = () => document.querySelector('[data-search-wrap]') as HTMLElement;
const tab = () => document.querySelector('[data-search-tab]') as HTMLButtonElement | null;

describe('the side search tab', () => {
  it('closed on arrival: the items show, and only a magnifier tab waits at the writing-start edge', () => {
    show();
    expect(bar()).toBeNull();
    // Collapsed, not removed: inert and hidden, so focus never lands inside.
    expect(wrap().getAttribute('data-search-wrap')).toBe('closed');
    expect(wrap().hasAttribute('inert')).toBe(true);
    expect(wrap().getAttribute('aria-hidden')).toBe('true');
    expect(wrap().className).toMatch(/grid-rows-\[0fr\]/);
    expect(screen.queryByRole('search')).toBeNull();
    expect(screen.getAllByRole('article').length).toBeGreaterThan(0);
    const button = screen.getByRole('button', { name: 'Open search bar' });
    expect(button).toBe(tab());
    expect(button.textContent).toBe('');
    expect(button.className).toMatch(/min-h-11/);
    expect(button.className).toMatch(/min-w-11/);
    expect(button.className).toMatch(/bg-\[#1B2A4A\]/);
    expect(button.className).toMatch(/border-\[#C59B27\]/);
    // Fixed to the start edge (logical, so right in Hebrew), on a dark-surface focus ring.
    expect(button.parentElement!.className).toMatch(/\bfixed\b/);
    expect(button.parentElement!.className).toMatch(/\bstart-0\b/);
    expect(button.parentElement!.className).toMatch(/rd-on-dark/);
  });

  it('opening scrolls up, focuses the search, hides the tab; the bar holds every filter, Select all, Share by tags and a far-end ×', () => {
    show();
    fireEvent.click(tab()!);
    expect(tab()).toBeNull();
    expect(scrolls).toHaveBeenCalled();
    const search = bar()!;
    expect(search.getAttribute('role')).toBe('search');
    expect(document.activeElement).toBe(within(search).getByRole('searchbox', { name: en['my.search'] }));
    expect(within(search).getByRole('group', { name: en['my.statusFilter'] })).toBeTruthy();
    expect(within(search).getByRole('combobox', { name: en['my.tagFilter'] })).toBeTruthy();
    expect(within(search).getByRole('button', { name: 'Select all in view' })).toBeTruthy();
    expect(within(search).getByRole('button', { name: 'Share by tags' })).toBeTruthy();
    const close = within(search).getByRole('button', { name: 'Close search bar' });
    // The close button is the bar's last control, pushed to the far end.
    expect(search.lastElementChild).toBe(close);
    expect(close.className).toMatch(/ms-auto/);
    expect(close.className).toMatch(/min-h-11 min-w-11/);
    expect(search.className).toMatch(/rounded-e-2xl/);
    expect(wrap().hasAttribute('inert')).toBe(false);
    expect(wrap().className).toMatch(/grid-rows-\[1fr\]/);
    expect(wrap().className).toMatch(/motion-reduce:transition-none/);
  });

  it('× or Escape tucks it back and the tab returns (with focus); a dot and its name say when filters are on', () => {
    show();
    fireEvent.click(tab()!);
    fireEvent.click(screen.getByRole('button', { name: 'Close search bar' }));
    expect(bar()).toBeNull();
    expect(document.activeElement).toBe(tab());
    expect(document.querySelector('[data-filters-dot]')).toBeNull();
    fireEvent.click(tab()!);
    fireEvent.change(screen.getByRole('searchbox', { name: en['my.search'] }), { target: { value: 'wedding' } });
    fireEvent.keyDown(bar()!, { key: 'Escape' });
    expect(bar()).toBeNull();
    expect(screen.getByRole('button', { name: 'Open search bar (filters are on)' })).toBe(tab());
    expect(document.querySelector('[data-filters-dot]')).not.toBeNull();
    // The filter still applies while the bar is tucked away.
    expect(screen.getAllByRole('article').map((a) => within(a).getByRole('heading', { level: 3 }).textContent)).toEqual(['Wedding in Bombay']);
  });

  it('respects reduced motion when scrolling up', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} }));
    show();
    fireEvent.click(tab()!);
    expect(scrolls).toHaveBeenLastCalledWith({ behavior: 'auto', block: 'start' });
    vi.unstubAllGlobals();
  });

  it('in Hebrew: "פתח שורת חיפוש", "סגור שורת חיפוש", "בחר הכל", "שתף לפי תגית"', () => {
    show({}, HE);
    fireEvent.click(screen.getByRole('button', { name: 'פתח שורת חיפוש' }));
    expect(screen.getByRole('button', { name: 'סגור שורת חיפוש' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'בחר הכל' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'שתף לפי תגית' })).toBeTruthy();
  });
});

describe('the header flow above the items', () => {
  it('"Your items" and its count sit together on one row, with the search bar directly above them and the gap halved', () => {
    const { container } = show();
    const header = container.querySelector('[data-items-header]') as HTMLElement;
    expect(header.className).toMatch(/\bflex\b/);
    expect(header.className).toMatch(/items-baseline/);
    expect(header.className).toMatch(/gap-x-3/);
    expect(header.className).not.toMatch(/justify-between/);
    expect(within(header).getByRole('heading', { level: 2, name: 'Your items' })).toBeTruthy();
    expect(within(header).getByRole('status').textContent).toBe('Showing 3 of 3');
    // Banner → (search bar) → "Your items": the bar comes first in the section.
    const section = header.closest('section')!;
    expect(section.className).toMatch(/\bmt-5\b/);
    expect(wrap().compareDocumentPosition(header) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Upload row first, then the (collapsed) search bar, then "Your items".
    const upload = section.querySelector('[data-upload-row]')!;
    expect(section.firstElementChild).toBe(upload);
    expect(upload.compareDocumentPosition(wrap()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('closed: "Your items" rises to share the upload row (sm+), narrow and at the start; open: it glides below the bar — one 500 ms decelerating motion', () => {
    show();
    const header = document.querySelector('[data-items-header]') as HTMLElement;
    const upload = document.querySelector('[data-upload-row]') as HTMLElement;
    expect(upload.className).toMatch(/justify-end/);
    expect(header.getAttribute('data-search')).toBe('closed');
    expect(header.className).toMatch(/sm:-mt-11/);
    expect(header.className).toMatch(/sm:w-fit/); // never covers the buttons beside it
    expect(header.className).toMatch(/min-h-11/);
    fireEvent.click(tab()!);
    expect(header.getAttribute('data-search')).toBe('open');
    expect(header.className).not.toMatch(/sm:-mt-11/);
    expect(header.className).toMatch(/\bmt-0\b/);
    for (const element of [header, wrap()]) {
      expect(element.className).toMatch(/duration-500/);
      expect(element.className).toMatch(/ease-\[cubic-bezier\(0\.22,1,0\.36,1\)\]/);
      expect(element.className).toMatch(/motion-reduce:transition-none/);
    }
    expect(wrap().className).toMatch(/transition-\[grid-template-rows,opacity,translate\]/);
    expect(wrap().className).toMatch(/translate-y-0/);
    fireEvent.click(screen.getByRole('button', { name: 'Close search bar' }));
    expect(wrap().className).toMatch(/-translate-y-2/);
    expect(header.className).toMatch(/sm:-mt-11/);
  });

  it('"Upload item" for everyone, a saffron CTA to /upload; "Collection upload" only for whoever may use it', () => {
    show();
    const group = screen.getByRole('group', { name: 'Add to the archive' });
    const upload = within(group).getByRole('link', { name: 'Upload item' });
    expect(upload.getAttribute('href')).toBe('/upload');
    expect(upload.className).toMatch(/rd-cta/);
    expect(upload.className).toMatch(/min-h-11/);
    expect(within(group).queryByRole('link', { name: 'Collection upload' })).toBeNull();
    cleanup();
    render(<MessagesProvider catalogue={en as Record<string, string>}><MySpace items={ITEMS} sharing={sharing()} collectionUpload /></MessagesProvider>);
    const pair = screen.getByRole('group', { name: 'Add to the archive' });
    const collection = within(pair).getByRole('link', { name: 'Collection upload' });
    expect(collection.getAttribute('href')).toBe('/archive-upload');
    expect(collection.className).toMatch(/min-h-11/);
    expect(collection.className).toMatch(/border-\[var\(--rd-indigo\)\]/);
    expect(within(pair).getAllByRole('link').map((a) => a.textContent)).toEqual(['Upload item', 'Collection upload']);
  });

  it('in Hebrew: "העלאת פריט" and "העלאת אוסף"', () => {
    render(<MessagesProvider catalogue={HE}><MySpace items={ITEMS} sharing={sharing()} collectionUpload /></MessagesProvider>);
    expect(screen.getByRole('link', { name: 'העלאת פריט' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'העלאת אוסף' })).toBeTruthy();
  });

  it('the open bar is one compact row: the search says what it is inside the box, the tag select by its first option; labels stay for screen readers', () => {
    show();
    fireEvent.click(tab()!);
    const search = bar()!;
    expect(search.className).toMatch(/items-center/);
    expect(search.className).toMatch(/xl:flex-nowrap/);
    const input = within(search).getByRole('searchbox', { name: 'Search your items' }) as HTMLInputElement;
    expect(input.placeholder).toBe('Search your items');
    const select = within(search).getByRole('combobox', { name: 'Tag' }) as HTMLSelectElement;
    expect(select.options[0].textContent).toBe('All tags');
    for (const label of search.querySelectorAll('label[for]')) expect(label.className).toMatch(/\bsr-only\b/);
  });

  it('in Hebrew: "חיפוש בפריטים שלך" inside the box, "כל התגיות" first in the select, no visible "תגית"', () => {
    show({}, HE);
    fireEvent.click(tab()!);
    const search = bar()!;
    expect((within(search).getByRole('searchbox', { name: 'חיפוש בפריטים שלך' }) as HTMLInputElement).placeholder).toBe('חיפוש בפריטים שלך');
    const select = within(search).getByRole('combobox', { name: 'תגית' }) as HTMLSelectElement;
    expect(select.options[0].textContent).toBe('כל התגיות');
    expect(search.querySelector('label[for="' + select.id + '"]')!.className).toMatch(/\bsr-only\b/);
  });

  it('the magnifier opens on click only: hovering neither opens the bar nor scrolls the page', () => {
    show();
    const button = tab()!;
    fireEvent.pointerEnter(button, { pointerType: 'mouse' });
    fireEvent.pointerOver(button, { pointerType: 'mouse' });
    fireEvent.mouseEnter(button);
    fireEvent.mouseOver(button);
    expect(bar()).toBeNull();
    expect(scrolls).not.toHaveBeenCalled();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.getAttribute('aria-controls')).toBe(wrap().id);
    fireEvent.click(button);
    expect(bar()).not.toBeNull();
    expect(scrolls).toHaveBeenCalledTimes(1);
  });
});

describe('searching in every stored language', () => {
  it('typing Hebrew finds an item titled in English (by its Hebrew translation), and English finds one titled in Hebrew', () => {
    const items = [
      mine({ id: 'en', title: 'Silver Hanukkah lamp', searchText: ['חנוכייה מכסף'] }),
      mine({ id: 'he', title: 'מכתב מסבתא', searchText: ['A letter from grandmother'] }),
    ];
    render(<MessagesProvider catalogue={HE}><MySpace items={items} sharing={sharing()} /></MessagesProvider>);
    fireEvent.click(tab()!);
    const box = screen.getByRole('searchbox', { name: 'חיפוש בפריטים שלך' });
    const titles = () => screen.getAllByRole('article').map((a) => within(a).getByRole('heading', { level: 3 }).textContent);
    fireEvent.change(box, { target: { value: 'חנוכייה' } });
    expect(titles()).toEqual(['Silver Hanukkah lamp']);
    fireEvent.change(box, { target: { value: 'grandmother' } });
    expect(titles()).toEqual(['מכתב מסבתא']);
  });
});

describe('the selection frame and its jump tab', () => {
  it('below the list, its own scroll, kept across searches; the far-edge tab shows the count and jumps there', () => {
    show();
    expect(document.querySelector('[data-selection-tab]')).toBeNull();
    fireEvent.click(tab()!);
    fireEvent.change(screen.getByRole('searchbox', { name: en['my.search'] }), { target: { value: 'wedding' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select to share: Wedding in Bombay' }));
    fireEvent.change(screen.getByRole('searchbox', { name: en['my.search'] }), { target: { value: 'door' } });
    fireEvent.click(screen.getByRole('button', { name: 'Select all in view' }));

    const frame = document.querySelector('[data-share-basket]') as HTMLElement;
    const list = document.querySelector('ul.grid') as HTMLElement;
    expect(list.compareDocumentPosition(frame) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(frame).getByText('Wedding in Bombay')).toBeTruthy();
    expect(within(frame).getByText('Synagogue door')).toBeTruthy();
    const scroller = within(frame).getByRole('region', { name: 'Selected items' });
    expect(scroller.className).toMatch(/overflow-y-auto/);
    expect(within(frame).getByRole('button', { name: 'Share selected (2)' }).className).toMatch(/rd-cta/);

    const jump = screen.getByRole('button', { name: 'Go to your selection (2 selected)' });
    expect(jump.className).toMatch(/min-h-11 min-w-11/);
    expect(jump.parentElement!.className).toMatch(/\bfixed\b.*\bend-0\b|\bend-0\b.*\bfixed\b/);
    expect(jump.textContent).toContain('2');
    scrolls.mockClear();
    fireEvent.click(jump);
    expect(scrolls).toHaveBeenCalled();
    expect(document.activeElement).toBe(within(frame).getByRole('heading', { level: 3 }));

    fireEvent.click(within(frame).getByRole('button', { name: 'Clear selection' }));
    expect(document.querySelector('[data-selection-tab]')).toBeNull();
  });
});

describe('My shared links cards', () => {
  const previews = (n: number): SharePreview[] => Array.from({ length: n }, (_, i) => ({ kind: i === 2 ? 'audio' : 'image', thumb: i === 2 ? null : `/api/files/f${i}?thumb` }));
  const showLinks = (links: MyShareLink[]) => render(<MySharedLinks links={links} available onRevoked={vi.fn()} onRenewed={vi.fn()} onDeleted={vi.fn()} />);

  it('an active link: one header row, then up to four overlapping, progressively darker items and an open envelope fifth', () => {
    const { container } = showLinks([link({ previews: previews(4) })]);
    const card = container.querySelector('[data-link-card="active"]')!;
    const header = card.querySelector('[data-link-header]')!;
    expect(within(header as HTMLElement).getByRole('heading', { name: 'For the cousins' })).toBeTruthy();
    expect(header.textContent).toContain('6 selected items');
    expect(header.textContent).toContain('Created 20 Dec 2026');
    expect(header.textContent).toContain('Active');
    for (const name of ['Copy link: For the cousins', 'Remove link: For the cousins']) expect(within(header as HTMLElement).getByRole('button', { name })).toBeTruthy();
    expect(within(header as HTMLElement).getByRole('link', { name: /Open preview: For the cousins/ })).toBeTruthy();
    expect(header.className).toMatch(/lg:flex-nowrap/);

    const strip = card.querySelector('[data-preview-strip]')!;
    const tiles = [...strip.querySelectorAll('[data-preview-tile]')] as HTMLElement[];
    expect(tiles).toHaveLength(4);
    expect(tiles.map((tile) => Number(tile.style.zIndex))).toEqual([10, 9, 8, 7]);
    const shade = tiles.map((tile) => Number((tile.querySelector('span[aria-hidden]') as HTMLElement | null)?.style.opacity ?? 0));
    expect(shade).toEqual([...shade].sort((a, b) => a - b));
    expect(shade[0]).toBe(0);
    expect(shade[3]).toBeGreaterThan(shade[1]);
    expect(tiles.slice(1).every((tile) => /-ms-8/.test(tile.className))).toBe(true);
    expect(strip.querySelectorAll('img')).toHaveLength(3);
    expect(tiles[2].querySelector('img')).toBeNull(); // audio: a file card
    expect(strip.lastElementChild!.querySelector('[data-envelope]')).not.toBeNull();
    expect(card.querySelector('span.h-px')!.className).toMatch(/bg-\[#C59B27\]/);
  });

  it('fewer photos: the envelope sits right behind the last; none: just the envelope', () => {
    const { container } = showLinks([link({ id: 'a', previews: previews(1) }), link({ id: 'b', title: 'Empty', previews: [] })]);
    const [one, none] = [...container.querySelectorAll('[data-preview-strip]')];
    expect(one.querySelectorAll('[data-preview-tile]')).toHaveLength(1);
    expect(one.querySelectorAll('[data-envelope]')).toHaveLength(1);
    expect(none.querySelectorAll('[data-preview-tile]')).toHaveLength(0);
    expect(none.querySelectorAll('[data-envelope]')).toHaveLength(1);
  });

  it('a revoked link renders no picture at all — even if previews were somehow present', () => {
    const { container } = showLinks([link({ revokedAt: '2026-12-22T00:00:00Z', previews: previews(4) })]);
    const card = container.querySelector('[data-link-card="revoked"]')!;
    expect(card.querySelectorAll('img, [data-preview-tile], [data-envelope], [data-preview-strip]')).toHaveLength(0);
    expect(card.textContent).toContain('Revoked');
  });
});

describe('withPreviews (server)', () => {
  const file = (id: string, itemId: string, mime = 'image/jpeg', preview: string | null = null) => ({ id, item_id: itemId, mime_type: mime, position: 0, preview_path: preview, storage_path: `items/${id}` });
  const item = (id: string, over: Record<string, unknown> = {}) => ({
    id, status: 'accepted', access: 'public', category: 'documents', deleted_at: null, uploaded_by: ME, attributed_user_id: null,
    title: id, period: null, origin_place: null, keywords: ['Wedding'], contributor_keywords: [], created_at: `2026-12-0${id.length % 9 + 1}`, ...over,
  });
  const owner = { id: ME, role: 'pending', sharing_blocked: false, unapproved_sharing_mode: 'disabled', unapproved_sharing_expires_at: null };
  beforeEach(() => {
    db.inCalls = [];
    db.tables = {
      items: [item('i1'), item('i2'), item('i3'), item('i4'), item('i5'), item('pend', { status: 'pending', category: null }), item('gone', { attributed_user_id: OTHER }), item('pdf')],
      item_files: [file('f1', 'i1'), file('f2', 'i2'), file('f3', 'i3', 'audio/mpeg'), file('f4', 'i4'), file('f5', 'i5'), file('fp', 'pend'), file('fg', 'gone'), file('fpdf', 'pdf', 'application/pdf', 'r/p.webp')],
      share_link_items: [
        ...['pend', 'gone', 'i1', 'i2', 'i3', 'i4', 'i5'].map((id, sort) => ({ share_link_id: 'sel', item_id: id, sort_order: sort })),
        { share_link_id: 'old', item_id: 'i1', sort_order: 0 },
        { share_link_id: 'one', item_id: 'pdf', sort_order: 0 },
      ],
    };
  });

  it('active links: at most four, only what the link shows now; thumbnails through the owner’s /api/files; revoked: [] and never read', async () => {
    const [sel, old, one] = await withPreviews([
      link({ id: 'sel' }), link({ id: 'old', revokedAt: '2026-12-22T00:00:00Z' }), link({ id: 'one', mode: 'single', itemCount: 1 }),
    ], owner as never);
    expect(sel.previews).toEqual([
      { kind: 'image', thumb: '/api/files/f1?thumb' }, { kind: 'image', thumb: '/api/files/f2?thumb' },
      { kind: 'audio', thumb: null }, { kind: 'image', thumb: '/api/files/f4?thumb' },
    ]);
    expect(old.previews).toEqual([]);
    expect(one.previews).toEqual([{ kind: 'pdf', thumb: '/api/files/fpdf?rendition&thumb' }]);
    // The revoked link's items were never even asked for.
    const asked = db.inCalls.filter((call) => call.table === 'share_link_items').flatMap((call) => call.values);
    expect(asked).not.toContain('old');
  });

  it('a pending item appears only with the permission (files only, in its place); a reassigned item never', async () => {
    const [sel] = await withPreviews([link({ id: 'sel' })], { ...owner, unapproved_sharing_mode: 'permanent' } as never);
    expect(sel.previews[0]).toEqual({ kind: 'image', thumb: '/api/files/fp?thumb' });
    expect(JSON.stringify(sel.previews)).not.toContain('fg');
  });

  it('a tags link previews the owner’s matching items; a blocked owner’s links preview nothing', async () => {
    const [tags] = await withPreviews([link({ id: 'tags', mode: 'tags', tagFilters: ['wedding'], itemCount: null })], owner as never);
    expect(tags.previews).toHaveLength(4);
    const [blocked] = await withPreviews([link({ id: 'sel' })], { ...owner, sharing_blocked: true } as never);
    expect(blocked.previews).toEqual([]);
  });
});
