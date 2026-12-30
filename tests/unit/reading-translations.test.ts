// @vitest-environment node
import fs from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { normalizeReadingTranslations, readingTranslation, textFingerprint, READING_TRANSLATION_RULE } from '@/lib/ai/reading-translations';
import { aiPreviewFor, fillFromAi, type AiFillSource } from '@/lib/items/bulk-ai-fill';
import { approvalReview } from '@/lib/items/approval-body';

/**
 * PR #56: the reading's own Hebrew and English (same call), the reviewer's
 * language made without a click (once, cached, metered), and the text in an
 * item reaching `items` only by a person's act.
 */

const m = vi.hoisted(() => ({
  generateContent: vi.fn(),
  rpc: vi.fn(),
  volunteer: vi.fn(),
  translateInto: vi.fn(),
  loadTranslatable: vi.fn(),
  rows: [] as { field: string; value: string; source_hash: string }[],
  current: { status: 'pending', title: 'T' } as Record<string, unknown>,
}));
vi.mock('@google/genai', async () => {
  const actual = await vi.importActual<typeof import('@google/genai')>('@google/genai');
  return { ...actual, GoogleGenAI: class { models = { generateContent: m.generateContent }; files = { upload: vi.fn(), get: vi.fn(), delete: vi.fn() }; } };
});
vi.stubEnv('GEMINI_API_KEY', 'test-key');
vi.stubEnv('GEMINI_WEB_SEARCH', 'false');
vi.mock('@/lib/ai/spend', () => ({ meteredClient: <T,>(c: T) => c, isSpendCapReached: (e: { code?: string }) => e?.code === 'cap_reached' }));
vi.mock('@/lib/supabase/server', () => ({
  getCurrentVolunteer: m.volunteer,
  createServerSupabase: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'expert' } } }) },
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const k of ['select', 'eq', 'is']) chain[k] = () => chain;
      chain.maybeSingle = async () => ({ data: table === 'items' ? { id: 'item-1', uploaded_by: null, reviewed_by: null, ...m.current } : null, error: null });
      chain.insert = async () => ({ error: null });
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: table === 'item_translations' ? m.rows : [], error: null });
      return chain;
    },
    rpc: (name: string, params: unknown) => ({ maybeSingle: () => m.rpc(name, params) }),
  }),
}));
vi.mock('@/lib/translate', () => ({ loadTranslatable: m.loadTranslatable, translateRecordInto: m.translateInto }));
vi.mock('@/lib/items/review-guard', () => ({ reviewGuard: async () => null }));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t: (key: string) => key }) }));

const { createGeminiProvider, resetSearchPause } = await import('@/lib/ai/gemini');
const { buildInstructions } = await import('@/lib/ai/prompt');
const { reviewItem } = await import('@/lib/items/mutations');
const route = await import('@/app/api/items/[id]/reviewer-translation/route');
const { sourceHash } = await import('@/lib/translate/plan');

describe('the reading’s own translations (pure)', () => {
  it('keeps strings for fields the reading has, within limits, with a fingerprint of the source', () => {
    const t = normalizeReadingTranslations(
      { he: { summary: ' כתובה ', ocrText: 'שלום', extra: 'x' }, en: { summary: 7, ocrText: '  ' }, fr: { summary: 'non' } },
      { summary: 'A ketubah', ocrText: null },
    )!;
    expect(t.he).toEqual({ summary: 'כתובה' }); // no OCR in the reading: its "translation" is dropped
    expect(t.en).toBeUndefined();
    expect(t.sourceHash).toEqual({ summary: textFingerprint('A ketubah') });
    expect(normalizeReadingTranslations('nope', { summary: 'x' })).toBeNull();
    expect(normalizeReadingTranslations({ he: {} }, { summary: 'x' })).toBeNull();
  });
  it('shows a line only while it still matches the text: a corrected OCR text has no stale translation', () => {
    const t = normalizeReadingTranslations({ he: { ocrText: 'שלום לכם' } }, { ocrText: 'Shalom to you' });
    expect(readingTranslation(t, 'he', 'ocrText', 'Shalom   to you')).toBe('שלום לכם'); // whitespace does not matter
    expect(readingTranslation(t, 'he', 'ocrText', 'Shalom to all of you')).toBeNull();
    expect(readingTranslation(t, 'en', 'ocrText', 'Shalom to you')).toBeNull();
  });
});

