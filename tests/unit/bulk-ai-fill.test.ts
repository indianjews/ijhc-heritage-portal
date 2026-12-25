// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { aiPreviewFor, fillFromAi, suggestedCategoryOf, usableReading, type AiFillSource } from '@/lib/items/bulk-ai-fill';

const mocks = vi.hoisted(() => ({
  actor: vi.fn(), item: vi.fn(), review: vi.fn(), ensure: vi.fn(), vocabulary: vi.fn(), candidates: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({ getCurrentVolunteer: mocks.actor }));
vi.mock('@/lib/items/queries', () => ({ getItemDetail: mocks.item, readReviewCandidates: mocks.candidates }));
vi.mock('@/lib/items/mutations', () => ({ reviewItem: mocks.review, binItem: vi.fn() }));
vi.mock('@/lib/vocabulary/load', () => ({ readVocabulary: mocks.vocabulary }));
vi.mock('@/lib/vocabulary/queries', () => ({ listItemFamilyIds: async () => [] }));
vi.mock('@/lib/vocabulary/mutations', () => ({ ensureKeywords: mocks.ensure, setItemFamilies: vi.fn() }));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t: (key: string) => key }) }));
vi.mock('@/lib/problems/record', () => ({ recordProblem: vi.fn() }));
const batch = await import('@/app/api/items/bulk-review/route');

const VOCAB = [{ term: 'Wedding', variants: ['Weddings'] }, { term: 'Synagogue', variants: [] }];
const reading = (extra: Record<string, unknown> = {}) => ({
  status: 'succeeded', provider: 'gemini', off_topic: false,
  summary: 'A wedding in Bombay, 1954.', suggested_category: 'material_culture', suggested_community: 'bene_israel',
  language: 'Marathi', suggested_period: '1950s', suggested_origin: 'Bombay',
  keywords: ['weddings', 'brand-new AI word', 'Synagogue'], ...extra,
}) as AiFillSource['analysis'];
const aiFields = [
  { field_key: 'maker', value: 'Studio Lal', source: 'ai' as const },
  { field_key: 'maker', value: 'Second', source: 'ai' as const },
];
const emptyReview = () => ({
  title: 'Record', category: '', description: '   ', community: null, provenance: null, keywords: [],
  language: null, period: '', originPlace: null, access: 'public', fields: [],
});

describe('fillFromAi', () => {
  it('true/true fills every empty field, and only from known vocabulary', () => {
    const { review, filled } = fillFromAi(emptyReview(), { analysis: reading(), fields: aiFields }, VOCAB, { adoptAiCategory: true, adoptAiOtherFields: true });
    expect(review).toMatchObject({
      category: 'material_culture', description: 'A wedding in Bombay, 1954.', community: 'bene_israel',
      language: 'Marathi', period: '1950s', originPlace: 'Bombay', keywords: ['Wedding', 'Synagogue'],
    });
    // The unknown word never becomes a term; the variant resolves to its preferred spelling.
    expect(review.keywords).not.toContain('brand-new AI word');
    expect(filled).toEqual(['category', 'description', 'language', 'period', 'originPlace', 'community', 'keywords', 'fields.maker']);
    expect(review.fields).toEqual([{ key: 'maker', value: 'Studio Lal' }]);
  });

  it('true/false fills only the category', () => {
    const { review, filled } = fillFromAi(emptyReview(), { analysis: reading(), fields: aiFields }, VOCAB, { adoptAiCategory: true, adoptAiOtherFields: false });
    expect(filled).toEqual(['category']);
    expect(review).toMatchObject({ category: 'material_culture', description: '   ', keywords: [], period: '', fields: [] });
  });

  it('false/false fills nothing, and turns an empty category into null', () => {
    const { review, filled } = fillFromAi(emptyReview(), { analysis: reading(), fields: aiFields }, VOCAB, { adoptAiCategory: false, adoptAiOtherFields: false });
    expect(filled).toEqual([]);
    expect(review.category).toBeNull();
    expect(review.description).toBe('   ');
  });

  it('never overwrites a value that has text, a chosen tag, or a held catalogue field', () => {
    const kept = {
      ...emptyReview(), category: 'documents', description: 'Mine', community: 'cochin', language: 'Hebrew',
      period: '1920s', originPlace: 'Cochin', keywords: ['Synagogue'], fields: [{ key: 'maker', value: 'Expert' }],
    };
    const { review, filled } = fillFromAi(kept, { analysis: reading(), fields: aiFields }, VOCAB, { adoptAiCategory: true, adoptAiOtherFields: true });
    expect(filled).toEqual([]);
    expect(review).toEqual(kept);
  });

  it.each([
    ['a simulated reading', { provider: 'mock' }],
    ['a failed reading', { status: 'failed' }],
    ['a queued reading', { status: 'queued' }],
    ['an off-topic reading', { off_topic: true }],
  ])('skips %s entirely', (_, extra) => {
    const { review, filled } = fillFromAi(emptyReview(), { analysis: reading(extra), fields: aiFields }, VOCAB, { adoptAiCategory: true, adoptAiOtherFields: true });
    expect(filled).toEqual([]);
    expect(review.category).toBeNull();
    expect(suggestedCategoryOf(reading(extra))).toBeNull();
    expect(usableReading(reading(extra))).toBe(false);
  });

  it('rejects values outside the allowed lists and cuts long text to the review limits', () => {
    const { review, filled } = fillFromAi(emptyReview(), {
      analysis: reading({ suggested_category: 'not-a-category', suggested_community: 'atlantis', summary: 'x'.repeat(5000), language: 'l'.repeat(80), suggested_period: 'p'.repeat(200), suggested_origin: 'o'.repeat(300) }),
      fields: [],
    }, VOCAB, { adoptAiCategory: true, adoptAiOtherFields: true });
    expect(review.category).toBeNull();
    expect(review.community).toBeNull();
    expect(filled).not.toContain('category');
    expect((review.description as string).length).toBe(4000);
    expect((review.language as string).length).toBe(60);
    expect((review.period as string).length).toBe(120);
    expect((review.originPlace as string).length).toBe(200);
  });

  it('ignores catalogue fields that are not the AI’s, are columns, or are not valid values', () => {
    const { filled } = fillFromAi(emptyReview(), {
      analysis: reading({ keywords: [] }),
      fields: [
        { field_key: 'maker', value: 'By hand', source: 'contributor' },
        { field_key: 'period', value: '1950s', source: 'ai' },
        { field_key: 'not_a_field', value: 'x', source: 'ai' },
      ],
    }, VOCAB, { adoptAiCategory: false, adoptAiOtherFields: true });
    expect(filled.filter((f) => f.startsWith('fields.'))).toEqual([]);
  });
});

