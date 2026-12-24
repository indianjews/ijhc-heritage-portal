import { NextRequest } from 'next/server';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessagesProvider } from '@/lib/i18n/provider';
import { en, format, type MessageKey } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import type { MyItem } from '@/lib/items/queries';
import type { ItemFile, ReviewQueueItem } from '@/lib/types';

/**
 * The screens of PR 2 of 4 (0052): My Personal Space with its filters and the
 * pending-item editor; the deletion request where experts work (queue card,
 * quick filter, bulk approval, the top of the review screen); the "From item
 * contributor" badge; and the My Space link in the header.
 */

const HE = { ...en, ...(he as Record<string, string>) } as Record<string, string>;
const ME = '0aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const m = vi.hoisted(() => ({
  profile: null as null | { id: string; role: string; email: string; full_name: string | null },
  items: [] as unknown[],
  refresh: vi.fn(),
  redirect: vi.fn((to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { to }); }),
  pathname: '/my-space',
  detail: null as null | Record<string, unknown>,
  review: vi.fn(async () => Response.json({ ok: true, data: { status: 'accepted' } })),
  code: 'en',
  uploaderWindow: false,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: m.refresh, push: vi.fn() }), usePathname: () => m.pathname, redirect: m.redirect }));
vi.mock('@/lib/supabase/server', () => ({
  getCurrentProfile: async () => m.profile,
  getCurrentVolunteer: async () => (m.profile && ['volunteer', 'admin'].includes(m.profile.role) ? m.profile : null),
}));
vi.mock('@/lib/i18n', () => ({
  getMessages: async () => {
    const catalogue = m.code === 'he' ? HE : (en as Record<string, string>);
    return { t: (k: MessageKey, v?: Record<string, string | number>) => format(catalogue[k] ?? en[k], v), language: { code: m.code } };
  },
}));
vi.mock('@/lib/items/queries', () => ({
  listMyItems: async () => m.items,
  getItemDetail: async () => m.detail,
  readReviewCandidates: async () => [],
}));
vi.mock('@/lib/upload/archive-access-server', () => ({
  getArchiveUploader: async () => (m.profile && ['volunteer', 'admin'].includes(m.profile.role) ? { profile: m.profile, access: 'expert' } : m.profile && m.uploaderWindow ? { profile: m.profile, access: 'window' } : null),
}));
vi.mock('@/lib/sharing/server', () => ({ loadMySharing: async () => ({ available: false, canShare: false, sharingBlocked: false, canShareUnapproved: false, unapprovedSharingMode: 'disabled', unapprovedSharingExpiresAt: null, links: [] }) }));
vi.mock('@/lib/items/review-handler', () => ({ reviewRecord: m.review }));
vi.mock('@/lib/vocabulary/load', () => ({ readVocabulary: async () => [] }));
vi.mock('@/lib/vocabulary/queries', () => ({ listItemFamilyIds: async () => [] }));
vi.mock('@/components/file-preview', () => ({ FilePreview: ({ file, alt }: { file: ItemFile | null; alt: string }) => <span data-file={file?.id ?? ''} data-alt={alt} /> }));

const { default: MySpacePage } = await import('@/app/my-space/page');
const { ReviewQueue } = await import('@/components/review-queue');
const { DeletionRequestBanner } = await import('@/components/deletion-request');
const { RecordFeedback } = await import('@/components/record-feedback');
const { AccountNav } = await import('@/components/site-nav');
const bulk = await import('@/app/api/items/bulk-review/route');

const t = (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars);
const mine = (over: Partial<MyItem>): MyItem => ({
  id: 'x', title: 'X', status: 'pending', access: 'public', category: null, keywords: [], contributor_keywords: [], period: null,
  origin_place: null, community: null, contributor_description: null, created_at: '2026-12-01', reviewed_at: null,
  uploaded_by: ME, attributed_user_id: null, contributor_delete_requested: false, contributor_delete_note: null,
  contributor_delete_requested_at: null, file: null, uploadedForYou: false, ...over,
});
const ITEMS = [
  mine({ id: 'regular', title: 'Wedding album', contributor_keywords: ['Wedding'] }),
  mine({ id: 'quick', title: 'Ketubah', status: 'accepted', category: 'documents', keywords: ['Marriage'] }),
  mine({ id: 'collection', title: 'Synagogue photo', status: 'accepted', uploaded_by: 'expert', attributed_user_id: ME, uploadedForYou: true, keywords: ['Synagogue'] }),
  mine({ id: 'flagged', title: 'Wrong photo', contributor_delete_requested: true, contributor_delete_note: 'Not ours' }),
];

