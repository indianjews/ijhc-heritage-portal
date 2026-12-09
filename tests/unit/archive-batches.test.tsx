import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { en, format } from '@/lib/i18n/messages';
import he from '@/lib/i18n/locales/he.json';
import { MessagesProvider } from '@/lib/i18n/provider';
import {
  batchEligible, cronIsraelHours, defaultBatchName, folderOfRelativePath, hourInWindow, israelHour,
  roundRobin, sanitizeFolderPath, validateHours, windowMeetsCron,
} from '@/lib/upload/batch-schedule';
import { planQueue, type PlannedBatch, type QueuedCandidate } from '@/lib/items/ai-queue-plan';
import { batchItemState } from '@/lib/batches/progress';
import { awaitingBackgroundReading } from '@/lib/items/review-order';

/**
 * Archive batches (0044): the Israel-time windows, the fair share of a run,
 * the reading's context (the .txt and the folder path, to a mocked Gemini —
 * no live call), and the batch controls.
 */

const HE = { ...en, ...(he as Record<string, string>) } as Record<string, string>;

// ── Gemini, mocked ─────────────────────────────────────────────────────────
const generateContent = vi.fn();
vi.mock('@google/genai', async () => {
  const actual = await vi.importActual<typeof import('@google/genai')>('@google/genai');
  return { ...actual, GoogleGenAI: class { models = { generateContent }; files = { upload: vi.fn(), get: vi.fn(), delete: vi.fn() }; } };
});
vi.stubEnv('GEMINI_API_KEY', 'test-key');
vi.stubEnv('GEMINI_WEB_SEARCH', 'false');

// ── the queue's collaborators ──────────────────────────────────────────────
const q = vi.hoisted(() => ({
  jobs: [] as Record<string, unknown>[],
  /** Queued readings: id, created_at, item, batch. */
  rows: [] as { id: string; created_at: string; item_id: string; batch: string | null; description?: string | null }[],
  batches: [] as Record<string, unknown>[],
  paths: [] as { item_id: string; folder_path: string }[],
  marked: [] as string[][],
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => '/' }));
vi.mock('@/lib/items/background-reading', () => ({ readInBackground: vi.fn(async (job: Record<string, unknown>) => { q.jobs.push(job); }) }));
vi.mock('@/lib/batches/mutations', () => ({ markBatchesProcessed: vi.fn(async (ids: string[]) => { q.marked.push(ids); }) }));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminSupabase: () => ({
    from: (table: string) => {
      const filters: [string, unknown][] = [];
      let head = false;
      const full = (row: (typeof q.rows)[number]) => ({
        id: row.id, item_id: row.item_id, file_id: `f-${row.id}`,
        items: { title: row.item_id, contributor_description: row.description ?? null, source_url: null, contributor_language: 'en', archive_batch_id: row.batch },
        item_files: { storage_path: `p/${row.id}`, file_name: `${row.id}.jpg`, mime_type: 'image/jpeg' },
      });
      const answer = () => {
        if (head) return { count: 0, error: null };
        const ids = filters.find(([c]) => c === 'in:id')?.[1] as string[] | undefined;
        if (table === 'archive_batches') return { data: q.batches.filter((b) => !ids || ids.includes(b.id as string)), error: null };
        if (table === 'item_archive_paths') {
          const items = filters.find(([c]) => c === 'in:item_id')?.[1] as string[];
          return { data: q.paths.filter((p) => items.includes(p.item_id)), error: null };
        }
        if (table === 'ai_analyses' && ids) return { data: q.rows.filter((r) => ids.includes(r.id)).map(full), error: null };
        if (table === 'item_files') return { data: [], error: null };
        return { data: [], error: null };
      };
      const chain = {
        select(_cols: string, options?: { head?: boolean }) { head = Boolean(options?.head); return chain; },
        eq(column: string, value: unknown) { filters.push([column, value]); return chain; },
        neq() { return chain; }, gte() { return chain; }, is() { return chain; }, order() { return chain; },
        in(column: string, values: unknown[]) { filters.push([`in:${column}`, values]); return chain; },
        async range(from: number, to: number) {
          if (table === 'ai_analyses' && !head) {
            return { data: q.rows.slice(from, to + 1).map((r) => ({ id: r.id, created_at: r.created_at, items: { archive_batch_id: r.batch } })), error: null };
          }
          return answer();
        },
        update() {
          const next = {
            eq() { return next; },
            async select() { return { data: [{ retry_count: 0, last_retry_at: '2026-12-09T10:00:00Z' }], error: null }; },
            then(resolve: (v: unknown) => void) { resolve({ error: null }); },
          };
          return next;
        },
        then(resolve: (v: unknown) => void) { resolve(answer()); },
      };
      return chain;
    },
  }),
}));

