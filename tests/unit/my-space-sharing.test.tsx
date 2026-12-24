import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessagesProvider } from '@/lib/i18n/provider';
import { en } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import type { MyItem } from '@/lib/items/queries';
import type { MyShareLink, MySharing } from '@/lib/sharing/client';
import { resolveShare, type ShareSourceItem } from '@/lib/sharing/engine';
import { previewTagMatch } from '@/lib/sharing/preview';
import type { ItemFile } from '@/lib/types';

/**
 * Family sharing inside My Space (PR 4 of 4): one item, a basket kept across
 * filters, tags with a live count, the permission states, and "My shared
 * links" — all over PR #35's /api/my-shares, with fetch standing in.
 */

const HE = { ...en, ...(he as Record<string, string>) } as Record<string, string>;
const ME = '0aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TOKEN = 'k'.repeat(43);
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => '/my-space' }));
vi.mock('@/components/file-preview', () => ({ FilePreview: ({ file, alt }: { file: ItemFile | null; alt: string }) => <span data-file={file?.id ?? ''} data-alt={alt} /> }));

const { MySpace } = await import('@/components/my-space/my-space');

const mine = (over: Partial<MyItem>): MyItem => ({
  id: 'x', title: 'X', status: 'accepted', access: 'public', category: 'documents', keywords: [], contributor_keywords: [], period: null,
  origin_place: null, community: null, contributor_description: null, created_at: '2026-12-01', reviewed_at: null,
  uploaded_by: ME, attributed_user_id: null, contributor_delete_requested: false, contributor_delete_note: null,
  contributor_delete_requested_at: null, file: null, uploadedForYou: false, ...over,
});
const ITEMS = [
  mine({ id: 'a1', title: 'Wedding in Bombay', keywords: ['Wedding', 'Bombay'] }),
  mine({ id: 'a2', title: 'Wedding in Cochin', keywords: ['wedding'] }),
  mine({ id: 'a3', title: 'Synagogue door', keywords: ['Synagogue'] }),
  mine({ id: 'p1', title: 'Grandmother letter', status: 'pending', category: null, contributor_keywords: ['Wedding'] }),
  mine({ id: 'r1', title: 'Private photo', access: 'restricted', keywords: ['Wedding'] }),
  mine({ id: 'd1', title: 'Declined scan', status: 'rejected', category: null }),
];
const sharing = (over: Partial<MySharing> = {}): MySharing => ({
  available: true, canShare: true, sharingBlocked: false, canShareUnapproved: false,
  unapprovedSharingMode: 'disabled', unapprovedSharingExpiresAt: null, links: [], ...over,
});
const link = (over: Partial<MyShareLink>): MyShareLink => ({
  id: 'l1', title: 'For the cousins', mode: 'single', tagFilters: [], tagMatchMode: 'and', itemCount: 1,
  createdAt: '2026-12-20T10:00:00Z', revokedAt: null, path: `/share/${TOKEN}`, previews: [], ...over,
});

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const writeText = vi.fn(async () => undefined);
const created = (over: Partial<MyShareLink>) => new Response(JSON.stringify({ ok: true, data: link({ id: 'new', createdAt: '2026-12-24T09:00:00Z', ...over }) }), { status: 201 });
const sent = (index = -1) => JSON.parse(fetchMock.mock.calls.at(index)![1]!.body as string);

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});
afterEach(cleanup);

/** The page as it opens, then — for these flows — with the search bar pulled out (it starts closed). */
const show = (over: Partial<MySharing> = {}, items = ITEMS, catalogue?: Record<string, string>, openSearch = true) => {
  const view = render(<MessagesProvider catalogue={catalogue ?? (en as Record<string, string>)}><MySpace items={items} sharing={sharing(over)} /></MessagesProvider>);
  const tab = document.querySelector('[data-search-tab]') as HTMLButtonElement | null;
  if (openSearch && tab) fireEvent.click(tab);
  return view;
};
const checkbox = (title: string) => screen.getByRole('checkbox', { name: `Select to share: ${title}` }) as HTMLInputElement;
const setTagFilter = (value: string) => fireEvent.change(screen.getByLabelText(en['my.tagFilter']), { target: { value } });
const basket = () => document.querySelector('[data-share-basket]') as HTMLElement | null;