async function showSpace(catalogue: Record<string, string> = en, role = 'pending') {
  m.profile = { id: ME, role, email: 'ruth@example.org', full_name: 'Ruth Levi' };
  m.items = ITEMS;
  return render(<MessagesProvider catalogue={catalogue}>{await MySpacePage()}</MessagesProvider>);
}

beforeEach(() => { m.profile = null; m.uploaderWindow = false; m.items = []; m.refresh.mockReset(); m.pathname = '/my-space'; m.code = 'en'; m.review.mockClear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('My Personal Space', () => {
  it('signed out → sign in', async () => {
    await expect(MySpacePage()).rejects.toMatchObject({ to: '/login?next=/my-space' });
  });

  it('the name, the counts, and every item that belongs to the person — their own and those uploaded for them', async () => {
    await showSpace();
    expect(screen.getByRole('heading', { level: 1, name: 'Ruth Levi' })).toBeInTheDocument();
    // The banner's unframed counts: Items: / Approved / Pending, the numbers beneath.
    const counts = document.querySelector('[data-banner-counts]') as HTMLTableElement;
    expect([...counts.querySelectorAll('thead td, thead th')].map((c) => c.textContent)).toEqual([t('banner.items'), t('banner.approved'), t('banner.pending')]);
    expect([...counts.querySelectorAll('tbody td')].map((c) => c.textContent)).toEqual(['', '2', '2']);
    const cards = screen.getAllByRole('article');
    expect(cards.map((c) => within(c).getByRole('heading', { level: 3 }).textContent)).toEqual(['Wedding album', 'Ketubah', 'Synagogue photo', 'Wrong photo']);
    // Uploaded for them by an expert: marked; their own: not.
    expect(within(cards[2]).getByText(t('my.forYou'))).toBeInTheDocument();
    expect(within(cards[0]).queryByText(t('my.forYou'))).toBeNull();
    // Status badges, tags, and the deletion request.
    expect(within(cards[0]).getByText(t('my.state.pending'))).toBeInTheDocument();
    expect(within(cards[1]).getByText(t('my.state.approved'))).toBeInTheDocument();
    expect(within(cards[1]).getByRole('list', { name: t('my.tags') })).toHaveTextContent('Marriage');
    expect(within(cards[3]).getByText(t('my.deleteRequested'))).toBeInTheDocument();
    // Approved → its archive page; pending → the editor.
    expect(within(cards[1]).getByRole('link', { name: `${t('my.view')}: Ketubah` })).toHaveAttribute('href', '/portal/quick');
    expect(within(cards[0]).getByRole('button', { name: `${t('my.edit')}: Wedding album` })).toHaveClass('min-h-11');
  });

  it('"Collection upload" only for whoever /archive-upload admits: experts and admins, or a pending account inside its window', async () => {
    await showSpace();
    expect(screen.getByRole('link', { name: t('my.uploadItem') })).toHaveAttribute('href', '/upload');
    expect(screen.queryByRole('link', { name: t('my.collectionUpload') })).toBeNull();
    cleanup();
    m.uploaderWindow = true;
    await showSpace();
    expect(screen.getByRole('link', { name: t('my.collectionUpload') })).toHaveAttribute('href', '/archive-upload');
    cleanup();
    m.uploaderWindow = false;
    await showSpace(en, 'volunteer');
    expect(screen.getByRole('link', { name: t('my.collectionUpload') })).toBeInTheDocument();
  });

  it('search, status and tag filters, with the count announced', async () => {
    await showSpace();
    fireEvent.click(screen.getByRole('button', { name: t('mysearch.open') }));
    const status = screen.getByRole('group', { name: t('my.statusFilter') });
    fireEvent.click(within(status).getByRole('button', { name: t('my.status.pending') }));
    expect(within(status).getByRole('button', { name: t('my.status.pending') })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('article')).toHaveLength(2);
    expect(screen.getByRole('status')).toHaveTextContent(t('my.showing', { shown: 2, total: 4 }));
    fireEvent.click(within(status).getByRole('button', { name: t('my.status.all') }));
    fireEvent.change(screen.getByRole('combobox', { name: t('my.tagFilter') }), { target: { value: 'Synagogue' } });
    expect(screen.getAllByRole('article').map((c) => within(c).getByRole('heading').textContent)).toEqual(['Synagogue photo']);
    fireEvent.change(screen.getByRole('combobox', { name: t('my.tagFilter') }), { target: { value: '' } });
    fireEvent.change(screen.getByRole('searchbox', { name: t('my.search') }), { target: { value: 'ketu' } });
    expect(screen.getAllByRole('article').map((c) => within(c).getByRole('heading').textContent)).toEqual(['Ketubah']);
  });

  it('the editor: the words in one part, the critical deletion note in another; files are not offered', async () => {
    const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json({ ok: true, data: { saved: true } }));
    vi.stubGlobal('fetch', fetcher);
    await showSpace();
    fireEvent.click(screen.getByRole('button', { name: `${t('my.edit')}: Wedding album` }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByLabelText(/file/i)).toBeNull();
    expect(within(dialog).getByText(t('my.noFiles'))).toBeInTheDocument();
    // No tag controls at all: no tag field, no add or remove buttons.
    expect(within(dialog).queryAllByRole('group').map((g) => g.textContent)).not.toEqual(expect.arrayContaining([expect.stringMatching(/tag/i)]));
    expect(within(dialog).queryAllByRole('textbox').map((box) => box.getAttribute('id') ?? '')).not.toEqual(expect.arrayContaining([expect.stringMatching(/-tag$/)]));
    expect(within(dialog).queryAllByRole('button').map((b) => b.textContent ?? '')).not.toEqual(expect.arrayContaining([expect.stringMatching(/tag/i)]));
    fireEvent.change(within(dialog).getByRole('textbox', { name: t('my.field.title') }), { target: { value: 'Wedding album, 1954' } });
    fireEvent.change(within(dialog).getByRole('textbox', { name: t('my.field.place') }), { target: { value: 'Bombay' } });
    fireEvent.change(within(dialog).getByRole('combobox', { name: t('my.field.community') }), { target: { value: 'bene_israel' } });
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: t('my.saveEdit') })); });
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/my-items/regular');
    expect(JSON.parse(init.body as string)).toEqual({ mode: 'edit', title: 'Wedding album, 1954', notes: null, period: null, place: 'Bombay', community: 'bene_israel' });
    expect(await within(dialog).findByText(t('my.saved'))).toHaveAttribute('role', 'status');
    expect(m.refresh).toHaveBeenCalled();

    // The deletion request needs its note, announced and tied to the field.
    const deletion = within(dialog).getByRole('form', { name: t('my.deleteHeading') });
    fireEvent.click(within(deletion).getByRole('button', { name: t('my.deleteSend') }));
    const note = within(deletion).getByRole('textbox', { name: t('my.deleteNote') });
    expect(note).toHaveAttribute('aria-invalid', 'true');
    expect(within(deletion).getByRole('alert')).toHaveTextContent(t('my.err.note'));
    fireEvent.change(note, { target: { value: 'Uploaded by mistake.' } });
    await act(async () => { fireEvent.click(within(deletion).getByRole('button', { name: t('my.deleteSend') })); });
    expect(JSON.parse((fetcher.mock.calls[1] as unknown as [string, RequestInit])[1].body as string)).toEqual({ mode: 'deleteRequest', note: 'Uploaded by mistake.' });
  });

  it('an active request can be updated or withdrawn; a review that landed first is explained', async () => {
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => (JSON.parse(init!.body as string).mode === 'edit'
      ? Response.json({ ok: false, error: { code: 'already_reviewed', message: en['my.err.reviewed'] } }, { status: 409 })
      : Response.json({ ok: true, data: { saved: true } })));
    vi.stubGlobal('fetch', fetcher);
    await showSpace();
    fireEvent.click(screen.getByRole('button', { name: `${t('my.edit')}: Wrong photo` }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(t('my.deleteActive'))).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: t('my.deleteUpdate') })).toBeInTheDocument();
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: t('my.deleteCancel') })); });
    expect(JSON.parse((fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ mode: 'cancelDeleteRequest' });
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: t('my.saveEdit') })); });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(en['my.err.reviewed']);
  });

  it('reads in Hebrew', async () => {
    m.code = 'he';
    await showSpace(HE);
    expect(screen.getByText(HE['my.title'])).toBeInTheDocument();
    expect(screen.getByText('הועלה עבורך')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^עריכה או בקשת מחיקה/ }).length).toBe(2);
  });

  it('the header has a My Space link for anyone signed in, current on /my-space', () => {
    const profile = { id: ME, email: 'r@example.org', full_name: 'Ruth', role: 'pending', created_at: '' } as never;
    render(<MessagesProvider catalogue={en}><AccountNav profile={profile} layout="bar" /></MessagesProvider>);
    const link = screen.getByRole('link', { name: t('nav.mySpace') });
    expect(link).toHaveAttribute('href', '/my-space');
    expect(link).toHaveAttribute('aria-current', 'page');
    cleanup();
    render(<MessagesProvider catalogue={HE}><AccountNav profile={null} layout="bar" /></MessagesProvider>);
    expect(screen.queryByRole('link', { name: HE['nav.mySpace'] })).toBeNull();
  });
});

