import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextRequest } from 'next/server';
import { en, format, type MessageKey } from '@/lib/i18n/messages';
import { MessagesProvider } from '@/lib/i18n/provider';

/**
 * 17.12.2026, E-M4NP4Y "Gemini returned an empty response.": the empty
 * answer now says why; the queue retries transient failures twice before
 * failing a reading; and experts can send failed readings back to the queue
 * from /review/upload-status (0049). Gemini is mocked: no live call.
 */

const t = (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars);

const generateContent = vi.fn();
vi.mock('@google/genai', async () => {
  const actual = await vi.importActual<typeof import('@google/genai')>('@google/genai');
  return { ...actual, GoogleGenAI: class { models = { generateContent }; files = { upload: vi.fn(), get: vi.fn(), delete: vi.fn() }; } };
});
vi.stubEnv('GEMINI_API_KEY', 'test-key');
vi.stubEnv('GEMINI_WEB_SEARCH', 'off');

const m = vi.hoisted(() => ({
  analyze: vi.fn(),
  problems: [] as Record<string, unknown>[],
  updates: [] as { table: string; values: Record<string, unknown>; filters: [string, unknown][] }[],
  who: null as null | { id: string; role: string },
  rpc: { data: 2 as unknown, error: null as null | { code?: string; message: string } },
  rpcCalls: [] as Record<string, unknown>[],
  push: vi.fn(),
  status: null as unknown,
  retryable: [] as string[],
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: m.push, refresh: vi.fn() }), usePathname: () => '/review/upload-status', redirect: vi.fn() }));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t, language: { code: 'en' } }) }));
vi.mock('@/lib/ai/spend', () => ({
  meteredClient: <T,>(c: T) => c,
  isSpendCapReached: (e: unknown) => (e as { code?: string } | null)?.code === 'cap_reached',
  readSpendToday: async () => ({ capped: false, usd: 0, capUsd: 50, recorded: true }),
}));
vi.mock('@/lib/ai', () => ({ getAIProvider: () => ({ analyze: m.analyze }) }));
vi.mock('@/lib/vocabulary/load', () => ({ loadVocabulary: async () => [] }));
vi.mock('@/lib/vocabulary/mutations', () => ({ recordCandidates: vi.fn() }));
vi.mock('@/lib/problems/record', () => ({ recordProblem: vi.fn(async (p: Record<string, unknown>) => { m.problems.push(p); }) }));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminSupabase: () => ({
    storage: { from: () => ({ download: async () => ({ data: new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], { type: 'application/pdf' }), error: null }) }) },
    from: (table: string) => {
      const entry = { table, values: {} as Record<string, unknown>, filters: [] as [string, unknown][] };
      const c = {
        update: (values: Record<string, unknown>) => { entry.values = values; m.updates.push(entry); return c; },
        eq: (k: string, v: unknown) => { entry.filters.push([k, v]); return c; },
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ error: null, count: 1 }).then(ok),
      };
      return c;
    },
  }),
}));
vi.mock('@/lib/supabase/server', () => ({
  getCurrentProfile: async () => m.who,
  getCurrentVolunteer: async () => (m.who && ['volunteer', 'admin'].includes(m.who.role) ? m.who : null),
  createServerSupabase: async () => ({
    rpc: async (name: string, args: Record<string, unknown>) => { m.rpcCalls.push({ name, ...args }); return m.rpc; },
  }),
}));
vi.mock('@/lib/batches/queries', () => ({ readUploadStatus: async () => m.status, readRetryableItems: async () => m.retryable }));
vi.mock('@/lib/items/queue-runs', () => ({ readLatestQueueRuns: async () => null }));

const { EmptyModelResponse, emptyResponseDetails, isTransientAiError, QUEUE_AUTO_RETRIES } = await import('@/lib/ai/model-errors');
const { createGeminiProvider } = await import('@/lib/ai/gemini');
const { readInBackground } = await import('@/lib/items/background-reading');
const { POST: retryRoute } = await import('@/app/api/archive-batches/[id]/retry/route');
const { RetryAiButton } = await import('@/components/retry-ai-button');
const { default: UploadStatusPage } = await import('@/app/review/upload-status/page');

