import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import { MessagesProvider } from '@/lib/i18n/provider';
import type { ItemDetail, ReviewQueueItem } from '@/lib/types';

/**
 * The review decisions (24.12.2026), on a /review queue card and in the
 * /review/[id] workbench: Approve is a text button; Move to bin an icon-only
 * button; Reject a red X that only opens a confirmation dialog — Cancel and
 * Escape reject nothing. The content summary sits in its own frame. And the
 * reject-as-stored route: nothing but the status changes.
 */

const m = vi.hoisted(() => ({
  push: vi.fn(),
  review: vi.fn(),
  volunteer: vi.fn(),
  detail: null as unknown,
}));
vi.mock('next/navigation', () => ({ usePathname: () => '/review', useRouter: () => ({ push: m.push, refresh: vi.fn() }) }));
vi.mock('@/components/file-preview', () => ({ FilePreview: () => null }));
vi.mock('@/components/translation-deck', () => ({ TranslationDeck: () => null }));
vi.mock('@/lib/items/mutations', () => ({ reviewItem: m.review, binItem: vi.fn() }));
vi.mock('@/lib/items/queries', () => ({ getItemDetail: async () => m.detail }));
vi.mock('@/lib/supabase/server', () => ({ getCurrentVolunteer: m.volunteer }));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t: (key: string) => key }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const { ReviewQueue } = await import('@/components/review-queue');
const { ReviewWorkbench } = await import('@/components/review-workbench');
const { POST: reject } = await import('@/app/api/items/[id]/reject/route');

const HE = he as Record<string, string>;
const ID = '11111111-1111-4111-8111-111111111111';
const TITLE = 'כתובה מבית הכנסת בקוצ׳ין';
const queueItem = (over: Partial<ReviewQueueItem> = {}) => ({
  id: ID, title: TITLE, category: 'documents', status: 'pending', access: 'public', community: 'cochin', keywords: [],
  contributor_keywords: [], created_at: '2026-12-01', file: null, analysis: { summary: 'Marriage contract, ink on paper, 1890s.', keywords: [] },
  contributor_description: null, aiReading: null, contributor_delete_requested: false, contributor_delete_note: null, ...over,
}) as unknown as ReviewQueueItem;

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  m.push.mockReset(); m.review.mockReset(); m.volunteer.mockReset();
});
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

function renderQueue(items = [queueItem()]) {
  return render(
    <MessagesProvider catalogue={{ ...en, ...HE }}>
      <div dir="rtl" lang="he"><ReviewQueue items={items} /></div>
    </MessagesProvider>,
  );
}
const card = () => screen.getByRole('group', { name: HE['review4.decisions'].replace('{title}', TITLE) });