describe('a contributor’s deletion request, where experts work', () => {
  const row = (id: string, extra: Record<string, unknown> = {}) => ({
    id, title: `Record ${id}`, category: null, status: 'pending', access: 'public', community: 'cochin', keywords: [], contributor_keywords: [],
    created_at: '2026-12-01', file: null, analysis: null, contributor_delete_requested: false, contributor_delete_note: null, ...extra,
  }) as unknown as ReviewQueueItem;

  it('the queue: a crimson strip with the note, first in line, a quick filter, and never selectable for bulk approval', () => {
    render(<MessagesProvider catalogue={en}><ReviewQueue items={[row('calm'), row('flagged', { contributor_delete_requested: true, contributor_delete_note: 'Privacy: my aunt asked.' })]} /></MessagesProvider>);
    const cards = screen.getAllByRole('listitem').filter((li) => li.querySelector('a[href^="/review/"]'));
    expect(within(cards[0]).getByRole('link', { name: 'Record flagged' })).toBeInTheDocument();
    const strip = cards[0].querySelector('[data-deletion-request]')!;
    expect(strip).toHaveTextContent(t('del.title'));
    expect(strip).toHaveTextContent('Privacy: my aunt asked.');
    expect(strip.querySelector('p')).toHaveClass('bg-critical', 'text-white');
    const box = within(cards[0]).getByRole('checkbox', { name: new RegExp(t('review3.select')) });
    expect(box).toBeDisabled();
    expect(box).toHaveAccessibleDescription(t('del.noBulk'));
    const filter = screen.getByRole('button', { name: t('del.filter', { count: 1 }) });
    fireEvent.click(filter);
    expect(filter).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('link', { name: 'Record calm' })).toBeNull();
  });

  it('the review screen: a banner at the very top with the whole note, when, and a way to the decision', () => {
    render(<DeletionRequestBanner note={'Uploaded by mistake.\nPlease remove.'} requestedAt="2026-12-20T10:00:00Z" when={() => '20 Dec 2026'} t={t} decisionHref="#review-decision" />);
    const banner = screen.getByRole('region', { name: t('del.title') });
    expect(within(banner).getByRole('heading', { level: 2 })).toHaveClass('bg-critical', 'text-white');
    expect(banner).toHaveTextContent('Uploaded by mistake.');
    expect(banner.querySelector('time')).toHaveAttribute('dateTime', '2026-12-20T10:00:00Z');
    expect(within(banner).getByRole('link', { name: t('del.toDecision') })).toHaveAttribute('href', '#review-decision');
  });

  it('bulk approval refuses a flagged item on the server, whatever the browser sends', async () => {
    m.profile = { id: 'e', role: 'volunteer', email: 'e@example.org', full_name: 'E' };
    m.detail = { id: '11111111-1111-4111-8111-111111111111', status: 'pending', contributor_delete_requested: true, analysis: null, fields: [] };
    const response = await bulk.POST(new NextRequest('https://a.example/api/items/bulk-review', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items: [{ id: '11111111-1111-4111-8111-111111111111', review: { title: 'x' } }] }),
    }));
    const results = (await response.json()).data.results;
    expect(results).toEqual([expect.objectContaining({ ok: false, status: 409, error: expect.objectContaining({ code: 'deletion_requested' }) })]);
    expect(m.review).not.toHaveBeenCalled();
  });
});

