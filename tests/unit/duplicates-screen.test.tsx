import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { en, format, type MessageKey } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import { MessagesProvider } from '@/lib/i18n/provider';

/**
 * /review/duplicates (0046): who may see it, the comparison card's layout
 * (media on top, the record's text at inline-start, the new and editable text
 * at inline-end), its actions, and the links to it. No network, no Gemini.
 */

const HE = { ...en, ...(he as Record<string, string>) } as Record<string, string>;
const t = (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars);

const m = vi.hoisted(() => ({
  who: null as null | { id: string; email: string; role: string },
  list: [] as unknown[] | null,
  queued: 0,
  pending: 0,
  redirect: vi.fn((to: string) => { throw new Error(`redirect:${to}`); }),
}));
vi.mock('next/navigation', () => ({ redirect: m.redirect, useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => '/review/duplicates' }));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t, language: { code: 'en' } }) }));
vi.mock('@/lib/supabase/server', () => ({
  getCurrentProfile: async () => m.who,
  getCurrentVolunteer: async () => (m.who && ['volunteer', 'admin'].includes(m.who.role) ? m.who : null),
}));
vi.mock('@/lib/duplicates/queries', () => ({
  listEnrichmentsForReview: async () => m.list,
  countQueuedEnrichmentsForReview: async () => m.queued,
  countPendingEnrichments: async () => m.pending,
  listFilePairs: async () => [],
}));
vi.mock('@/lib/items/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/items/queries')>()),
  listReviewQueue: async () => [], listUncataloguedPublished: async () => [], listReviewDrafts: async () => [],
}));
vi.mock('@/components/file-preview', () => ({ FilePreview: ({ alt }: { alt: string }) => <span role="img" aria-label={alt} /> }));

const { default: DuplicatesPage } = await import('@/app/review/duplicates/page');
const { default: ReviewPage } = await import('@/app/review/page');
const { AwaitingApproval } = await import('@/components/awaiting-approval');
const { DuplicateCard } = await import('@/components/duplicate-card');
const { ArchiveNav } = await import('@/components/site-nav');

const person = (role: string) => ({ id: `${role}-1`, email: `${role}@example.org`, role, full_name: 'Dina' });
const row = {
  id: 'e-1', status: 'pending_review', source: 'archive_upload', new_text: 'Her brother Moses sang at the wedding.',
  ai_has_new_info: true, ai_whats_new: ['Her brother Moses sang'], ai_merged_draft: 'Wedding of Sarah and Elijah. Her brother Moses sang.',
  ai_web_enriched_draft: null, ai_web_sources: null, created_at: '2026-12-20T10:00:00Z',
  existing: {
    id: 'item-1', title: 'Wedding, Bombay', status: 'accepted', description: null, contributor_description: 'Wedding of Sarah and Elijah.',
    uploaded_by: 'x', reviewed_by: null, deleted_at: null,
    item_files: [{ id: 'f2', is_primary: false, position: 1 }, { id: 'f1', is_primary: true, position: 0 }],
  },
};

beforeEach(() => {
  cleanup();
  m.who = null; m.list = []; m.queued = 0; m.pending = 0; m.redirect.mockClear();
});

describe('who may open /review/duplicates', () => {
  it('a pending account is told it awaits approval; a signed-out visitor is sent to sign in', async () => {
    m.who = person('pending');
    expect(((await DuplicatesPage()) as React.ReactElement).type).toBe(AwaitingApproval);
    m.who = null;
    await expect(DuplicatesPage()).rejects.toThrow('redirect:/login');
  });

  it('before 0046: the notice, not a failure', async () => {
    m.who = person('volunteer'); m.list = null;
    render(<MessagesProvider catalogue={en}>{await DuplicatesPage()}</MessagesProvider>);
    expect(screen.getByRole('status')).toHaveTextContent(t('dup.migration'));
  });
});