describe('a /review queue card, in Hebrew', () => {
  it('Approve is text; Move to bin and Reject are icon-only, named, with tooltips; all three the same white 52×44 tile', () => {
    renderQueue();
    const group = card();
    const approve = within(group).getByRole('button', { name: `${HE['review4.approve']}: ${TITLE}` });
    expect(approve).toHaveTextContent(HE['review4.approve']);
    expect(approve.className).toMatch(/min-h-11/);
    // PR #52: calm green on white, a compact label, no solid fill.
    expect(approve.className).toMatch(/text-\[#166534\]/);
    expect(approve.className).toMatch(/text-xs/);
    expect(approve.className).not.toMatch(/bg-positive/);
    const tiles = within(group).getAllByRole('button');
    for (const tile of tiles) {
      const c = tile.className.split(/\s+/);
      expect(c).toEqual(expect.arrayContaining(['h-11', 'min-h-11', 'w-[3.25rem]', 'min-w-11', 'rounded-md', 'bg-white', 'border', 'border-[#6f8bbf]']));
      expect(c).not.toContain('rounded-full');
    }

    const bin = within(group).getByRole('button', { name: `${HE['review4.bin']}: ${TITLE}` });
    expect(bin).toHaveAttribute('title', HE['review4.bin']);
    expect(bin.textContent).toBe('');
    expect(bin.className).toMatch(/min-h-11/); expect(bin.className).toMatch(/min-w-11/);
    expect(bin.className).not.toMatch(/critical/);

    const red = within(group).getByRole('button', { name: `${HE['review4.reject']}: ${TITLE}` });
    expect(red).toHaveAttribute('title', HE['review4.reject']);
    expect(red.textContent).toBe('');
    expect(red.className).toMatch(/text-\[#9f1239\]/); expect(red.className).not.toMatch(/border-critical|bg-critical/);
    expect(red.className).toMatch(/min-w-11/);
    // No banned focus suppression on any control.
    expect(group.outerHTML).not.toMatch(/outline-none/);
  });

  it('the red X only opens a dialog naming the item; Cancel and Escape reject nothing, and focus comes back', async () => {
    renderQueue();
    const red = within(card()).getByRole('button', { name: new RegExp(HE['review4.reject']) });
    red.focus();
    fireEvent.click(red);
    const dialog = screen.getByRole('dialog', { name: HE['review4.rejectTitle'] });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getByText(TITLE)).toHaveAttribute('dir', 'auto');
    expect(dialog).toHaveAccessibleDescription(expect.stringContaining(HE['review4.rejectBody']));
    // The safe answer has focus.
    expect(within(dialog).getByRole('button', { name: HE['review4.cancel'] })).toHaveFocus();
    fireEvent.click(within(dialog).getByRole('button', { name: HE['review4.cancel'] }));
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(red);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    await waitFor(() => expect(red).toHaveFocus());
    expect(screen.getByRole('link', { name: TITLE })).toBeInTheDocument();
  });

  it('confirming rejects through the reject route; the card leaves and the outcome is announced and focused', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: true, data: { id: ID, status: 'rejected' } })));
    renderQueue();
    fireEvent.click(within(card()).getByRole('button', { name: new RegExp(HE['review4.reject']) }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: HE['review4.rejectConfirm'] })); });
    expect(fetchMock).toHaveBeenCalledWith(`/api/items/${ID}/reject`, { method: 'POST' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('link', { name: TITLE })).toBeNull();
    const status = screen.getByText(HE['review4.rejected'].replace('{title}', TITLE));
    expect(status).toHaveAttribute('role', 'status');
    await waitFor(() => expect(status).toHaveFocus());
  });

  it('a failed reject stays in the dialog, announced, and the card stays', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: false, error: { code: 'forbidden', message: 'אין הרשאה' } }), { status: 403 }));
    renderQueue();
    fireEvent.click(within(card()).getByRole('button', { name: new RegExp(HE['review4.reject']) }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: HE['review4.rejectConfirm'] })); });
    expect(within(screen.getByRole('dialog')).getByRole('alert')).toHaveTextContent('אין הרשאה');
    expect(screen.getByRole('link', { name: TITLE })).toBeInTheDocument();
  });

  it('Move to bin asks first, then uses the existing DELETE', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: true, data: { id: ID } })));
    renderQueue();
    fireEvent.click(within(card()).getByRole('button', { name: new RegExp(HE['review4.bin']) }));
    const dialog = screen.getByRole('dialog', { name: HE['review4.binTitle'] });
    expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: HE['review4.binConfirm'] })); });
    expect(fetchMock).toHaveBeenCalledWith(`/api/items/${ID}/review`, { method: 'DELETE' });
    expect(screen.getByText(HE['review4.binned'].replace('{title}', TITLE))).toBeInTheDocument();
  });

  it('a card the contributor asked to delete cannot be approved from here', () => {
    renderQueue([queueItem({ contributor_delete_requested: true, contributor_delete_note: 'נא למחוק' } as Partial<ReviewQueueItem>)]);
    const approve = within(card()).getByRole('button', { name: new RegExp(HE['review4.approve']) });
    expect(approve).toBeDisabled();
    expect(approve).toHaveAccessibleDescription(HE['del.noBulk']);
  });

  it('the content summary sits in its own labelled frame, apart from the title and the controls, in grid and list views', () => {
    const { container } = renderQueue();
    const frame = container.querySelector('[data-summary-frame]') as HTMLElement;
    expect(frame).toHaveTextContent(HE['review4.summary']);
    expect(frame).toHaveTextContent('Marriage contract, ink on paper, 1890s.');
    expect(frame.querySelector('[dir="auto"]')).not.toBeNull();
    expect(frame.className).toEqual(expect.stringContaining('border-s-[3px]'));
    expect(frame.className).toMatch(/bg-paper\b/);
    expect(frame.className).toMatch(/rounded-lg/);
    expect(frame.contains(screen.getByRole('link', { name: TITLE }))).toBe(false);
    expect(frame.contains(card())).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: HE['review3.list'] }));
    expect(container.querySelectorAll('[data-summary-frame]')).toHaveLength(1);
  });

  it('no summary, no frame', () => {
    const { container } = renderQueue([queueItem({ analysis: null } as Partial<ReviewQueueItem>)]);
    expect(container.querySelector('[data-summary-frame]')).toBeNull();
  });
});