const BATCH = '7f8c1b2e-0d4a-4b6e-9a51-2f3c4d5e6f70';
const ITEM = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
const OTHER = '2c3d4e5f-6071-4b8c-9d0e-1f2a3b4c5d6e';

beforeEach(() => {
  cleanup();
  generateContent.mockReset(); m.analyze.mockReset();
  m.problems = []; m.updates = []; m.who = null; m.rpc = { data: 2, error: null }; m.rpcCalls = []; m.push.mockClear(); m.status = null; m.retryable = [ITEM, OTHER];
});

// ── what an empty answer says ──────────────────────────────────────────────
describe('an empty Gemini answer explains itself', () => {
  const empty = (extra: Record<string, unknown> = {}) => ({
    text: '', candidates: [{ finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1812, candidatesTokenCount: 0, thoughtsTokenCount: 7998 }, ...extra,
  });
  const analyze = () => createGeminiProvider().analyze({
    bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), mimeType: 'image/jpeg', fileName: 'poster.jpg', title: 'Poster', vocabulary: [],
  });

  it('names the finish reason, the block reason and the tokens', async () => {
    generateContent.mockResolvedValue(empty({ promptFeedback: { blockReason: 'OTHER', blockReasonMessage: 'Unspecified' } }));
    const error = await analyze().then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(EmptyModelResponse);
    expect((error as Error).message).toMatch(/^Gemini returned an empty response \(model [^;]+; finishReason STOP; blockReason OTHER; blockReasonMessage "Unspecified"; candidates 1; tokens prompt 1812 \/ output 0 \/ thinking 7998\)\.$/);
  });

  it('an answer that filled the output budget says so, with its tokens, instead of "empty"', async () => {
    generateContent.mockResolvedValue(empty({ candidates: [{ finishReason: 'MAX_TOKENS' }] }));
    const error = await analyze().then(() => null, (e: unknown) => e);
    expect(error).not.toBeInstanceOf(EmptyModelResponse);
    expect((error as Error).message).toMatch(/longer than one answer can hold.*tokens prompt 1812 \/ output 0 \/ thinking 7998/);
  });

  it('collects blocked safety categories, and copes with a response with no candidates at all', () => {
    expect(emptyResponseDetails({ candidates: [{ finishReason: 'SAFETY', safetyRatings: [{ category: 'HARM_CATEGORY_X', blocked: true }, { category: 'OK', blocked: false }] }] }, 'm'))
      .toMatchObject({ finishReason: 'SAFETY', blockedCategories: ['HARM_CATEGORY_X'], candidates: 1 });
    expect(emptyResponseDetails({}, 'm')).toMatchObject({ finishReason: null, blockReason: null, candidates: 0, promptTokens: null });
  });
});

describe('which failures are worth another try', () => {
  const emptyWith = (over: Record<string, unknown>) => new EmptyModelResponse({ ...emptyResponseDetails({}, 'm'), ...over });
  it.each([
    ['an empty answer for no stated reason', emptyWith({ finishReason: 'STOP' }), true],
    ['an empty answer with no finish reason', emptyWith({}), true],
    ['a blocked prompt', emptyWith({ blockReason: 'SAFETY' }), false],
    ['an unsafe answer', emptyWith({ finishReason: 'SAFETY' }), false],
    ['an answer too long to hold', emptyWith({ finishReason: 'MAX_TOKENS' }), false],
    ['429', Object.assign(new Error('quota'), { status: 429 }), true],
    ['503', Object.assign(new Error('x'), { status: 503 }), true],
    ['500', Object.assign(new Error('x'), { status: 500 }), true],
    ['RESOURCE_EXHAUSTED', new Error('got status: RESOURCE_EXHAUSTED'), true],
    ['a reset connection', Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }), true],
    ['our own time limit', Object.assign(new Error('The reading ran out of time.'), { name: 'TimeoutError' }), true],
    ['400 bad request', Object.assign(new Error('bad'), { status: 400 }), false],
    ['malformed JSON', new SyntaxError('Unexpected token'), false],
    ['the spend cap', Object.assign(new Error('cap'), { code: 'cap_reached' }), false],
  ])('%s → %s', (_name, error, expected) => {
    expect(isTransientAiError(error)).toBe(expected);
  });
});

