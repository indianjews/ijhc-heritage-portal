import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReviewBulkTable } from '@/components/review-bulk-table';
import { MessagesProvider } from '@/lib/i18n/provider';
import { en } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
afterEach(() => { vi.unstubAllGlobals(); });

const json = (data: unknown) => new Response(JSON.stringify({ ok: true, data }), { status: 200 });
const record = (id: string, category: string | null) => ({
  id, title: `Record ${id}`, status: 'pending', category, community: null, provenance: null, language: null, period: null,
  origin_place: null, description: null, access: 'public', keywords: [], contributor_keywords: [], fields: [], analysis: null,
});
const rows = [
  { item: record('chosen', 'documents'), familyIds: [], candidates: [], suggestedCategory: null },
  { item: record('ai', null), familyIds: [], candidates: [], suggestedCategory: 'material_culture' },
  { item: record('none', null), familyIds: [], candidates: [], suggestedCategory: null },
];

function setup(catalogue: Record<string, string> = en) {
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => init?.method === 'POST'
    ? json({ results: [{ id: 'chosen', ok: true }, { id: 'ai', ok: true }] })
    : json({ vocabulary: [], items: rows }));
  vi.stubGlobal('fetch', fetcher);
  render(<MessagesProvider catalogue={catalogue}><ReviewBulkTable ids={['chosen', 'ai', 'none']} close={vi.fn()} completed={vi.fn()} /></MessagesProvider>);
  return fetcher;
}
const posted = (fetcher: ReturnType<typeof setup>) =>
  JSON.parse(fetcher.mock.calls.find(([, init]) => init?.method === 'POST')![1]!.body as string);

describe('bulk approval control', () => {
  it('starts unconfirmed with both choices disabled, counts rows with a manual or AI category', async () => {
    setup();
    const fill = await screen.findByRole('button', { name: 'Approve 2 & fill remaining empty fields from AI' });
    const plain = screen.getByRole('button', { name: 'Approve 2 without filling other AI fields' });
    const confirm = screen.getByRole('checkbox', { name: /^I understand: every selected record without a category/ });
    expect(confirm).not.toBeChecked();
    for (const button of [fill, plain]) {
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute('type', 'button');
      expect(button).toHaveClass('min-h-11');
      expect(button.className).not.toMatch(/outline-none/);
    }
    // Equal choices: the same classes, neither emphasised.
    expect(fill.className).toBe(plain.className);
    expect(confirm.closest('label')).toHaveClass('min-h-11');
    // The hint says which category the AI row will get; the other still needs one.
    expect(screen.getByText('No category chosen: the AI suggests Material Culture, which approval will use.')).toBeVisible();
    expect(screen.getAllByText(/category/i).some((el) => el.textContent === en['wb.categoryRequired'])).toBe(true);
    fireEvent.click(confirm);
    expect(fill).toBeEnabled();
    expect(plain).toBeEnabled();
    expect(fill).toHaveAccessibleDescription(en['review3.fillAiNote']);
    fireEvent.click(confirm);
    expect(fill).toBeDisabled();
  });

  it('“fill” sends both flags true for the approvable rows only', async () => {
    const fetcher = setup();
    fireEvent.click(await screen.findByRole('checkbox', { name: /^I understand/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve 2 & fill remaining empty fields from AI' }));
    await waitFor(() => expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true));
    const body = posted(fetcher);
    expect(body).toMatchObject({ adoptAiCategory: true, adoptAiOtherFields: true });
    expect(body.items.map((i: { id: string }) => i.id)).toEqual(['chosen', 'ai']);
    // The AI row goes with no category; the server fills it from a fresh read.
    expect(body.items[1].review.category).toBeNull();
    expect(body.items[1].review).not.toHaveProperty('suggestedCategory');
  });

  it('“without filling” sends adoptAiOtherFields false', async () => {
    const fetcher = setup();
    fireEvent.click(await screen.findByRole('checkbox', { name: /^I understand/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve 2 without filling other AI fields' }));
    await waitFor(() => expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true));
    expect(posted(fetcher)).toMatchObject({ adoptAiCategory: true, adoptAiOtherFields: false });
  });

  it('reads in Hebrew inside a named group', async () => {
    setup({ ...en, ...he });
    const group = await screen.findByRole('group', { name: 'אישור הרשומות שנבחרו' });
    expect(group).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'אישור 2 ומילוי השדות הריקים שנותרו מהבינה המלאכותית' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /^ידוע לי/ })).not.toBeChecked();
  });
});