describe('the /review/[id] workbench', () => {
  const item = { id: ID, title: 'Record', status: 'pending', category: 'documents', community: null, keywords: [], contributor_keywords: [], access: 'public',
    files: [], file: null, fields: [], analysis: null, contributor: null } as unknown as ItemDetail;
  const renderBench = () => render(<ReviewWorkbench item={item} vocabulary={[]} families={[]} selectedFamilyIds={[]} siteLanguage="en" />);

  it('the same controls: Approve text, red X and bin icons; reject asks, then sends the decision', async () => {
    fetchMock.mockImplementation(async (url: string) => new Response(JSON.stringify(url.endsWith('/review') ? { ok: true, data: { id: ID } } : { ok: true, data: [] })));
    renderBench();
    expect(screen.getByRole('button', { name: 'Approve' })).toHaveAttribute('data-decision', 'approve');
    expect(screen.getByRole('button', { name: 'Move to bin' })).toHaveAttribute('title', 'Move to bin');
    // A recycle bin, not a trash can (24.12.2026): the record can be restored.
    expect(screen.getByRole('button', { name: 'Move to bin' }).querySelector('svg[data-icon="recycle-bin"]')).not.toBeNull();
    const red = screen.getByRole('button', { name: 'Reject' });
    expect(red.textContent).toBe('');
    fireEvent.click(red);
    const dialog = screen.getByRole('dialog', { name: 'Reject this item?' });
    expect(within(dialog).getByText('Record')).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/review'))).toHaveLength(0);
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Reject item' })); });
    const sent = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/review'))!;
    expect(JSON.parse(sent[1].body)).toMatchObject({ status: 'rejected', title: 'Record' });
    expect(m.push).toHaveBeenCalledWith('/review');
  });

  it('the bin uses a dialog, not the browser’s confirm()', async () => {
    const confirm = vi.spyOn(window, 'confirm');
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ ok: true, data: [] })));
    renderBench();
    fireEvent.click(screen.getByRole('button', { name: 'Move to bin' }));
    expect(screen.getByRole('dialog', { name: 'Move this item to the bin?' })).toBeInTheDocument();
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('POST /api/items/[id]/reject — the record as stored, only the status changes', () => {
  const call = () => reject(new NextRequest(`https://a.example/api/items/${ID}/reject`, { method: 'POST', body: JSON.stringify({ title: 'smuggled', fields: [] }) }),
    { params: Promise.resolve({ id: ID }) });

  it('signed out (or not an approved expert): 401, nothing decided', async () => {
    m.volunteer.mockResolvedValue(null);
    expect((await call()).status).toBe(401);
    expect(m.review).not.toHaveBeenCalled();
  });

  it('sends the stored values unchanged, ignoring the body; tree fields kept, column fields left to their columns', async () => {
    m.volunteer.mockResolvedValue({ id: 'expert', role: 'volunteer' });
    m.detail = {
      id: ID, title: 'Stored title', status: 'pending', reviewed_by: null, deleted_at: null, category: 'documents', description: 'Stored words',
      community: 'cochin', provenance: 'Family', keywords: ['ketubah'], language: 'Hebrew', period: '1890s', origin_place: 'Kochi', access: 'public',
      fields: [{ field_key: 'inscription', value: 'Mazal tov' }, { field_key: 'origin_place', value: 'Kochi' }],
    };
    m.review.mockResolvedValue({ ok: true, item: { id: ID, status: 'rejected' }, from: 'pending' });
    const response = await call();
    expect(response.status).toBe(200);
    const sent = m.review.mock.calls[0][0];
    expect(sent).toMatchObject({
      itemId: ID, status: 'rejected', title: 'Stored title', category: 'documents', description: 'Stored words', community: 'cochin',
      provenance: 'Family', keywords: ['ketubah'], language: 'Hebrew', period: '1890s', originPlace: 'Kochi', access: 'public',
    });
    // The tree field travels as it is; the column-backed one stays in its column (originPlace above).
    expect(sent.fields).toEqual([{ key: 'inscription', value: 'Mazal tov' }]);
    expect(JSON.stringify(sent)).not.toContain('smuggled');
  });

  it('a refused transition answers 409, a record the expert may not touch 403', async () => {
    m.volunteer.mockResolvedValue({ id: 'expert', role: 'volunteer' });
    m.detail = { id: ID, title: 'T', status: 'rejected', reviewed_by: null, deleted_at: null, keywords: [], fields: [], access: 'public' };
    m.review.mockResolvedValue({ ok: false, code: 'invalid_transition', message: 'no' });
    expect((await call()).status).toBe(409);
  });
});