// ── the queue's automatic retries ──────────────────────────────────────────
describe('a queued reading that fails for a transient reason goes back to the queue — twice', () => {
  const read = (retryCount: number, autoRetry = true) => readInBackground({
    autoRetry, itemId: 'item-1', title: 'Poster',
    files: [{ fileId: 'file-1', storagePath: 'p/poster.pdf', fileName: 'poster.pdf', analysisId: 'a-1', retryCount, lastRetryAt: '2026-12-17T10:00:00Z' }],
  });
  const reading = () => m.updates.filter((u) => u.table === 'ai_analyses').at(-1)!;
  const transient = () => new EmptyModelResponse({ ...emptyResponseDetails({ candidates: [{ finishReason: 'STOP' }] }, 'gemini-x') });

  it('first and second failure: queued again, counted, under the same lease — and the reasons logged', async () => {
    expect(QUEUE_AUTO_RETRIES).toBe(2);
    m.analyze.mockRejectedValue(transient());
    await read(0);
    expect(reading().values).toMatchObject({ status: 'queued', retry_count: 1 });
    expect(reading().values.error).toMatch(/^A temporary failure; trying again in the next run \(attempt 2 of 3, E-[A-Z0-9]+\)\.$/);
    expect(reading().filters).toEqual(expect.arrayContaining([['id', 'a-1'], ['retry_count', 0], ['last_retry_at', '2026-12-17T10:00:00Z']]));
    expect(m.problems[0]).toMatchObject({ place: 'background reading (will retry)' });
    expect(String(m.problems[0].message)).toContain('finishReason STOP');
    await read(1);
    expect(reading().values).toMatchObject({ status: 'queued', retry_count: 2 });
  });

  it('third failure: failed, with its code', async () => {
    m.analyze.mockRejectedValue(transient());
    await read(2);
    expect(reading().values).toEqual({ status: 'failed', error: expect.stringMatching(/^The background reading failed \(E-[A-Z0-9]+\) \[ai:temporary_error\]\.$/) });
    expect(m.problems[0]).toMatchObject({ place: 'background reading' });
  });

  it('a failure another try cannot fix fails at once; so does any failure outside the queue', async () => {
    m.analyze.mockRejectedValueOnce(Object.assign(new Error('bad request'), { status: 400 }));
    await read(0);
    expect(reading().values.status).toBe('failed');
    m.analyze.mockRejectedValueOnce(Object.assign(new Error('quota'), { status: 429 }));
    await read(0, false);
    expect(reading().values.status).toBe('failed');
    m.analyze.mockRejectedValueOnce(Object.assign(new Error('quota'), { status: 429 }));
    await read(0);
    expect(reading().values).toMatchObject({ status: 'queued', retry_count: 1 });
  });
});

