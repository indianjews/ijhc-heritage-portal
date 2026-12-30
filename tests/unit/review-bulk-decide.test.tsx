import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { MessagesProvider } from '@/lib/i18n/provider';
import { en, format, type MessageKey } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import type { ReviewQueueItem } from '@/lib/types';

/**
 * PR #55 on /review: the card decisions in bulk — Reject selected, Move
 * selected to the recycle bin — after a dialog naming them, through the same
 * per-record gates; and the pager above the cards as well as below.
 */

const m = vi.hoisted(() => ({
  review: vi.fn(),
  bin: vi.fn(),
  volunteer: vi.fn(),
  details: {} as Record<string, unknown>,
}));
vi.mock('next/navigation', () => ({ usePathname: () => '/review', useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/components/file-preview', () => ({ FilePreview: () => null }));
vi.mock('@/lib/items/mutations', () => ({ reviewItem: m.review, binItem: m.bin }));
vi.mock('@/lib/items/queries', () => ({ getItemDetail: async (id: string) => m.details[id] ?? null }));
vi.mock('@/lib/supabase/server', () => ({ getCurrentVolunteer: m.volunteer }));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t: (key: string) => key }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const { ReviewQueue } = await import('@/components/review-queue');
const { POST: bulkDecide } = await import('@/app/api/items/bulk-decide/route');

const HE = { ...en, ...(he as Record<string, string>) };
const tHe = (key: MessageKey, vars?: Record<string, string | number>) => format(HE[key], vars);
const tEn = (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars);
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const card = (n: number, over: Partial<ReviewQueueItem> = {}) => ({
  id: id(n), title: `פריט ${n}`, category: 'documents', status: 'pending', access: 'public', community: 'cochin', keywords: [],
  contributor_keywords: [], created_at: '2026-12-01', file: null, analysis: null, contributor_description: null, aiReading: null,
  contributor_delete_requested: false, contributor_delete_note: null, ...over,
}) as unknown as ReviewQueueItem;

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock);
  m.review.mockReset(); m.bin.mockReset(); m.volunteer.mockReset(); m.details = {};
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

function renderQueue(items: ReviewQueueItem[], lang: 'he' | 'en' = 'he') {
  return render(<MessagesProvider catalogue={lang === 'he' ? HE : en}><div dir={lang === 'he' ? 'rtl' : 'ltr'} lang={lang}><ReviewQueue items={items} /></div></MessagesProvider>);
}
const select = (n: number) => fireEvent.click(screen.getByRole('checkbox', { name: `${HE['review3.select']}: פריט ${n}` }));
const titles = () => screen.queryAllByRole('link').map((a) => a.textContent).filter((text) => text?.startsWith('פריט'));

describe('bulk Reject and bulk recycle bin on /review', () => {
  it('both sit with Approve in a named group, off until something is selected, with the calm white tile styling', () => {
    renderQueue([card(1), card(2)]);
    const group = screen.getByRole('group', { name: HE['bulk4.actions'] });
    const reject = within(group).getByRole('button', { name: tHe('bulk4.reject', { count: 0 }) });
    const bin = within(group).getByRole('button', { name: tHe('bulk4.bin', { count: 0 }) });
    expect(reject).toBeDisabled(); expect(bin).toBeDisabled();
    for (const button of [reject, bin]) {
      expect(button.className.split(/\s+/)).toEqual(expect.arrayContaining(['min-h-11', 'bg-white', 'border-[#6f8bbf]', 'rounded-md']));
    }
    expect(reject.className).toMatch(/text-\[#9f1239\]/);
    select(1); select(2);
    expect(within(group).getByRole('button', { name: tHe('bulk4.reject', { count: 2 }) })).toBeEnabled();
  });

  it('Reject: a dialog naming the count and titles, Cancel focused; confirm sends the ids; partial failure is reported exactly; selection clears', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: { action: 'reject', succeeded: 2, failed: 1, results: [
      { id: id(1), ok: true, status: 200 }, { id: id(2), ok: true, status: 200 }, { id: id(3), ok: false, status: 409, error: { code: 'invalid_transition', message: 'כבר הוחלט' } },
    ] } })));
    renderQueue([card(1), card(2), card(3), card(4)]);
    select(1); select(2); select(3);
    const trigger = screen.getByRole('button', { name: tHe('bulk4.reject', { count: 3 }) });
    fireEvent.click(trigger);
    const dialog = screen.getByRole('alertdialog', { name: tHe('bulk4.rejectTitle', { count: 3 }) });
    expect(within(dialog).getByRole('list', { name: HE['bulk4.selectedList'] })).toHaveTextContent('פריט 1פריט 2פריט 3');
    expect(within(dialog).getByRole('button', { name: HE['review4.cancel'] })).toHaveFocus();
    expect(within(dialog).queryByRole('textbox')).toBeNull(); // Reject takes no note, as on the card
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: tHe('bulk4.rejectConfirm', { count: 3 }) })); });
    expect(fetchMock).toHaveBeenCalledWith('/api/items/bulk-decide', expect.objectContaining({ method: 'POST' }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ action: 'reject', ids: [id(1), id(2), id(3)] });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    // The two that went through leave the queue; the one that did not stays.
    expect(titles()).toEqual(['פריט 3', 'פריט 4']);
    const status = screen.getByText((text) => text.startsWith(tHe('bulk4.rejectedCount', { done: 2, count: 3 })));
    expect(status).toHaveAttribute('role', 'status');
    expect(status).toHaveTextContent(tHe('bulk4.failedCount', { count: 1 }));
    expect(status).toHaveTextContent('פריט 3 — כבר הוחלט');
    expect(screen.queryAllByRole('checkbox', { checked: true })).toHaveLength(0);
  });

  it('recycle bin: an optional reason goes with all; Escape cancels and focus returns to the bar button', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: { action: 'bin', succeeded: 2, failed: 0, results: [{ id: id(1), ok: true }, { id: id(2), ok: true }] } })));
    renderQueue([card(1), card(2)]);
    select(1); select(2);
    const trigger = screen.getByRole('button', { name: tHe('bulk4.bin', { count: 2 }) });
    trigger.focus();
    fireEvent.click(trigger);
    let dialog = screen.getByRole('alertdialog', { name: tHe('bulk4.binTitle', { count: 2 }) });
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    dialog = screen.getByRole('alertdialog', { name: tHe('bulk4.binTitle', { count: 2 }) });
    const reason = within(dialog).getByRole('textbox', { name: HE['bulk4.reason'] });
    expect(reason).toHaveAccessibleDescription(HE['bulk4.reasonHint']);
    fireEvent.change(reason, { target: { value: 'כפילויות של סריקת לוי' } });
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: tHe('bulk4.binConfirm', { count: 2 }) })); });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ action: 'bin', ids: [id(1), id(2)], reason: 'כפילויות של סריקת לוי' });
    expect(await screen.findByText(tHe('bulk4.binnedCount', { done: 2, count: 2 }))).toHaveAttribute('role', 'status');
    expect(titles()).toEqual([]);
  });

  it('a request that fails outright stays in the dialog as an alert, and nothing leaves the queue', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: { code: 'unauthenticated', message: 'יש להתחבר' } }), { status: 401 }));
    renderQueue([card(1)]);
    select(1);
    fireEvent.click(screen.getByRole('button', { name: tHe('bulk4.reject', { count: 1 }) }));
    const dialog = screen.getByRole('alertdialog');
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: tHe('bulk4.rejectConfirm', { count: 1 }) })); });
    expect(await within(dialog).findByText('יש להתחבר')).toHaveAttribute('role', 'alert');
    expect(titles()).toEqual(['פריט 1']);
  });
});