const { buildArchiveContextNote, buildInstructions } = await import('@/lib/ai/prompt');
const { createGeminiProvider } = await import('@/lib/ai/gemini');
const { processQueuedReadings, contextText, MAX_CONTEXT_CHARS } = await import('@/lib/items/ai-queue');
const { BatchControls } = await import('@/components/batch-controls');

beforeEach(() => {
  cleanup();
  q.jobs = []; q.rows = []; q.batches = []; q.paths = []; q.marked = [];
  generateContent.mockReset();
});

// ── windows ────────────────────────────────────────────────────────────────
describe('a batch’s active hours (Israel time)', () => {
  it('a normal range includes both end hours', () => {
    expect([8, 9, 13, 17, 18].map((h) => hourInWindow(9, 17, h))).toEqual([false, true, true, true, false]);
  });

  it('a range that wraps midnight', () => {
    expect([21, 22, 23, 0, 3, 7, 8, 12].map((h) => hourInWindow(22, 7, h))).toEqual([false, true, true, true, true, true, false, false]);
  });

  it('NULL/NULL, and equal hours, mean any hour', () => {
    for (const h of [0, 5, 12, 23]) {
      expect(hourInWindow(null, null, h)).toBe(true);
      expect(hourInWindow(4, 4, h)).toBe(true);
    }
  });

  it('a paused batch is never eligible, whatever its hours', () => {
    expect(batchEligible({ is_paused: true, active_from_hour: null, active_until_hour: null }, 3)).toBe(false);
    expect(batchEligible({ is_paused: false, active_from_hour: null, active_until_hour: null }, 3)).toBe(true);
    expect(batchEligible({ is_paused: false, active_from_hour: 9, active_until_hour: 17 }, 3)).toBe(false);
  });

  it('reads the hour in Jerusalem, across daylight saving', () => {
    expect(israelHour(new Date('2026-12-09T23:30:00Z'))).toBe(1); // UTC+2
    expect(israelHour(new Date('2026-07-01T23:30:00Z'))).toBe(2); // UTC+3
    expect(cronIsraelHours()).toEqual([1, 2]);
  });

  it('says when a window can never meet the nightly run', () => {
    expect(windowMeetsCron(9, 17)).toBe(false);
    expect(windowMeetsCron(22, 7)).toBe(true);
    expect(windowMeetsCron(null, null)).toBe(true);
  });

  it('validates an expert’s hours', () => {
    expect(validateHours(null, null)).toBeNull();
    expect(validateHours(22, 7)).toBeNull();
    expect(validateHours(9, null)).toBe('batches.err.hoursBoth');
    expect(validateHours(9, 24)).toBe('batches.err.hoursRange');
    expect(validateHours(-1, 3)).toBe('batches.err.hoursRange');
  });
});

describe('the folder path and the batch name', () => {
  it('keeps only a clean relative path', () => {
    expect(sanitizeFolderPath('1954\\Bombay/./Wedding//')).toBe('1954/Bombay/Wedding');
    expect(sanitizeFolderPath('C:/Users/../../etc')).toBe('Users/etc');
    expect(sanitizeFolderPath('/a/\u0007b')).toBe('a/b');
    expect(sanitizeFolderPath('../..')).toBeNull();
    expect(sanitizeFolderPath('x'.repeat(120) + '/y')!.split('/')[0]).toHaveLength(100);
    expect(folderOfRelativePath('Box/1954/a.jpg')).toBe('Box/1954');
    expect(folderOfRelativePath('a.jpg')).toBeNull();
  });

  it('names a batch after the chosen folder, else after the Israel date and time', () => {
    expect(defaultBatchName(['Family archive/1954/a.jpg', undefined])).toBe('Family archive');
    expect(defaultBatchName([undefined], new Date('2026-12-09T08:05:00Z'))).toBe('Archive upload 2026-12-09 10:05');
  });
});