// ── "Retry AI" (0049) ──────────────────────────────────────────────────────
describe('POST /api/archive-batches/[id]/retry', () => {
  const post = (body: unknown = {}, id = BATCH) => retryRoute(new NextRequest(`https://a.example/api/archive-batches/${id}/retry`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ id }) });

  it('refuses visitors (401) and pending accounts (403) before the database is asked', async () => {
    expect((await post()).status).toBe(401);
    m.who = { id: 'p', role: 'pending' };
    expect((await post()).status).toBe(403);
    expect(m.rpcCalls).toEqual([]);
  });

  it.each(['volunteer', 'admin'] as const)('a %s requeues one item, or the whole batch', async (role) => {
    m.who = { id: `${role}-1`, role };
    const one = await post({ itemId: ITEM });
    expect((await one.json()).data).toEqual({ requeued: 2 });
    expect((await post()).status).toBe(200);
    // The whole batch is requeued item by item, and only the retryable ones.
    expect(m.rpcCalls).toEqual([
      { name: 'requeue_failed_readings', p_batch: BATCH, p_item: ITEM },
      { name: 'requeue_failed_readings', p_batch: BATCH, p_item: ITEM },
      { name: 'requeue_failed_readings', p_batch: BATCH, p_item: OTHER },
    ]);
  });

  it('never requeues an item the AI refused for good (not in the retryable list)', async () => {
    m.who = { id: 'v', role: 'volunteer' };
    m.retryable = [OTHER];
    const refused = await post({ itemId: ITEM });
    expect(refused.status).toBe(409);
    expect(m.rpcCalls).toEqual([]);
    m.retryable = [];
    expect((await post()).status).toBe(409);
    expect(m.rpcCalls).toEqual([]);
  });

  it('says when there is nothing to retry, when the database refuses, and before 0049', async () => {
    m.who = { id: 'v', role: 'volunteer' };
    m.rpc = { data: 0, error: null };
    const nothing = await post();
    expect(nothing.status).toBe(409);
    expect((await nothing.json()).error.message).toBe(t('retryAi.nothing'));
    m.rpc = { data: null, error: { code: '42501', message: 'no' } };
    expect((await post()).status).toBe(403);
    m.rpc = { data: null, error: { code: 'PGRST202', message: 'missing' } };
    expect((await post()).status).toBe(503);
    expect((await post({ itemId: 'nope' })).status).toBe(400);
  });
});

describe('the Retry AI buttons', () => {
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

  it('one item: named with its title, sends its id, then the page announces how many went back', async () => {
    const fetchSpy = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => reply(200, { ok: true, data: { requeued: 1 } }));
    vi.stubGlobal('fetch', fetchSpy);
    render(<MessagesProvider catalogue={en}><RetryAiButton batchId={BATCH} item={{ id: ITEM, title: 'Poster 1954' }} /></MessagesProvider>);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: `${t('retryAi.one')}: Poster 1954` })); });
    expect(fetchSpy.mock.calls[0][0]).toBe(`/api/archive-batches/${BATCH}/retry`);
    expect(JSON.parse(fetchSpy.mock.calls[0][1]!.body as string)).toEqual({ itemId: ITEM });
    expect(m.push).toHaveBeenCalledWith('/review/upload-status?retried=1');
    vi.unstubAllGlobals();
  });

  it('the whole batch, and a refusal shown as an alert', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(409, { ok: false, error: { code: 'nothing_to_retry', message: t('retryAi.nothing') } })));
    render(<MessagesProvider catalogue={en}><RetryAiButton batchId={BATCH} count={4} /></MessagesProvider>);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('retryAi.all', { count: 4 }) })); });
    expect(screen.getByRole('alert')).toHaveTextContent(t('retryAi.nothing'));
    expect(m.push).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('on the status page: beside each failed item, once per batch with more than one, and the outcome takes focus', async () => {
    m.who = { id: 'v', role: 'volunteer' };
    m.status = {
      totals: { waiting: 0, done: 1, failed: 2 }, unbatchedWaiting: 0,
      batches: [{
        batch: { id: BATCH, name: 'Posters', source: 'browser', created_by: 'v', created_at: '2026-12-16T09:00:00Z', is_paused: false, active_from_hour: null, active_until_hour: null, last_processed_at: null },
        uploader: 'Dina', total: 3, done: 1, waiting: 0, failed: 2, retryable: 2,
        items: [
          { id: ITEM, title: 'Poster 1954', status: 'pending', folderPath: null, state: 'failed', error: 'The background reading failed (E-M4NP4Y).', retryable: true },
          { id: 'i-2', title: 'Poster 1955', status: 'pending', folderPath: null, state: 'failed', error: null, retryable: true },
          { id: 'i-3', title: 'Letter', status: 'pending', folderPath: null, state: 'done', error: null, retryable: false },
        ],
      }],
    };
    render(<MessagesProvider catalogue={en}>{await UploadStatusPage({ searchParams: Promise.resolve({ retried: '2' }) })}</MessagesProvider>);
    const card = screen.getByRole('article', { name: 'Posters' });
    expect(within(card).getByRole('button', { name: t('retryAi.all', { count: 2 }) })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: `${t('retryAi.one')}: Poster 1954` })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: `${t('retryAi.one')}: Poster 1955` })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: `${t('retryAi.one')}: Letter` })).toBeNull();
    const notice = screen.getByText(t('retryAi.done', { count: 2 }));
    expect(notice).toHaveAttribute('role', 'status');
  });
});