const id = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const detail = (extra: Record<string, unknown> = {}) => ({
  id, status: 'pending', uploaded_by: null, reviewed_by: null, deleted_at: null, title: 'Record',
  analysis: reading(), fields: aiFields, ...extra,
});
function request(body: unknown) { return new NextRequest('https://example.test/api/items/bulk-review', { method: 'POST', body: JSON.stringify(body) }); }

describe('POST /api/items/bulk-review with AI fill', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.actor.mockResolvedValue({ id: 'expert', role: 'volunteer' });
    mocks.item.mockResolvedValue(detail());
    mocks.vocabulary.mockResolvedValue(VOCAB);
    mocks.ensure.mockImplementation(async (terms: string[]) => terms);
    // Stop before publication side effects; the input is what is under test.
    mocks.review.mockResolvedValue({ ok: false, code: 'invalid_transition', message: 'stop' });
  });

  it('fills from a fresh read, ignoring AI values the browser sends, and records ai_filled', async () => {
    const forged = { ...emptyReview(), suggested_category: 'documents', aiFilled: ['everything'] };
    await batch.POST(request({ adoptAiCategory: true, adoptAiOtherFields: true, items: [{ id, review: forged }] }));
    expect(mocks.item).toHaveBeenCalledWith(id);
    const input = mocks.review.mock.calls[0][0];
    expect(input).toMatchObject({ category: 'material_culture', description: 'A wedding in Bombay, 1954.', community: 'bene_israel', keywords: ['Wedding', 'Synagogue'] });
    expect(input.fields).toEqual([{ key: 'maker', value: 'Studio Lal' }]);
    expect(input.aiFilled).toEqual(['category', 'description', 'language', 'period', 'originPlace', 'community', 'keywords', 'fields.maker']);
    // Only known terms ever reach the function that can create vocabulary.
    expect(mocks.ensure).toHaveBeenCalledWith(['Wedding', 'Synagogue']);
  });

  it('defaults both flags to false: nothing filled, and an empty category is category_required', async () => {
    const response = await batch.POST(request({ items: [{ id, review: emptyReview() }, { id: other, review: { ...emptyReview(), category: 'documents' } }] }));
    const { data } = await response.json();
    expect(data.results.map((r: { status: number }) => r.status)).toEqual([400, 409]);
    expect(data.results[0].error.code).toBe('category_required');
    expect(mocks.review).toHaveBeenCalledTimes(1);
    expect(mocks.review.mock.calls[0][0]).toMatchObject({ itemId: other, category: 'documents', aiFilled: [] });
    expect(mocks.vocabulary).not.toHaveBeenCalled();
  });

  it('true/false adopts only the category', async () => {
    await batch.POST(request({ adoptAiCategory: true, adoptAiOtherFields: false, items: [{ id, review: emptyReview() }] }));
    const input = mocks.review.mock.calls[0][0];
    expect(input).toMatchObject({ category: 'material_culture', description: '', keywords: [], aiFilled: ['category'] });
    expect(input.fields).toEqual([]);
  });

  it('a row with neither a category nor a usable AI one fails alone; the others proceed', async () => {
    mocks.item.mockImplementation(async (itemId: string) => itemId === id ? detail({ analysis: reading({ provider: 'mock' }) }) : detail({ id: other }));
    const response = await batch.POST(request({ adoptAiCategory: true, adoptAiOtherFields: true, items: [{ id, review: emptyReview() }, { id: other, review: emptyReview() }] }));
    const { data } = await response.json();
    expect(data.results[0]).toMatchObject({ id, status: 400, error: { code: 'category_required' } });
    expect(data.results[0].aiFilled).toBeUndefined();
    expect(mocks.review).toHaveBeenCalledTimes(1);
    expect(mocks.review.mock.calls[0][0]).toMatchObject({ itemId: other, category: 'material_culture' });
  });

  it('rejects flags that are not booleans', async () => {
    expect((await batch.POST(request({ adoptAiCategory: 'yes', items: [{ id, review: emptyReview() }] }))).status).toBe(400);
    expect(mocks.review).not.toHaveBeenCalled();
  });

  it('GET answers each row’s usable suggested category, or null', async () => {
    mocks.candidates.mockResolvedValue([]);
    mocks.item.mockImplementation(async (itemId: string) => itemId === id ? detail() : detail({ id: other, analysis: reading({ off_topic: true }) }));
    const url = `https://example.test/api/items/bulk-review?id=${id}&id=${other}`;
    const { data } = await (await batch.GET(new NextRequest(url))).json();
    expect(data.items.map((row: { suggestedCategory: string | null }) => row.suggestedCategory)).toEqual(['material_culture', null]);
    // The browser still gets no reading text it does not need.
    expect(data.items[0].item.analysis).toEqual({ keywords: reading()!.keywords });
  });
});