// ── the fair share ─────────────────────────────────────────────────────────
describe('sharing a run between batches', () => {
  const at = (n: number) => `2026-12-0${n}T00:00:00Z`;
  const c = (id: string, batchId: string | null, day: number): QueuedCandidate => ({ id, batchId, created_at: at(day) });
  const b = (id: string, over: Partial<PlannedBatch> = {}): PlannedBatch =>
    ({ id, is_paused: false, active_from_hour: null, active_until_hour: null, last_processed_at: null, ...over });

  it('round-robin takes one from each lane in turn', () => {
    expect(roundRobin([[1, 2, 3], [4], [5, 6]], 5)).toEqual([1, 4, 5, 2, 6]);
    expect(roundRobin([[1], []], 9)).toEqual([1]);
  });

  it('a large batch does not starve a small one; the one served longest ago goes first', () => {
    const big = Array.from({ length: 50 }, (_, i) => c(`big-${i}`, 'big', 1));
    const plan = planQueue([...big, c('small-1', 'small', 5), c('small-2', 'small', 6)],
      [b('big', { last_processed_at: '2026-12-08T23:30:00Z' }), b('small', { last_processed_at: null })], 3, 4);
    expect(plan.order).toEqual(['small-1', 'big-0', 'small-2', 'big-1']);
  });

  it('skips paused and out-of-hours batches, keeps unbatched readings eligible, oldest first', () => {
    const plan = planQueue(
      [c('p', 'paused', 1), c('day', 'day', 1), c('night', 'night', 2), c('bulk-2', null, 3), c('bulk-1', null, 2), c('ghost', 'missing', 1)],
      [b('paused', { is_paused: true }), b('day', { active_from_hour: 9, active_until_hour: 17 }), b('night', { active_from_hour: 22, active_until_hour: 7 })],
      1, 10,
    );
    expect(plan.order).toEqual(['bulk-1', 'night', 'bulk-2']);
    expect(plan).toMatchObject({ eligibleBatches: 1, pausedBatches: 1, outOfHoursBatches: 1 });
  });
});