// ── 20.12.2026: RECITATION moves down the chain; video-only failures offer no retry ──
const { withFallback, recitationStop } = await import('@/lib/ai/gemini');
const { GEMINI_MODEL, GEMINI_FALLBACK_MODELS } = await import('@/lib/env');
const { retryableFailure } = await import('@/lib/batches/progress');
const CHAIN = [GEMINI_MODEL, ...GEMINI_FALLBACK_MODELS.filter((x) => x !== GEMINI_MODEL)];
const recitation = () => ({ text: '', candidates: [{ finishReason: 'RECITATION' }], usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 0 } });

describe('RECITATION falls back to the next model (E-KPARNW)', () => {
  const client = { models: { generateContent } } as never;
  const ask = (model: string) => ({ model, contents: 'scan' }) as never;

  it('the chain has a model to fall back to', () => {
    expect(CHAIN.length).toBeGreaterThan(1);
    expect(recitationStop(recitation())).toBe(true);
    expect(recitationStop({ candidates: [{ finishReason: 'STOP' }] })).toBe(false);
    expect(recitationStop(null)).toBe(false);
  });

  it('a recitation on the primary model is answered by the secondary one', async () => {
    generateContent.mockResolvedValueOnce(recitation()).mockResolvedValueOnce({ text: '{"ok":true}', candidates: [{ finishReason: 'STOP' }] });
    const { response, model } = await withFallback(client, ask, Date.now() + 60_000);
    expect(model).toBe(CHAIN[1]);
    expect(response.text).toBe('{"ok":true}');
    // Once per model: the primary is not asked twice.
    expect(generateContent.mock.calls.map(([req]) => (req as { model: string }).model)).toEqual([CHAIN[0], CHAIN[1]]);
  });

  it('every model reciting ends once, with the diagnostic, and is not retried by the queue', async () => {
    generateContent.mockResolvedValue(recitation());
    const error = await withFallback(client, ask, Date.now() + 60_000).then(() => null, (e: unknown) => e);
    // Each model asked exactly once: no loop.
    expect(generateContent).toHaveBeenCalledTimes(CHAIN.length);
    expect(error).toBeInstanceOf(EmptyModelResponse);
    expect((error as Error).message).toContain('finishReason RECITATION');
    expect((error as Error).message).toContain(`model ${CHAIN.join(', ')};`);
    // A permanent refusal: the queue marks it failed instead of three more runs.
    expect(isTransientAiError(error)).toBe(false);
  });

  it('through analyze(): an all-RECITATION scan fails cleanly with the same diagnostic', async () => {
    generateContent.mockResolvedValue(recitation());
    const error = await createGeminiProvider().analyze({
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), mimeType: 'image/jpeg', fileName: 'newspaper.jpg', title: 'Newspaper', vocabulary: [],
    }).then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(EmptyModelResponse);
    expect((error as Error).message).toMatch(/finishReason RECITATION/);
    expect(generateContent).toHaveBeenCalledTimes(CHAIN.length);
  });

  it('a background reading that recites everywhere is failed once, with its problem code, not requeued', async () => {
    m.analyze.mockRejectedValue(new EmptyModelResponse({ ...emptyResponseDetails(recitation(), CHAIN.join(', ')) }));
    await readInBackground({
      autoRetry: true, itemId: 'item-1', title: 'Newspaper',
      files: [{ fileId: 'file-1', storagePath: 'p/newspaper.pdf', fileName: 'newspaper.pdf', analysisId: 'a-1', retryCount: 0, lastRetryAt: '2026-12-20T10:00:00Z' }],
    });
    const update = m.updates.filter((u) => u.table === 'ai_analyses').at(-1)!;
    expect(update.values).toEqual({ status: 'failed', error: expect.stringMatching(/^The background reading failed \(E-[A-Z0-9]+\) \[ai:recitation\]\.$/) });
    expect(m.problems).toHaveLength(1);
    expect(m.problems[0]).toMatchObject({ place: 'background reading' });
    expect(String(m.problems[0].message)).toContain('finishReason RECITATION');
  });
});