describe('one Gemini call carries them', () => {
  beforeEach(() => { m.generateContent.mockReset(); resetSearchPause(); });
  const answer = (extra: Record<string, unknown>) => ({ text: JSON.stringify({ summary: 'A letter.', keywords: [], fields: [], ocrText: 'Dear Sarah', ...extra }), candidates: [{ finishReason: 'STOP' }] });
  const analyse = () => createGeminiProvider().analyze({ bytes: new Uint8Array(10), mimeType: 'image/jpeg', fileName: 'l.jpg', title: '' });

  it('the rule is in the instructions, the schema offers (not requires) `translations`; normalised; out of raw', async () => {
    m.generateContent.mockResolvedValue(answer({ translations: { he: { summary: 'מכתב.', ocrText: 'שרה היקרה' } } }));
    const result = await analyse();
    expect(m.generateContent).toHaveBeenCalledTimes(1);
    const config = m.generateContent.mock.calls[0][0].config;
    expect(config.systemInstruction).toContain(READING_TRANSLATION_RULE);
    expect(config.responseSchema.properties.translations).toBeDefined();
    expect(config.responseSchema.required ?? []).not.toContain('translations');
    expect(result.translations).toMatchObject({ he: { summary: 'מכתב.', ocrText: 'שרה היקרה' } });
    expect(JSON.stringify(result.raw)).not.toContain('שרה היקרה');
  });
  it('a reading without them is still a reading', async () => {
    m.generateContent.mockResolvedValue(answer({}));
    expect((await analyse()).translations).toBeNull();
  });
  it('the rule names Hebrew and English and that it is not published', () => {
    expect(buildInstructions([] as never)).toContain('`translations.he` and `translations.en`');
    expect(READING_TRANSLATION_RULE).toMatch(/not published/);
  });
});

describe('the text in an item: only by a person', () => {
  const reading = (over: Record<string, unknown> = {}) => ({
    status: 'succeeded', provider: 'gemini', off_topic: false, summary: null, suggested_category: null, suggested_community: null,
    language: 'Hebrew', suggested_period: null, suggested_origin: null, keywords: [], ocr_text: 'שלום', ocr_text_corrected: null, ...over,
  }) as AiFillSource['analysis'];

  it('“with AI suggestions” fills an empty item text from the reading (corrected first); “without” never does', () => {
    const base = { title: 'T', keywords: [], fields: [] };
    expect(fillFromAi(base, { analysis: reading({ ocr_text_corrected: 'שלום לכם' }), fields: [] }, [], { adoptAiCategory: true, adoptAiOtherFields: true }).review)
      .toMatchObject({ itemText: 'שלום לכם', itemTextLang: 'Hebrew' });
    expect(fillFromAi(base, { analysis: reading(), fields: [] }, [], { adoptAiCategory: false, adoptAiOtherFields: false }).review).not.toHaveProperty('itemText');
    // A record that already has text keeps it.
    expect(fillFromAi({ ...base, itemText: 'Mine' }, { analysis: reading(), fields: [] }, [], { adoptAiCategory: true, adoptAiOtherFields: true }).review.itemText).toBe('Mine');
    expect(aiPreviewFor(base, { analysis: reading(), fields: [] }, [])).toMatchObject({ itemText: 'שלום' });
  });

  it('the approval body carries the record’s own item text back, so neither choice clears or replaces it', () => {
    const item = { title: 'T', description: null, community: null, provenance: null, language: null, period: null, origin_place: null, fields: [] };
    expect(approvalReview({ item: { ...item, item_text: 'Mine', item_text_lang: 'he' }, familyIds: [] }, { category: '', access: 'public', keywords: [] }))
      .toMatchObject({ itemText: 'Mine', itemTextLang: 'he' });
    expect(approvalReview({ item, familyIds: [] }, { category: '', access: 'public', keywords: [] })).not.toHaveProperty('itemText');
  });

  describe('saving', () => {
    beforeEach(() => { m.rpc.mockReset(); m.volunteer.mockResolvedValue({ id: 'expert', role: 'volunteer' }); });
    const input = (over: Record<string, unknown> = {}) => ({ itemId: 'item-1', status: 'accepted', title: 'T', category: 'documents', description: null, community: null,
      provenance: null, keywords: [], language: null, period: null, originPlace: null, access: 'public', fields: [], ...over }) as never;

    it('no item text in the decision → the unchanged review_item', async () => {
      m.rpc.mockResolvedValue({ data: { id: 'item-1', status: 'accepted' }, error: null });
      await reviewItem(input());
      expect(m.rpc.mock.calls.map(([name]) => name)).toEqual(['review_item']);
    });
    it('an adopted item text → review_item_with_text, in one call', async () => {
      m.rpc.mockResolvedValue({ data: { id: 'item-1', status: 'accepted' }, error: null });
      await reviewItem(input({ itemText: { text: 'שלום', lang: 'he' } }));
      expect(m.rpc).toHaveBeenCalledWith('review_item_with_text', expect.objectContaining({ p_item_text: 'שלום', p_item_text_lang: 'he', p_status: 'accepted' }));
    });
    it('before 0059 the decision is still saved (the old function), the text is not', async () => {
      m.rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202' } }).mockResolvedValueOnce({ data: { id: 'item-1', status: 'accepted' }, error: null });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const outcome = await reviewItem(input({ itemText: { text: 'שלום', lang: 'he' } }));
      expect(outcome.ok).toBe(true);
      expect(m.rpc.mock.calls.map(([name]) => name)).toEqual(['review_item_with_text', 'review_item']);
      warn.mockRestore();
    });
  });
});