describe('POST /api/items/bulk-decide', () => {
  const call = (body: unknown) => bulkDecide(new NextRequest('https://a.example/api/items/bulk-decide', { method: 'POST', body: JSON.stringify(body) }));
  const stored = (n: number, over: Record<string, unknown> = {}) => ({
    id: id(n), title: `T${n}`, status: 'pending', uploaded_by: null, reviewed_by: null, deleted_at: null, category: 'documents', description: null,
    community: null, provenance: null, keywords: [], language: null, period: null, origin_place: null, access: 'public', fields: [], ...over,
  });

  it('signed out: 401, and nothing is decided', async () => {
    m.volunteer.mockResolvedValue(null);
    expect((await call({ action: 'reject', ids: [id(1)] })).status).toBe(401);
    expect(m.review).not.toHaveBeenCalled(); expect(m.bin).not.toHaveBeenCalled();
  });

  it('refuses a malformed body: unknown action, no ids, more than 50, duplicates, a note on Reject', async () => {
    m.volunteer.mockResolvedValue({ id: 'expert', role: 'volunteer' });
    for (const body of [{ action: 'approve', ids: [id(1)] }, { action: 'reject', ids: [] }, { action: 'bin', ids: Array.from({ length: 51 }, (_, i) => id(i + 1)) },
      { action: 'bin', ids: [id(1), id(1)] }, { action: 'reject', ids: [id(1)], reason: 'x' }]) {
      expect((await call(body)).status).toBe(400);
    }
  });

  it('Reject: each record as stored, through the same decision and guard; one refusal never stops the rest', async () => {
    m.volunteer.mockResolvedValue({ id: 'expert', role: 'volunteer' });
    m.details = { [id(1)]: stored(1), [id(2)]: stored(2) }; // id(3) does not exist
    m.review.mockImplementation(async (input: { itemId: string }) => (input.itemId === id(2)
      ? { ok: false, code: 'invalid_transition', message: 'already decided' }
      : { ok: true, item: { id: input.itemId, status: 'rejected' } }));
    const body = await (await call({ action: 'reject', ids: [id(1), id(2), id(3)] })).json();
    expect(body.data).toMatchObject({ action: 'reject', succeeded: 1, failed: 2 });
    expect(body.data.results).toEqual([
      { id: id(1), ok: true, status: 200 },
      { id: id(2), ok: false, status: 409, error: { code: 'invalid_transition', message: 'already decided' } },
      expect.objectContaining({ id: id(3), ok: false, status: 404 }),
    ]);
    // Exactly the single Reject: the stored record, only the status set.
    expect(m.review.mock.calls[0][0]).toMatchObject({ itemId: id(1), status: 'rejected', title: 'T1', category: 'documents' });
  });

  it('bin: each through the same guard, with the actor and the shared reason recorded; a record the expert may not edit is refused alone', async () => {
    m.volunteer.mockResolvedValue({ id: 'expert', role: 'volunteer' });
    m.details = { [id(1)]: stored(1), [id(2)]: stored(2, { status: 'accepted', reviewed_by: 'someone-else', uploaded_by: 'another' }) };
    m.bin.mockResolvedValue(true);
    const body = await (await call({ action: 'bin', ids: [id(1), id(2)], reason: '  duplicates  ' })).json();
    expect(body.data.results[0]).toEqual({ id: id(1), ok: true, status: 200 });
    expect(body.data.results[1]).toMatchObject({ id: id(2), ok: false, status: 403 });
    expect(m.bin).toHaveBeenCalledTimes(1);
    expect(m.bin).toHaveBeenCalledWith(id(1), 'expert', 'duplicates');
  });
});