// ── PR #52: Approve asks first — with or without the AI's suggestions ─────────
describe('the Approve dialog on a /review card', () => {
  const loaded = (over: Record<string, unknown> = {}, aiPreview: unknown = null) => new Response(JSON.stringify({ ok: true, data: {
    items: [{
      item: { id: ID, title: TITLE, description: 'Contributor words', category: 'documents', community: 'cochin', provenance: null, language: null,
        period: null, origin_place: null, access: 'public', keywords: ['Wedding'], fields: [{ field_key: 'maker', value: 'Expert', source: 'human' }, { field_key: 'material', value: 'AI said', source: 'ai' }],
        contributor_delete_requested: false, ...over },
      familyIds: ['f1'], candidates: [], suggestedCategory: 'material_culture', aiPreview,
    }],
    vocabulary: [{ id: 't', term: 'Wedding', variants: [] }],
  } }));
  const approved = (withAi = false) => new Response(JSON.stringify({ ok: true, data: { results: [{ id: ID, status: 200, ok: true, ...(withAi ? { aiFilled: ['period'] } : {}) }] } }));
  const posts = () => fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST').map(([, init]) => JSON.parse((init as RequestInit).body as string));
  const open = async () => {
    const approve = within(card()).getByRole('button', { name: new RegExp(HE['review4.approve']) });
    approve.focus();
    fireEvent.click(approve);
    const dialog = screen.getByRole('dialog', { name: HE['approve.title'] });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    return { approve, dialog };
  };

  it('with AI suggestions: shows what would be added, then “with” sends adoptAi flags and the card leaves, announced', async () => {
    fetchMock.mockResolvedValueOnce(loaded({}, { period: '1950s', originPlace: 'Bombay', keywords: ['Wedding'] })).mockResolvedValueOnce(approved(true));
    renderQueue();
    const { dialog } = await open();
    const preview = await within(dialog).findByRole('region', { name: HE['approve.aiHeading'] });
    expect(within(preview).getByText('1950s')).toBeInTheDocument();
    expect(within(preview).getByText('Bombay')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: HE['review4.cancel'] })).toHaveFocus();
    const withAi = within(dialog).getByRole('button', { name: HE['approve.withAi'] });
    expect(within(dialog).getByRole('button', { name: HE['approve.withoutAi'] })).toBeEnabled();
    expect(within(dialog).queryByRole('combobox')).toBeNull(); // it has a category
    fireEvent.click(withAi);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const [body] = posts();
    expect(body).toMatchObject({ adoptAiCategory: true, adoptAiOtherFields: true });
    // The browser sends the record as it stands (human fields only), never the AI's values.
    expect(body.items[0]).toMatchObject({ id: ID, review: { description: 'Contributor words', category: 'documents', keywords: ['Wedding'], familyIds: ['f1'], fields: [{ key: 'maker', value: 'Expert' }] } });
    expect(JSON.stringify(body)).not.toContain('1950s');
    expect(screen.getByText(HE['approve.doneWithAi'].replace('{title}', TITLE))).toHaveAttribute('role', 'status');
    expect(screen.queryByRole('group', { name: HE['review4.decisions'].replace('{title}', TITLE) })).toBeNull();
  });

  it('without AI suggestions: no flags; a record with no category asks for one right here', async () => {
    fetchMock.mockResolvedValueOnce(loaded({ category: null }, { description: 'AI words' })).mockResolvedValueOnce(approved());
    renderQueue();
    const { dialog } = await open();
    const without = await within(dialog).findByRole('button', { name: HE['approve.withoutAi'] });
    expect(without).toBeDisabled();
    // "With AI" can use the reading's category; "without" needs the reviewer's.
    expect(within(dialog).getByRole('button', { name: HE['approve.withAi'] })).toBeEnabled();
    const category = within(dialog).getByRole('combobox', { name: HE['approve.category'] });
    expect(category).toHaveAccessibleDescription(HE['approve.categoryAiHint'].replace('{category}', HE['category.material_culture']));
    fireEvent.change(category, { target: { value: 'oral_histories' } });
    fireEvent.click(without);
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toMatchObject({ adoptAiCategory: false, adoptAiOtherFields: false, items: [{ review: { category: 'oral_histories', description: 'Contributor words' } }] });
    await waitFor(() => expect(screen.getByText(HE['approve.done'].replace('{title}', TITLE))).toBeInTheDocument());
  });

  it('no AI suggestions: a short note and one “Approve item”; Escape cancels and focus returns', async () => {
    fetchMock.mockResolvedValueOnce(loaded({}, null));
    renderQueue();
    const { approve, dialog } = await open();
    expect(await within(dialog).findByText(HE['approve.noAi'])).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: HE['approve.withAi'] })).toBeNull();
    expect(within(dialog).getByRole('button', { name: HE['approve.approveItem'] })).toBeEnabled();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(posts()).toHaveLength(0);
    await waitFor(() => expect(approve).toHaveFocus());
  });

  it('a refusal stays in the dialog, announced; the card stays', async () => {
    fetchMock.mockResolvedValueOnce(loaded({}, null)).mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: { results: [{ id: ID, ok: false, error: { code: 'deletion_requested', message: 'refused' } }] } })));
    renderQueue();
    const { dialog } = await open();
    fireEvent.click(await within(dialog).findByRole('button', { name: HE['approve.approveItem'] }));
    expect(await within(dialog).findByText('refused')).toHaveAttribute('role', 'alert');
    expect(card()).toBeInTheDocument();
  });
});