describe('Retry AI is not offered where there is nothing to read', () => {
  const files = [{ id: 'v', mime_type: 'video/mp4' }, { id: 'p', mime_type: 'image/jpeg' }];
  it('mirrors requeue_failed_readings(): readable file, newest reading, record awaiting review', () => {
    const failed = (file_id: string, extra = {}) => ({ id: `a-${file_id}`, status: 'failed', file_id, created_at: '2026-12-20T10:00:00Z', ...extra });
    expect(retryableFailure({ status: 'pending' }, [failed('v')], files)).toBe(false);
    expect(retryableFailure({ status: 'pending' }, [failed('p')], files)).toBe(true);
    expect(retryableFailure({ status: 'shadow_gallery' }, [failed('p')], files)).toBe(true);
    expect(retryableFailure({ status: 'accepted' }, [failed('p')], files)).toBe(false);
    expect(retryableFailure({ status: 'pending' }, [{ ...failed('p'), file_id: null }], files)).toBe(false);
    expect(retryableFailure({ status: 'pending' }, [failed('p'), { id: 'b', status: 'succeeded', file_id: 'p', created_at: '2026-12-20T11:00:00Z' }], files)).toBe(false);
    expect(retryableFailure({ status: 'pending' }, [failed('v'), failed('p')], files)).toBe(true);
  });

  it('on the status page: no button for a video-only failure, and the batch count leaves it out', async () => {
    m.who = { id: 'v', role: 'volunteer' };
    m.status = {
      totals: { waiting: 0, done: 0, failed: 3 }, unbatchedWaiting: 0,
      batches: [{
        batch: { id: BATCH, name: 'Films', source: 'browser', created_by: 'v', created_at: '2026-12-16T09:00:00Z', is_paused: false, active_from_hour: null, active_until_hour: null, last_processed_at: null },
        uploader: 'Dina', total: 3, done: 0, waiting: 0, failed: 3, retryable: 2,
        items: [
          { id: ITEM, title: 'Wedding film', status: 'pending', folderPath: null, state: 'failed', error: null, retryable: false },
          { id: 'i-2', title: 'Poster 1955', status: 'pending', folderPath: null, state: 'failed', error: null, retryable: true },
          { id: 'i-3', title: 'Letter', status: 'pending', folderPath: null, state: 'failed', error: null, retryable: true },
        ],
      }],
    };
    render(<MessagesProvider catalogue={en}>{await UploadStatusPage({ searchParams: Promise.resolve({}) })}</MessagesProvider>);
    const card = screen.getByRole('article', { name: 'Films' });
    expect(within(card).queryByRole('button', { name: `${t('retryAi.one')}: Wedding film` })).toBeNull();
    expect(within(card).getByRole('button', { name: `${t('retryAi.one')}: Poster 1955` })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: `${t('retryAi.one')}: Letter` })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: t('retryAi.all', { count: 2 }) })).toBeInTheDocument();
    // Still reported as failed; only the button is withheld.
    expect(within(card).getByText(`${t('batches.count.failed')}: 3`)).toBeInTheDocument();
  });

  it('no batch button when only one failure is retryable', async () => {
    m.who = { id: 'v', role: 'volunteer' };
    m.status = {
      totals: { waiting: 0, done: 0, failed: 2 }, unbatchedWaiting: 0,
      batches: [{
        batch: { id: BATCH, name: 'Films', source: 'browser', created_by: 'v', created_at: '2026-12-16T09:00:00Z', is_paused: false, active_from_hour: null, active_until_hour: null, last_processed_at: null },
        uploader: 'Dina', total: 2, done: 0, waiting: 0, failed: 2, retryable: 1,
        items: [
          { id: ITEM, title: 'Wedding film', status: 'pending', folderPath: null, state: 'failed', error: null, retryable: false },
          { id: 'i-2', title: 'Poster 1955', status: 'pending', folderPath: null, state: 'failed', error: null, retryable: true },
        ],
      }],
    };
    render(<MessagesProvider catalogue={en}>{await UploadStatusPage({ searchParams: Promise.resolve({}) })}</MessagesProvider>);
    const card = screen.getByRole('article', { name: 'Films' });
    expect(within(card).queryByRole('button', { name: /Retry all failed/ })).toBeNull();
    expect(within(card).getAllByRole('button', { name: new RegExp(`^${t('retryAi.one')}`) })).toHaveLength(1);
  });
});