describe('the "From item contributor" badge', () => {
  it('on a comment by the item’s contributor only', () => {
    const comments = [
      { id: 'a', author_name: 'Ruth', anonymous: false, body: 'This is my grandmother.', created_at: '2026-12-01', from_contributor: true },
      { id: 'b', author_name: 'Avi', anonymous: false, body: 'Nice.', created_at: '2026-12-02', from_contributor: false },
    ];
    render(<MessagesProvider catalogue={en}><RecordFeedback itemId="i" token="t" fields={[]} comments={comments} expert={false} /></MessagesProvider>);
    const badges = document.querySelectorAll('[data-contributor-badge]');
    expect(badges).toHaveLength(1);
    expect(badges[0]).toHaveTextContent(t('contrib.badge'));
    expect(badges[0].closest('li')).toHaveTextContent('This is my grandmother.');
    expect(badges[0]).toHaveClass('bg-[#1b2a4a]', 'text-white');
    cleanup();
    render(<MessagesProvider catalogue={HE}><RecordFeedback itemId="i" token="t" fields={[]} comments={comments} expert={false} /></MessagesProvider>);
    expect(screen.getByText('מתורם הפריט')).toBeInTheDocument();
  });

  it('crimson and indigo with white text pass WCAG AA', () => {
    const lum = (hex: string) => {
      const [r, g, b] = hex.slice(1).match(/../g)!.map((x) => parseInt(x, 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    for (const ground of ['#b91c1c', '#1b2a4a', '#9a420b']) expect(ratio('#ffffff', ground)).toBeGreaterThanOrEqual(4.5);
  });
});