describe('pagination above and below the cards', () => {
  const many = Array.from({ length: 120 }, (_, i) => card(i + 1));

  it.each(['he', 'en'] as const)('%s: two navs with distinct labels, always on the same page, both move it', (lang) => {
    const tr = lang === 'he' ? tHe : tEn;
    const { container } = renderQueue(many, lang);
    const top = screen.getByRole('navigation', { name: tr('bulk4.pagesTop') });
    const bottom = screen.getByRole('navigation', { name: tr('bulk4.pagesBottom') });
    expect(top).not.toBe(bottom);
    // The top one sits above the cards, the bottom one below.
    const list = container.querySelector('[data-queue-card]')!.parentElement!;
    expect(top.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(list.compareDocumentPosition(bottom) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const pageText = (nav: HTMLElement) => within(nav).getByText((text) => text.startsWith(tr('review3.page', { page: 1, count: 3 }).slice(0, 3))).textContent;
    expect(pageText(top)).toBe(tr('review3.page', { page: 1, count: 3 }));
    expect(within(top).getByText(tr('bulk4.total', { count: 120 }))).toBeInTheDocument();
    expect(within(top).getByRole('button', { name: tr('review3.previous') })).toBeDisabled();
    fireEvent.click(within(top).getByRole('button', { name: tr('review3.next') }));
    expect(pageText(top)).toBe(tr('review3.page', { page: 2, count: 3 }));
    expect(pageText(bottom)).toBe(tr('review3.page', { page: 2, count: 3 }));
    fireEvent.click(within(bottom).getByRole('button', { name: tr('review3.next') }));
    expect(pageText(top)).toBe(tr('review3.page', { page: 3, count: 3 }));
    expect(within(bottom).getByRole('button', { name: tr('review3.next') })).toBeDisabled();
    for (const nav of [top, bottom]) for (const button of within(nav).getAllByRole('button')) expect(button.className).toMatch(/min-h-11/);
    expect(container.querySelectorAll('nav:not([aria-label])')).toHaveLength(0);
  });

  it('a filter change puts both back on page one; a single page shows neither', () => {
    renderQueue(many);
    fireEvent.click(within(screen.getByRole('navigation', { name: HE['bulk4.pagesTop'] })).getByRole('button', { name: HE['review3.next'] }));
    fireEvent.change(screen.getByRole('searchbox', { name: HE['review3.filterText'] }), { target: { value: 'פריט 1' } });
    // "פריט 1", "פריט 10".."19", "פריט 100".."120": 32 records, one page.
    expect(screen.queryByRole('navigation', { name: HE['bulk4.pagesTop'] })).toBeNull();
    expect(screen.queryByRole('navigation', { name: HE['bulk4.pagesBottom'] })).toBeNull();
  });
});