describe('the Approve dialog’s preview (PR #52)', () => {
  it('aiPreviewFor names exactly what “with AI suggestions” would write — empty fields only, known tags only', () => {
    const preview = aiPreviewFor({ ...emptyReview(), description: 'Mine' }, { analysis: reading(), fields: aiFields }, VOCAB);
    expect(preview).toMatchObject({ category: 'material_culture', community: 'bene_israel', language: 'Marathi', period: '1950s', originPlace: 'Bombay', keywords: ['Wedding', 'Synagogue'] });
    expect(preview).not.toHaveProperty('description'); // it has text: never replaced
    expect(aiPreviewFor(emptyReview(), { analysis: reading({ off_topic: true }), fields: [] }, VOCAB)).toBeNull();
    expect(aiPreviewFor(emptyReview(), { analysis: null, fields: [] }, VOCAB)).toBeNull();
  });

  it('GET adds each row’s preview, computed on the server from a fresh read; nothing when the reading adds nothing', async () => {
    vi.resetAllMocks();
    mocks.actor.mockResolvedValue({ id: 'expert', role: 'volunteer' });
    mocks.vocabulary.mockResolvedValue(VOCAB);
    mocks.candidates.mockResolvedValue([]);
    mocks.item.mockImplementation(async (itemId: string) => itemId === id
      ? { ...detail(), description: null, category: null, keywords: [], access: 'public' }
      : { ...detail({ id: other, analysis: null }), keywords: [], access: 'public' });
    const { data } = await (await batch.GET(new NextRequest(`https://example.test/api/items/bulk-review?id=${id}&id=${other}`))).json();
    expect(data.items[0].aiPreview).toMatchObject({ category: 'material_culture', description: 'A wedding in Bombay, 1954.', keywords: ['Wedding', 'Synagogue'] });
    expect(data.items[1].aiPreview).toBeNull();
  });
});

describe('reviewItem records what the AI filled', () => {
  it('adds ai_filled to the item event only when something was filled', async () => {
    vi.resetModules();
    const inserted: Record<string, unknown>[] = [];
    const supabase = {
      auth: { getUser: async () => ({ data: { user: { id: 'expert' } } }) },
      from: (table: string) => table === 'item_events'
        ? { insert: async (row: Record<string, unknown>) => { inserted.push(row); return { error: null }; } }
        : { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id, status: 'pending', uploaded_by: null, reviewed_by: null, deleted_at: null }, error: null }) }) }) },
      rpc: () => ({ maybeSingle: async () => ({ data: { id, status: 'accepted' }, error: null }) }),
    };
    vi.doMock('@/lib/supabase/server', () => ({ createServerSupabase: async () => supabase, getCurrentVolunteer: async () => ({ id: 'expert', role: 'volunteer' }) }));
    vi.doUnmock('@/lib/items/mutations');
    const { reviewItem } = await import('@/lib/items/mutations');
    const base = { itemId: id, status: 'accepted' as const, title: 'Record', category: 'documents' as const, description: null, community: null, provenance: null, keywords: [], language: null, period: null, originPlace: null, access: 'public' as const, fields: [] };
    await reviewItem({ ...base, aiFilled: ['category', 'description'] });
    await reviewItem(base);
    expect((inserted[0].changes as Record<string, unknown>).ai_filled).toEqual(['category', 'description']);
    expect(inserted[1].changes).not.toHaveProperty('ai_filled');
  });
});