describe('the comparison card, as experts see it', () => {
  const show = async () => {
    m.who = person('admin'); m.list = [row]; m.queued = 3;
    return render(<MessagesProvider catalogue={en}>{await DuplicatesPage()}</MessagesProvider>);
  };

  it('media on top, the record’s text at inline-start, the new text and the editable draft at inline-end', async () => {
    await show();
    // One page for both kinds since 24.12.2026: "Duplicates", then a section per kind; the cards' titles one level below.
    expect(screen.getByRole('heading', { level: 1, name: t('nav.duplicates') })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: t('dup.files.heading') })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: t('dup.title') })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Wedding, Bombay' })).toBeInTheDocument();
    expect(screen.getByText(t('dup.queued', { count: 3 }))).toBeInTheDocument();
    const card = screen.getByRole('article', { name: 'Wedding, Bombay' });
    expect(within(card).getByText(t('dup.published'))).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: t('dup.openReview') })).toHaveAttribute('href', '/review/item-1');
    expect(within(card).getByRole('link', { name: t('dup.openPublic') })).toHaveAttribute('href', '/portal/item-1');

    const media = within(card).getByRole('list', { name: t('dup.media', { title: 'Wedding, Bombay' }) });
    // Primary file first.
    expect(within(media).getAllByRole('img').map((img) => img.getAttribute('aria-label'))).toEqual([
      t('dup.page', { title: 'Wedding, Bombay', page: 1 }), t('dup.page', { title: 'Wedding, Bombay', page: 2 }),
    ]);
    const start = card.querySelector('[data-column="start"]')!;
    const end = card.querySelector('[data-column="end"]')!;
    // Document order is the reading order: media, then start, then end.
    expect(media.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(start.compareDocumentPosition(end) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(start.parentElement!.className).toContain('md:grid-cols-2');

    expect(within(start as HTMLElement).getByRole('heading', { name: t('dup.existingContributor') })).toBeInTheDocument();
    expect(start).toHaveTextContent('Wedding of Sarah and Elijah.');
    expect(within(end as HTMLElement).getByRole('heading', { name: t('dup.newText') })).toBeInTheDocument();
    expect(end).toHaveTextContent('Her brother Moses sang at the wedding.');
    expect(within(end as HTMLElement).getByRole('heading', { name: t('dup.whatsNew') })).toBeInTheDocument();
    const draft = within(end as HTMLElement).getByRole('textbox', { name: t('dup.draft') });
    expect(draft).toHaveValue('Wedding of Sarah and Elijah. Her brother Moses sang.');
    expect(draft).toHaveAccessibleDescription(t('dup.draftHint'));

    const actions = within(card).getByRole('group', { name: t('dup.actions', { title: 'Wedding, Bombay' }) });
    expect(within(actions).getAllByRole('button').map((b) => b.textContent)).toEqual([t('dup.scanMerge'), t('dup.webEnrich'), t('dup.approve'), t('dup.reject')]);
  });

  it('in Hebrew the page is right-to-left, so inline-start (the record’s text) is the right-hand column', () => {
    const props = { id: 'e-1', item: { id: 'item-1', title: 'חתונה', published: false }, existingText: 'ישן', existingIsDescription: true,
      newText: 'חדש', hasNewInfo: null, whatsNew: [], draft: null, sources: [], media: null };
    render(<MessagesProvider catalogue={HE}><div dir="rtl" lang="he"><DuplicateCard {...props} /></div></MessagesProvider>);
    expect(screen.getByRole('heading', { name: HE['dup.existingDescription'] }).closest('[data-column]')).toHaveAttribute('data-column', 'start');
    expect(screen.getByText(HE['dup.inReview'])).toBeInTheDocument();
    // No physical left/right in the card: only logical properties.
    expect(document.body.innerHTML).not.toMatch(/\b(ml|mr|pl|pr|left|right)-\d/);
    // Without an AI draft, the editable text starts as both texts together.
    expect(screen.getByRole('textbox', { name: HE['dup.draft'] })).toHaveValue('ישן\n\nחדש');
  });
});