// ── the run, end to end (mocked database, mocked reading) ──────────────────
describe('processQueuedReadings with batches', () => {
  const QUIET = { dailyBudget: 20, reserve: 8, perRun: 4, busyThreshold: 2, recentWindowMs: 20 * 60_000 };
  // 12:00 in Jerusalem (winter).
  const NOON = () => Date.parse('2026-12-09T10:00:00Z');

  it('shares the allowance, sends the .txt and the folder path, and stamps the batches it read', async () => {
    q.batches = [
      { id: 'A', is_paused: false, active_from_hour: 9, active_until_hour: 17, last_processed_at: '2026-12-08T10:00:00Z' },
      { id: 'B', is_paused: false, active_from_hour: null, active_until_hour: null, last_processed_at: null },
      { id: 'P', is_paused: true, active_from_hour: null, active_until_hour: null, last_processed_at: null },
      { id: 'N', is_paused: false, active_from_hour: 22, active_until_hour: 7, last_processed_at: null },
    ];
    q.rows = [
      { id: 'a1', created_at: '2026-12-01T00:00:01Z', item_id: 'item-a', batch: 'A', description: 'Wedding of Sarah and Elijah, Bombay.' },
      { id: 'a2', created_at: '2026-12-01T00:00:02Z', item_id: 'item-a', batch: 'A', description: 'Wedding of Sarah and Elijah, Bombay.' },
      { id: 'a3', created_at: '2026-12-01T00:00:03Z', item_id: 'item-a2', batch: 'A' },
      { id: 'b1', created_at: '2026-12-02T00:00:00Z', item_id: 'item-b', batch: 'B' },
      { id: 'p1', created_at: '2026-11-01T00:00:00Z', item_id: 'item-p', batch: 'P' },
      { id: 'n1', created_at: '2026-11-01T00:00:00Z', item_id: 'item-n', batch: 'N' },
      { id: 'u1', created_at: '2026-12-03T00:00:00Z', item_id: 'item-u', batch: null, description: 'Expert notes.' },
    ];
    q.paths = [{ item_id: 'item-a', folder_path: '1954/Bombay/Wedding' }];

    const result = await processQueuedReadings({ now: NOON, settings: QUIET });

    expect(result).toMatchObject({ attempted: 4, israelHour: 12, batches: { eligible: 2, paused: 1, outOfHours: 1, read: 2 } });
    // Unbatched first, then B (never served), then A (served yesterday), then B is empty so A again.
    expect(q.jobs.map((j) => (j.files as { analysisId: string }[])[0].analysisId)).toEqual(['u1', 'b1', 'a1', 'a2']);
    const a1 = q.jobs[2];
    expect(a1.known).toBe('Wedding of Sarah and Elijah, Bombay.');
    expect(a1.archiveContext).toEqual({ folderPath: '1954/Bombay/Wedding', textFromSidecar: true });
    expect(q.jobs[1].archiveContext).toEqual({ folderPath: null, textFromSidecar: false });
    // A bulk-upload reading is not an archive item: no archive context.
    expect(q.jobs[0].archiveContext).toBeUndefined();
    expect(new Set(q.marked.flat())).toEqual(new Set(['A', 'B']));
  });

  it('cuts a very long .txt for the prompt only', () => {
    const long = 'x'.repeat(MAX_CONTEXT_CHARS + 50);
    expect(contextText(long)).toHaveLength(MAX_CONTEXT_CHARS + 4);
    expect(contextText('  ')).toBeUndefined();
  });
});

// ── the prompt, and the Gemini request ─────────────────────────────────────
describe('the reading’s archive context', () => {
  it('states the folder path, labelled, fenced, and governed by a rule in the system turn', () => {
    const note = buildArchiveContextNote({ folderPath: '1954/<Bombay>/Wedding', textFromSidecar: true });
    expect(note).toContain('<archive-context>');
    expect(note).toContain('Archival folder path: 1954/ Bombay /Wedding');
    expect(note).toContain('text file stored beside this scan');
    expect(buildArchiveContextNote({ folderPath: null, textFromSidecar: false })).toBe('');
    expect(buildInstructions([])).toContain('<archive-context>');
  });

  it('sends the .txt in the contributor note and the folder in its own part, to the mocked model', async () => {
    generateContent.mockResolvedValue({ text: JSON.stringify({ summary: 's', keywords: [], fields: [], language: 'en', confidence: 0.9 }) });
    await createGeminiProvider().analyze({
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), mimeType: 'image/jpeg', fileName: 'w__1.jpg', title: 'wedding 1954',
      known: 'Wedding of Sarah and Elijah, Bombay.', archiveContext: { folderPath: '1954/Bombay/Wedding', textFromSidecar: true },
      vocabulary: [],
    }).catch(() => undefined);
    expect(generateContent).toHaveBeenCalled();
    const parts = generateContent.mock.calls[0][0].contents[0].parts as { text?: string }[];
    const texts = parts.map((p) => p.text ?? '').join('\n');
    expect(texts).toContain('What they say they know about it: Wedding of Sarah and Elijah, Bombay.');
    expect(texts).toContain('Archival folder path: 1954/Bombay/Wedding');
  });
});