describe('A. one item', () => {
  it('Share → optional title → creates mode single → copyable URL, Open link, and it tops My shared links', async () => {
    show({ links: [link({ id: 'old', title: 'Older link' })] });
    fireEvent.click(screen.getByRole('button', { name: 'Share: Wedding in Bombay' }));
    const dialog = screen.getByRole('dialog', { name: 'Share this item' });
    expect(within(dialog).getByText(en['myshare.summary.singlePublished'])).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(en['myshare.titleLabel']), { target: { value: 'Grandma’s wedding' } });
    fetchMock.mockResolvedValueOnce(created({ title: 'Grandma’s wedding' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create share link' }));
    await screen.findByRole('dialog', { name: 'Your share link is ready' });
    expect(fetchMock.mock.calls[0][0]).toBe('/api/my-shares');
    expect(sent()).toEqual({ mode: 'single', itemId: 'a1', title: 'Grandma’s wedding' });
    const url = screen.getByLabelText('Share link') as HTMLInputElement;
    expect(url.value).toBe(`${window.location.origin}/share/${TOKEN}`);
    expect(url.getAttribute('dir')).toBe('ltr');
    const open = screen.getByRole('link', { name: /^Open link\s?\(opens in a new tab\)$/ });
    expect(open.getAttribute('href')).toBe(`/share/${TOKEN}`);
    expect(open.getAttribute('target')).toBe('_blank');
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/share/${TOKEN}`));
    expect(await screen.findByText('Link copied')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    const titles = within(document.querySelector('[data-my-shared-links]') as HTMLElement).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(titles).toEqual(['Grandma’s wedding', 'Older link']);
  });

  it('a server refusal is announced in the dialog', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Share: Synagogue door' }));
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: { message: 'Sharing has been turned off for your account.' } }), { status: 403 }));
    fireEvent.click(screen.getByRole('button', { name: 'Create share link' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Sharing has been turned off for your account.');
  });
});

describe('B. the basket, kept across filters', () => {
  it('select under one filter, Select all in view under another, keep the first, remove one, share the rest as a selection', async () => {
    show();
    expect(basket()).toBeNull();
    setTagFilter('Bombay');
    fireEvent.click(checkbox('Wedding in Bombay'));
    expect(within(basket()!).getByRole('heading').textContent).toContain('1 selected');

    setTagFilter('Synagogue');
    expect(screen.queryByRole('checkbox', { name: /Wedding in Bombay/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Select all in view' }));
    expect(screen.getByRole('button', { name: 'Deselect all in view' })).toBeTruthy();

    setTagFilter('wedding');
    fireEvent.click(screen.getByRole('button', { name: 'Select all in view' }));
    const panel = basket()!;
    expect(within(panel).getByRole('heading').textContent).toContain('3 selected');
    // From the first filter, still there; the pending and private items were never selectable.
    expect(within(panel).getByText('Wedding in Bombay')).toBeTruthy();
    expect(within(panel).queryByText('Grandmother letter')).toBeNull();
    expect(within(panel).queryByText('Private photo')).toBeNull();

    fireEvent.click(within(panel).getByRole('button', { name: 'Remove Wedding in Cochin from selection' }));
    expect(within(panel).getByRole('heading').textContent).toContain('2 selected');
    expect(document.querySelector('[aria-live="polite"].sr-only')!.textContent).toBe('Removed Wedding in Cochin. 2 selected.');

    fireEvent.click(within(panel).getByRole('button', { name: 'Share selected (2)' }));
    const dialog = screen.getByRole('dialog', { name: 'Share 2 selected items' });
    expect(within(dialog).getByText('2 with their full archive record, 0 as files-only previews.')).toBeTruthy();
    fetchMock.mockResolvedValueOnce(created({ mode: 'selection', itemCount: 2, title: null }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create share link' }));
    await screen.findByRole('dialog', { name: 'Your share link is ready' });
    expect(sent()).toEqual({ mode: 'selection', itemIds: ['a1', 'a3'] });
    fireEvent.click(screen.getByRole('button', { name: 'Done — clear selection' }));
    expect(basket()).toBeNull();
    expect(screen.getByRole('heading', { name: '2 shared items' })).toBeTruthy();
  });

  it('"Keep selection" keeps it; "Clear selection" empties it; the list scrolls inside a named, focusable region', async () => {
    show();
    fireEvent.click(checkbox('Synagogue door'));
    const scroller = within(basket()!).getByRole('region', { name: 'Selected items' });
    expect(scroller.getAttribute('tabindex')).toBe('0');
    expect(scroller.className).toMatch(/max-h-72/);
    expect(scroller.className).toMatch(/overflow-y-auto/);
    fireEvent.click(within(basket()!).getByRole('button', { name: 'Share selected (1)' }));
    fetchMock.mockResolvedValueOnce(created({ mode: 'selection', itemCount: 1 }));
    fireEvent.click(screen.getByRole('button', { name: 'Create share link' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Keep selection' }));
    expect(basket()).not.toBeNull();
    fireEvent.click(within(basket()!).getByRole('button', { name: 'Clear selection' }));
    expect(basket()).toBeNull();
  });

  it('respects the 200-item cap and says so', () => {
    const many = Array.from({ length: 205 }, (_, i) => mine({ id: `m${i}`, title: `Photo ${i}` }));
    show({}, many);
    fireEvent.click(screen.getByRole('button', { name: 'Select all in view' }));
    expect(within(basket()!).getByRole('heading').textContent).toContain('200 selected');
    expect(within(basket()!).getByText('One link can hold up to 200 items.')).toBeTruthy();
    expect(document.querySelector('[aria-live="polite"].sr-only')!.textContent).toBe('One link can hold up to 200 items; 5 were not added.');
    fireEvent.click(checkbox('Photo 204'));
    expect(within(basket()!).getByRole('heading').textContent).toContain('200 selected');
  });
});

describe('C. share by tags', () => {
  const openTags = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Share by tags' }));
    return screen.getByRole('dialog', { name: 'Share by tags' });
  };
  const status = (dialog: HTMLElement) => within(dialog).getByRole('status').textContent;

  it('AND by default with no switch for one tag; the switch appears at two; counts follow AND and OR exactly; submits mode tags', async () => {
    show();
    const dialog = openTags();
    expect(status(dialog)).toBe(en['myshare.tags.chooseHint']);
    // Only tags that can find a shareable item: the private item's and pending suggestions are not offered.
    expect(within(dialog).getAllByRole('checkbox').map((box) => box.parentElement!.textContent)).toEqual(['Bombay', 'Synagogue', 'Wedding']);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Wedding' }));
    expect(status(dialog)).toBe('Matches 2 approved items.');
    expect(within(dialog).queryByRole('group', { name: 'Advanced matching' })).toBeNull();

    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Bombay' }));
    const matching = within(dialog).getByRole('group', { name: 'Advanced matching' });
    expect((within(matching).getByRole('radio', { name: 'Items matching all selected tags' }) as HTMLInputElement).checked).toBe(true);
    expect(status(dialog)).toBe('Matches 1 approved items.');
    fireEvent.click(within(matching).getByRole('radio', { name: 'Items matching any selected tag' }));
    expect(status(dialog)).toBe('Matches 2 approved items.');
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Synagogue' }));
    expect(status(dialog)).toBe('Matches 3 approved items.');
    fireEvent.click(within(matching).getByRole('radio', { name: 'Items matching all selected tags' }));
    expect(status(dialog)).toBe(en['myshare.tags.none']);

    fireEvent.click(within(matching).getByRole('radio', { name: 'Items matching any selected tag' }));
    fireEvent.change(within(dialog).getByLabelText(en['myshare.titleLabel']), { target: { value: 'Family events' } });
    fetchMock.mockResolvedValueOnce(created({ mode: 'tags', tagFilters: ['Wedding', 'Bombay', 'Synagogue'], tagMatchMode: 'or', itemCount: null, title: 'Family events' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create share link' }));
    await screen.findByRole('dialog', { name: 'Your share link is ready' });
    expect(sent()).toEqual({ mode: 'tags', tagFilters: ['Wedding', 'Bombay', 'Synagogue'], tagMatchMode: 'or', title: 'Family events' });
  });

  it('one tag left after choosing two goes back to AND; no tag cannot be submitted', async () => {
    show();
    const dialog = openTags();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create share link' }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe(en['myshare.tags.needOne']);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Wedding' }));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Synagogue' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Items matching any selected tag' }));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Synagogue' }));
    fetchMock.mockResolvedValueOnce(created({ mode: 'tags' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create share link' }));
    await screen.findByRole('dialog', { name: 'Your share link is ready' });
    expect(sent()).toMatchObject({ tagFilters: ['Wedding'], tagMatchMode: 'and' });
  });

  it('the active tag filter is chosen already; with the permission, pending items count as files only', () => {
    show({ canShareUnapproved: true, unapprovedSharingMode: 'permanent' });
    setTagFilter('wedding');
    const dialog = openTags();
    expect((within(dialog).getByRole('checkbox', { name: 'Wedding' }) as HTMLInputElement).checked).toBe(true);
    expect(status(dialog)).toBe('Matches 2 approved items + 1 pending files-only items.');
  });

  it('the live count is what the server would resolve, for AND and OR, with and without the permission', () => {
    const owner = { id: ME, role: 'pending', sharing_blocked: false, unapproved_sharing_mode: 'disabled', unapproved_sharing_expires_at: null };
    const source = ITEMS.map((item): ShareSourceItem => ({ ...item, deleted_at: null, files: [] }));
    for (const permanent of [false, true]) {
      const profile = { ...owner, unapproved_sharing_mode: permanent ? 'permanent' : 'disabled' };
      for (const filters of [['wedding'], ['Wedding', 'bombay'], ['Synagogue', 'Wedding'], ['nothing']]) {
        for (const mode of ['and', 'or'] as const) {
          const served = resolveShare({ id: 'l', owner_id: ME, title: null, mode: 'tags', tag_filters: filters, tag_match_mode: mode, revoked_at: null }, profile, source, new Date())!;
          const preview = previewTagMatch(ITEMS, filters, mode, permanent);
          expect(preview.published).toBe(served.entries.filter((e) => e.kind === 'published').length);
          expect(preview.filesOnly).toBe(served.entries.filter((e) => e.kind === 'files-only').length);
        }
      }
    }
  });
});

describe('permission states', () => {
  it('blocked: a calm notice, no way to share — and My Space works as before', () => {
    show({ canShare: false, sharingBlocked: true });
    expect(screen.getByText(en['myshare.blocked.title'])).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Share/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Select all in view' })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit or request deletion: Grandmother letter' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /View in the archive: Wedding in Bombay/ })).toBeTruthy();
  });

  it('default: approved items selectable; pending ones disabled with "Available to share once approved"; no files-only note', () => {
    show();
    expect(checkbox('Wedding in Bombay').disabled).toBe(false);
    const pending = checkbox('Grandmother letter');
    expect(pending.disabled).toBe(true);
    expect(document.getElementById(pending.getAttribute('aria-describedby')!)!.textContent).toBe('Available to share once approved');
    expect(screen.queryByRole('button', { name: 'Share: Grandmother letter' })).toBeNull();
    const privateBox = checkbox('Private photo');
    expect(privateBox.disabled).toBe(true);
    expect(document.getElementById(privateBox.getAttribute('aria-describedby')!)!.textContent).toBe(en['myshare.hint.private']);
    expect(screen.queryByRole('checkbox', { name: /Declined scan/ })).toBeNull();
    expect(document.querySelector('[data-files-only-note]')).toBeNull();
  });

  it('temporary permission: pending items selectable, files-only reminder with the end date; their dialog says files only', () => {
    show({ canShareUnapproved: true, unapprovedSharingMode: 'temporary', unapprovedSharingExpiresAt: '2027-01-15T00:00:00Z' });
    expect(checkbox('Grandmother letter').disabled).toBe(false);
    const note = document.querySelector('[data-files-only-note]')!;
    expect(note.textContent).toContain(en['myshare.permission.note']);
    expect(note.textContent).toContain('This permission lasts until 15 Jan 2027.');
    fireEvent.click(screen.getByRole('button', { name: 'Share: Grandmother letter' }));
    expect(screen.getByText(en['myshare.summary.singleFilesOnly'])).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(checkbox('Grandmother letter'));
    expect(within(basket()!).getByText('Files only')).toBeTruthy();
  });

  it('permanent permission: the reminder, with no end date', () => {
    show({ canShareUnapproved: true, unapprovedSharingMode: 'permanent' });
    const note = document.querySelector('[data-files-only-note]')!;
    expect(note.textContent).toContain(en['myshare.permission.note']);
    expect(note.textContent).not.toContain('lasts until');
  });

  it('before 0053: no sharing controls, and a calm note where the links would be', () => {
    show({ available: false, canShare: false });
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText(en['myshare.unavailable'])).toBeTruthy();
  });
});

describe('My shared links', () => {
  const links = [
    link({ id: 'l1', title: null, mode: 'tags', tagFilters: ['Wedding', 'Bombay'], tagMatchMode: 'or', itemCount: null }),
    link({ id: 'l2', title: 'Old album', mode: 'selection', itemCount: 4, revokedAt: '2026-12-22T00:00:00Z', path: `/share/${'z'.repeat(43)}` }),
  ];

  it('lists each link with a fallback name, its mode (All/Any tag at two tags), date and status', () => {
    show({ links });
    const section = document.querySelector('[data-my-shared-links]') as HTMLElement;
    expect(within(section).getByRole('heading', { name: 'My shared links' })).toBeTruthy();
    expect(within(section).getByRole('heading', { name: 'Items tagged Wedding, Bombay' })).toBeTruthy();
    expect(within(section).getByText('Tags: Wedding, Bombay · Any tag')).toBeTruthy();
    expect(within(section).getByText('Active')).toBeTruthy();
    expect(within(section).getByText('Revoked')).toBeTruthy();
    expect(within(section).getAllByText(/Created 20 Dec 2026/)).toHaveLength(2);
    expect(within(section).getByText(/revoked 22 Dec 2026/)).toBeTruthy();
    // A deactivated link cannot be copied or opened; it can be renewed or deleted for good.
    expect(within(section).queryByRole('button', { name: 'Copy link: Old album' })).toBeNull();
    expect(within(section).getByRole('button', { name: 'Renew link: Old album' })).toBeTruthy();
    expect(within(section).getByRole('button', { name: 'Delete permanently: Old album' })).toBeTruthy();
  });

  it('copy (visible and announced), open preview in a new tab, and Remove → Deactivate — kept in the list, renewable, updated at once', async () => {
    show({ links });
    const name = 'Items tagged Wedding, Bombay';
    fireEvent.click(screen.getByRole('button', { name: `Copy link: ${name}` }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/share/${TOKEN}`));
    expect(await screen.findByText('Link copied')).toBeTruthy();
    expect(screen.getByText(`Link copied: ${name}`)).toBeTruthy();
    const preview = screen.getByRole('link', { name: `Open preview: ${name} (opens in a new tab)` });
    expect(preview.getAttribute('href')).toBe(`/share/${TOKEN}`);
    expect(preview.getAttribute('target')).toBe('_blank');
    expect(preview.getAttribute('rel')).toContain('noopener');

    fireEvent.click(screen.getByRole('button', { name: `Remove link: ${name}` }));
    const confirm = screen.getByRole('alertdialog', { name: 'Remove this link?' });
    const choices = within(confirm).getByRole('group', { name: 'How to remove the link' });
    const [deactivate, forever] = within(choices).getAllByRole('button');
    expect(deactivate).toHaveAccessibleName('Deactivate (keep in the list, renewable)');
    expect(deactivate).toHaveAccessibleDescription(en['myshare.links.deactivateHint']);
    expect(forever).toHaveAccessibleName('Delete permanently');
    expect(forever).toHaveAccessibleDescription(en['myshare.links.deleteHint']);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: { revoked: true } }), { status: 200 }));
    fireEvent.click(deactivate);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fetchMock).toHaveBeenCalledWith('/api/my-shares/l1', expect.objectContaining({ method: 'DELETE' }));
    expect(fetchMock.mock.calls[0][0]).not.toContain('permanent');
    expect(screen.getAllByText('Revoked')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: `Remove link: ${name}` })).toBeNull();
    expect(screen.getByRole('button', { name: `Renew link: ${name}` })).toBeTruthy();
    expect(document.querySelector('[data-link-card="revoked"] [data-preview-strip]')).toBeNull();
    expect(screen.getByText(`Deactivated: ${name}. You can renew it from the list.`)).toBeTruthy();
  });

  it('Remove → Delete permanently: the link leaves the list at once', async () => {
    show({ links });
    const name = 'Items tagged Wedding, Bombay';
    fireEvent.click(screen.getByRole('button', { name: `Remove link: ${name}` }));
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: { deleted: true } }), { status: 200 }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete permanently' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fetchMock).toHaveBeenCalledWith('/api/my-shares/l1?permanent=true', expect.objectContaining({ method: 'DELETE' }));
    expect(screen.queryByRole('heading', { name })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Old album' })).toBeTruthy();
    expect(screen.getByText(`Deleted permanently: ${name}`)).toBeTruthy();
  });

  it('a deactivated link: Renew brings it back with its pictures; Delete permanently asks once, then it is gone', async () => {
    show({ links });
    const renewed = { ...links[1], revokedAt: null, previews: [{ kind: 'image', thumb: '/api/files/f1?thumb' }] };
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: renewed }), { status: 200 }));
    fireEvent.click(screen.getByRole('button', { name: 'Renew link: Old album' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copy link: Old album' })).toBeTruthy());
    expect(fetchMock).toHaveBeenLastCalledWith('/api/my-shares/l2', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ action: 'renew' }) }));
    expect(screen.queryAllByText('Revoked')).toHaveLength(0);
    expect(document.querySelectorAll('[data-link-card="active"] [data-preview-strip] img')).toHaveLength(1);
    expect(screen.getByText('Renewed: Old album. The link works again at the same address.')).toBeTruthy();

    // Deactivate it again, then delete it from its card.
    fireEvent.click(screen.getByRole('button', { name: 'Remove link: Old album' }));
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: { revoked: true } }), { status: 200 }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Deactivate (keep in the list, renewable)' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete permanently: Old album' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Delete permanently: Old album' }));
    const confirm = screen.getByRole('alertdialog', { name: 'Delete this link permanently?' });
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: { deleted: true } }), { status: 200 }));
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete permanently' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Old album' })).toBeNull());
    expect(fetchMock).toHaveBeenLastCalledWith('/api/my-shares/l2?permanent=true', expect.objectContaining({ method: 'DELETE' }));
  });

  it('a blocked account sees no Renew; a refused renewal is announced on its card; Escape closes the dialog', async () => {
    show({ links, canShare: false, sharingBlocked: true });
    expect(screen.queryByRole('button', { name: 'Renew link: Old album' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete permanently: Old album' })).toBeTruthy();
    cleanup();
    show({ links });
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: { message: en['share.err.blocked'] } }), { status: 403 }));
    fireEvent.click(screen.getByRole('button', { name: 'Renew link: Old album' }));
    expect((await screen.findByRole('alert')).textContent).toBe(en['share.err.blocked']);
    expect(screen.getAllByText('Revoked')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Remove link: Items tagged Wedding, Bombay' }));
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('in Hebrew: "הסר קישור", "הסרה חלקית (ביטול זמני)", "מחיקה לצמיתות", "חדש קישור", "מחק לצמיתות"', () => {
    show({ links }, ITEMS, HE, false);
    fireEvent.click(screen.getByRole('button', { name: 'הסר קישור: Items tagged Wedding, Bombay'.replace('Items tagged Wedding, Bombay', 'פריטים עם התגיות Wedding, Bombay') }));
    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByRole('button', { name: 'הסרה חלקית (ביטול זמני)' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'מחיקה לצמיתות' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'חדש קישור: Old album' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'מחק לצמיתות: Old album' })).toBeTruthy();
  });

  it('when the clipboard refuses, it says how to copy instead', async () => {
    writeText.mockRejectedValueOnce(new Error('denied'));
    show({ links });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy link: Items tagged Wedding, Bombay' })); });
    expect(screen.getByText(en['myshare.copyFailed'])).toBeTruthy();
  });
});