describe('the card’s actions', () => {
  const base = { id: 'e-1', item: { id: 'item-1', title: 'Wedding', published: false }, existingText: 'Old.', existingIsDescription: false,
    newText: 'New.', hasNewInfo: null, whatsNew: [], draft: null, sources: [], media: null };
  const show = () => render(<MessagesProvider catalogue={en}><DuplicateCard {...base} /></MessagesProvider>);
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

  it('scan & merge: shows what’s new and puts the merged draft in the textarea', async () => {
    const fetchSpy = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => reply(200, { ok: true, data: { hasNewInfo: true, whatsNew: ['Moses sang'], mergedDraft: 'Old. New.' } }));
    vi.stubGlobal('fetch', fetchSpy);
    show();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('dup.scanMerge') })); });
    expect(fetchSpy.mock.calls[0][0]).toBe('/api/duplicates/e-1/scan-merge');
    expect(screen.getByText('Moses sang')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: t('dup.draft') })).toHaveValue('Old. New.');
    expect(screen.getByText(t('dup.scanned'))).toHaveAttribute('role', 'status');
    vi.unstubAllGlobals();
  });

  it('no new info: said plainly, so rejecting is one click', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, { ok: true, data: { hasNewInfo: false, whatsNew: [], mergedDraft: '' } })));
    show();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('dup.scanMerge') })); });
    expect(screen.getByText(t('dup.noNewInfo'))).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('web enrich sends the current draft and lists the sources; the cap is announced as an alert', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(reply(200, { ok: true, data: { enrichedDraft: 'From the testimonies…', sources: [{ title: 'A source', url: 'https://example.org/a' }] } }))
      .mockResolvedValueOnce(reply(429, { ok: false, error: { code: 'cap_reached', message: t('dup.err.capReached') } }));
    vi.stubGlobal('fetch', fetchSpy);
    show();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('dup.webEnrich') })); });
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toEqual({ draft: 'Old.\n\nNew.' });
    expect(screen.getByRole('link', { name: 'A source' })).toHaveAttribute('href', 'https://example.org/a');
    expect(screen.getByRole('textbox', { name: t('dup.draft') })).toHaveValue('From the testimonies…');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('dup.webEnrich') })); });
    expect(screen.getByRole('alert')).toHaveTextContent(t('dup.err.capReached'));
    vi.unstubAllGlobals();
  });

  it('approve saves the edited text; the outcome replaces the card and takes focus', async () => {
    const fetchSpy = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => reply(200, { ok: true, data: { id: 'e-1' } }));
    vi.stubGlobal('fetch', fetchSpy);
    show();
    fireEvent.change(screen.getByRole('textbox', { name: t('dup.draft') }), { target: { value: 'Edited by the expert.' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('dup.approve') })); });
    expect(fetchSpy.mock.calls[0][0]).toBe('/api/duplicates/e-1/approve');
    expect(JSON.parse(fetchSpy.mock.calls[0][1]!.body as string)).toEqual({ text: 'Edited by the expert.' });
    const done = screen.getByText(t('dup.approved', { title: 'Wedding' }));
    expect(done).toHaveAttribute('role', 'status');
    await waitFor(() => expect(document.activeElement).toBe(done));
    vi.unstubAllGlobals();
  });

  it('reject leaves the record alone and says so', async () => {
    const fetchSpy = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => reply(200, { ok: true, data: { id: 'e-1' } }));
    vi.stubGlobal('fetch', fetchSpy);
    show();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('dup.reject') })); });
    expect(fetchSpy.mock.calls[0][0]).toBe('/api/duplicates/e-1/reject');
    expect(screen.getByText(t('dup.rejected', { title: 'Wedding' }))).toBeInTheDocument();
    vi.unstubAllGlobals();
  });
});

describe('the ways in', () => {
  it.each(['volunteer', 'admin'] as const)('the Archive menu links a %s to it, with the count waiting', (role) => {
    render(<MessagesProvider catalogue={en}><ArchiveNav profile={person(role) as never} queueCount={0} duplicatesCount={4} layout="bar" /></MessagesProvider>);
    const link = screen.getByRole('link', { name: new RegExp(`^${t('nav.duplicates')}`) });
    expect(link).toHaveAttribute('href', '/review/duplicates');
    expect(link).toHaveAttribute('aria-current', 'page');
    expect(within(link).getByLabelText(t('nav.waiting', { count: 4 }))).toHaveTextContent('4');
  });

  it('a pending account gets no Archive menu', () => {
    const { container } = render(<MessagesProvider catalogue={en}><ArchiveNav profile={person('pending') as never} queueCount={0} duplicatesCount={4} layout="bar" /></MessagesProvider>);
    expect(container).toBeEmptyDOMElement();
  });

  it('/review shows a calm banner when duplicate texts wait, and none when they do not', async () => {
    m.who = person('volunteer'); m.pending = 2;
    render(<MessagesProvider catalogue={en}>{await ReviewPage()}</MessagesProvider>);
    const banner = screen.getAllByRole('status').find((el) => el.textContent?.includes(t('dup.banner', { count: 2 })))!;
    expect(within(banner).getByRole('link', { name: t('dup.bannerLink') })).toHaveAttribute('href', '/review/duplicates');
    cleanup();
    m.pending = 0;
    render(<MessagesProvider catalogue={en}>{await ReviewPage()}</MessagesProvider>);
    expect(screen.queryByText(t('dup.bannerLink'))).toBeNull();
  });
});