// ── what /review hides ─────────────────────────────────────────────────────
describe('hiding records still waiting for the background reading', () => {
  const item = (primary: string | null, ...others: string[]) => ({ analysis: primary ? { status: primary as 'queued' } : null, otherReadings: others as 'queued'[] });

  it('hides a queued record; never a failed one, nor one with no reading (a video)', () => {
    expect(awaitingBackgroundReading(item('queued'))).toBe(true);
    expect(awaitingBackgroundReading(item('succeeded', 'queued'))).toBe(true);
    expect(awaitingBackgroundReading(item('queued', 'failed'))).toBe(false);
    expect(awaitingBackgroundReading(item('failed'))).toBe(false);
    expect(awaitingBackgroundReading(item(null))).toBe(false);
    expect(awaitingBackgroundReading(item('pending'))).toBe(false);
    expect(awaitingBackgroundReading(item('succeeded'))).toBe(false);
  });

  it('an item’s state on the status screen agrees', () => {
    expect(batchItemState([{ status: 'queued' }, { status: 'succeeded' }]).state).toBe('waiting');
    expect(batchItemState([{ status: 'queued' }, { status: 'failed', error: 'quota' }])).toEqual({ state: 'failed', error: 'quota' });
    expect(batchItemState([]).state).toBe('done');
  });
});

// ── the controls ───────────────────────────────────────────────────────────
describe('batch controls', () => {
  const batch = { id: '7f8c1b2e-0d4a-4b6e-9a51-2f3c4d5e6f70', name: 'Family archive', is_paused: false, active_from_hour: null, active_until_hour: null };
  const show = (over: Partial<typeof batch> = {}) =>
    render(<MessagesProvider catalogue={HE}><BatchControls batch={{ ...batch, ...over }} /></MessagesProvider>);

  it('names the pause button with the batch, labels both hours, and offers 24/7', () => {
    show();
    expect(screen.getByRole('button', { name: format(HE['batches.pause'], { name: 'Family archive' }) })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: HE['batches.hours'] })).toBeInTheDocument();
    expect(screen.getByLabelText(HE['batches.fromHour'])).toHaveDisplayValue(HE['batches.anyHourOption']);
    expect(screen.getByLabelText(HE['batches.untilHour'])).toBeInTheDocument();
    expect(screen.getByRole('button', { name: HE['batches.anyHour'] })).toBeInTheDocument();
    cleanup();
    show({ is_paused: true });
    expect(screen.getByRole('button', { name: format(HE['batches.resume'], { name: 'Family archive' }) })).toBeInTheDocument();
  });

  it('announces a validation error on both fields, without sending', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    show();
    fireEvent.change(screen.getByLabelText(HE['batches.fromHour']), { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: HE['batches.saveHours'] }));
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(HE['batches.err.hoursBoth']);
    for (const label of [HE['batches.fromHour'], HE['batches.untilHour']]) {
      const field = screen.getByLabelText(label);
      expect(field).toHaveAttribute('aria-invalid', 'true');
      expect(field.getAttribute('aria-describedby')).toContain(alert.id);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('says, before saving, when the chosen hours will never meet the nightly run', () => {
    show();
    fireEvent.change(screen.getByLabelText(HE['batches.fromHour']), { target: { value: '9' } });
    fireEvent.change(screen.getByLabelText(HE['batches.untilHour']), { target: { value: '17' } });
    expect(screen.getByText(format(HE['batches.missesCron'], { hours: '01:30 / 02:30' }))).toBeInTheDocument();
  });

  it('saves and announces the change', async () => {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(init.body as string) });
      return new Response(JSON.stringify({ ok: true, data: { id: batch.id } }));
    }));
    show();
    fireEvent.click(screen.getByRole('button', { name: format(HE['batches.pause'], { name: 'Family archive' }) }));
    expect(await screen.findByText(HE['batches.paused'])).toHaveAttribute('role', 'status');
    fireEvent.click(screen.getByRole('button', { name: HE['batches.anyHour'] }));
    expect(await screen.findByText(HE['batches.savedAnyHour'])).toBeInTheDocument();
    expect(calls).toEqual([
      { url: `/api/archive-batches/${batch.id}`, body: { isPaused: true } },
      { url: `/api/archive-batches/${batch.id}`, body: { hours: { from: null, until: null } } },
    ]);
    vi.unstubAllGlobals();
  });
});