describe('Hebrew and accessibility', () => {
  it('reads naturally in Hebrew: Share, Select all in view, the pending hint, the basket and the links', () => {
    show({}, ITEMS, HE);
    expect(screen.getByRole('button', { name: 'בחר הכל' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'שתף לפי תגית' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'שתף: Wedding in Bombay' })).toBeTruthy();
    expect(screen.getByText('זמין לשיתוף לאחר אישור')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'בחירה לשיתוף: Synagogue door' }));
    expect(within(basket()!).getByRole('button', { name: 'שתף נבחרים (1)' })).toBeTruthy();
    expect(within(basket()!).getByRole('button', { name: 'הסרת Synagogue door מהבחירה' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'הקישורים ששיתפתי' })).toBeTruthy();
  });

  it('every new control is a real, named control of at least 44px; no outline-none; the dialog traps and closes on Escape', () => {
    const { container } = show({ links: [link({})], canShareUnapproved: true, unapprovedSharingMode: 'permanent' });
    fireEvent.click(checkbox('Synagogue door'));
    expect(container.innerHTML).not.toMatch(/outline-none/);
    for (const button of container.querySelectorAll('[data-share-basket] button, [data-my-shared-links] button')) {
      expect(button.className).toMatch(/min-h-11/);
      expect(button.textContent?.trim() || button.getAttribute('aria-label')).toBeTruthy();
    }
    const opener = screen.getByRole('button', { name: 'Share by tags' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Share by tags' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