describe('/review/upload-status explains why there is no reading (reading-status.ts)', () => {
  it('an unavailable item: neutral label, plain reason, a link to review it, no Retry AI and no code', async () => {
    m.who = { id: 'v', role: 'volunteer' };
    m.status = {
      totals: { waiting: 0, done: 1, failed: 2 }, unbatchedWaiting: 0,
      batches: [{
        batch: { id: BATCH, name: 'Newspapers', source: 'browser', created_by: 'v', created_at: '2026-12-16T09:00:00Z', is_paused: false, active_from_hour: null, active_until_hour: null, last_processed_at: null },
        uploader: 'Dina', total: 3, done: 1, waiting: 0, failed: 2, retryable: 1,
        items: [
          { id: ITEM, title: 'Bombay Chronicle 1948', status: 'pending', folderPath: null, state: 'failed', error: 'The background reading failed (E-KPARNW) [ai:recitation].', reading: { kind: 'unavailable', reasonKey: 'recitation' }, retryable: false },
          { id: OTHER, title: 'Poster 1955', status: 'pending', folderPath: null, state: 'failed', error: 'The background reading failed (E-ABCDEF) [ai:temporary_error].', reading: { kind: 'retryable_failure', reasonKey: 'temporary_error' }, retryable: true },
          { id: 'film', title: 'Wedding film', status: 'pending', folderPath: null, state: 'done', error: null, reading: { kind: 'unavailable', reasonKey: 'video_only' }, retryable: false },
        ],
      }],
    };
    render(<MessagesProvider catalogue={en}>{await UploadStatusPage({ searchParams: Promise.resolve({}) })}</MessagesProvider>);
    const card = screen.getByRole('article', { name: 'Newspapers' });
    const rows = within(card).getAllByRole('listitem');
    const [paper, poster, film] = rows;

    expect(within(paper).getByText(t('aiStatus.unavailable'))).toBeInTheDocument();
    expect(within(paper).getByText(t('aiStatus.reason.recitation'))).toBeInTheDocument();
    expect(within(paper).getByRole('link', { name: `${t('aiStatus.openForReview')}: Bombay Chronicle 1948` })).toHaveAttribute('href', `/review/${ITEM}`);
    expect(within(paper).queryByRole('button', { name: new RegExp(t('retryAi.one')) })).toBeNull();
    expect(within(paper).queryByText(t('batches.item.failed'))).toBeNull();

    expect(within(poster).getByText(t('aiStatus.temporary'))).toBeInTheDocument();
    expect(within(poster).getByText(t('aiStatus.reason.temporary_error'))).toBeInTheDocument();
    expect(within(poster).getByRole('button', { name: `${t('retryAi.one')}: Poster 1955` })).toHaveClass('min-h-11');
    expect(within(poster).getByRole('link', { name: `${t('aiStatus.openForReview')}: Poster 1955` })).toHaveClass('min-h-11');

    expect(within(film).getByText(t('aiStatus.reason.video_only'))).toBeInTheDocument();
    expect(within(film).queryByRole('button')).toBeNull();

    // No raw diagnostic anywhere; one retryable item means no batch button.
    expect(within(card).queryByText(/E-KPARNW|E-ABCDEF|\[ai:/)).toBeNull();
    expect(within(card).queryByRole('button', { name: /Retry all failed/ })).toBeNull();
  });
});