describe('/api/items/[id]/reviewer-translation', () => {
  const ctx = { params: Promise.resolve({ id: 'item-1' }) };
  const record = { id: 'item-1', language: 'English', title: 'A letter', description: 'From Cochin', transcript: 'Dear Sarah', item_text: null };
  beforeEach(() => {
    m.volunteer.mockResolvedValue({ id: 'expert', role: 'volunteer' });
    m.loadTranslatable.mockResolvedValue(record);
    m.translateInto.mockReset();
    m.rows = [{ field: 'title', value: 'מכתב', source_hash: sourceHash('A letter') }, { field: 'description', value: 'ישן', source_hash: sourceHash('Changed since') }];
  });

  it('GET: what is stored and still current, and what is missing; never the model', async () => {
    const body = await (await route.GET(new NextRequest('https://a.example/x?lang=he'), ctx)).json();
    expect(body.data).toEqual({ lang: 'he', itemLanguage: 'English', values: { title: 'מכתב' }, missing: ['description', 'transcript'] });
    expect(m.translateInto).not.toHaveBeenCalled();
  });
  it('POST: the reviewer’s language only; the cap is said, not hidden', async () => {
    m.translateInto.mockResolvedValue({ lang: 'he', values: {}, machine: false, unavailable: true, cap: true });
    const body = await (await route.POST(new NextRequest('https://a.example/x', { method: 'POST', body: JSON.stringify({ lang: 'he' }) }), ctx)).json();
    expect(m.translateInto).toHaveBeenCalledWith('item-1', 'he', expect.objectContaining({ deadline: expect.any(Number) }));
    expect(body.data).toMatchObject({ cap: true, unavailable: true });
  });
  it('signed out: 401; another language: 400', async () => {
    m.volunteer.mockResolvedValue(null);
    expect((await route.GET(new NextRequest('https://a.example/x?lang=he'), ctx)).status).toBe(401);
    m.volunteer.mockResolvedValue({ id: 'expert', role: 'volunteer' });
    expect((await route.GET(new NextRequest('https://a.example/x?lang=fr'), ctx)).status).toBe(400);
  });
});

describe('privacy', () => {
  it('/api/analyze never sends the reading’s translations to a browser; /api/items never takes them from one', () => {
    expect(fs.readFileSync('src/app/api/analyze/route.ts', 'utf8')).toContain('translations: _translations');
    expect(fs.readFileSync('src/lib/items/mutations.ts', 'utf8')).toContain('delete copy.translations');
  });
  it('the public record page reads no reading at all: only items.item_text and published translations', () => {
    const page = fs.readFileSync('src/app/portal/[id]/page.tsx', 'utf8');
    expect(page).not.toMatch(/ai_analyses|ocr_text|ocrText|reviewer-translation/);
    // The record overlay still drops the reading's text (volunteer-only); item_text is the published field.
    expect(fs.readFileSync('src/lib/translate/render.ts', 'utf8')).toContain("if (field === 'transcript') return false");
  });
});

describe('migration 0059', () => {
  const sql = fs.readFileSync('supabase/migrations/0059_item_text_and_reading_translations.sql', 'utf8');
  it('adds the published item text, its translation field, the reading’s translations and the one-transaction review', () => {
    expect(sql).toMatch(/add column if not exists item_text text/);
    expect(sql).toMatch(/'transcript', 'item_text'\n/);
    expect(sql).toMatch(/ai_analyses[\s\S]*add column if not exists translations jsonb/);
    expect(sql).toMatch(/security invoker/);
    expect(sql).toMatch(/revoke all on function public\.review_item_with_text[\s\S]*from public, anon/);
    expect(sql).not.toMatch(/security definer/);
  });
  it('leaves the reading’s text (`transcript`) volunteer-only: the 0024 policy is not touched', () => {
    expect(sql).not.toMatch(/item_translations_follow_the_item/);
  });
});
