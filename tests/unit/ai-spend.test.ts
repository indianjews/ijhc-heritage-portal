import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The daily Gemini spend (0045) and the role rule for AI_DAILY_BUDGET
 * (15.12.2026): the pure rules, the ledger and its one-time alert, the metered
 * client, and the queue run end to end — against an in-memory database, with
 * the mail sender and the reading mocked. No live Gemini call, no real mail.
 */

type Row = Record<string, unknown>;
const st = vi.hoisted(() => ({
  spend: new Map<string, Row>(),
  ledgerMissing: false,
  profiles: [] as { id: string; email: string; role: string }[],
  /** Queued readings: id, age, uploader. */
  rows: [] as { id: string; created_at: string; uploaded_by: string | null }[],
  counts: { recent: 0, created: 0, retried: 0, expertCreated: 0, expertRetried: 0 },
  jobs: [] as Row[],
  /** The run's clock (ms) for the soft time guard; each reading or check advances it by tickMs. */
  clock: 0,
  tickMs: 0,
  /** Duplicate texts queued for the background check (0046). */
  enrichments: [] as { id: string; created_at: string; submitted_by: string | null }[],
  compareDeadlines: [] as (number | undefined)[],
  /** Every update to ai_analyses: claims only, never a failure for what was left. */
  analysisUpdates: [] as Row[],
  mail: vi.fn(async (mail: { to: string; subject: string }) => Boolean(mail)),
}));

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {} }), headers: async () => new Headers() }));
vi.mock('@/lib/mail', () => ({ sendMail: st.mail, mailConfigured: () => true }));
vi.mock('@/lib/items/background-reading', () => ({
  readInBackground: vi.fn(async (job: Row) => { st.jobs.push(job); st.clock += st.tickMs; }),
}));
vi.mock('@/lib/ai/duplicate-merge', () => ({
  compareTexts: vi.fn(async (_input: unknown, _signal: unknown, deadline?: number) => {
    st.compareDeadlines.push(deadline); st.clock += st.tickMs;
    return { hasNewInfo: false, whatsNew: [], mergedDraft: '' };
  }),
}));
vi.mock('@/lib/batches/mutations', () => ({ markBatchesProcessed: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => {
  type Filter = [string, string, unknown];
  const resolve = (table: string, q: { op: string; values: Row | null; filters: Filter[]; head: boolean; returning: boolean }, single = false, range?: [number, number]) => {
    const has = (kind: string, key: string) => q.filters.find(([k, c]) => k === kind && c === key);
    if (table === 'ai_daily_spend') {
      if (st.ledgerMissing) return { data: null, error: { code: '42P01', message: 'relation "ai_daily_spend" does not exist' } };
      const date = String(has('eq', 'spend_date')?.[2]);
      const row = st.spend.get(date);
      if (q.op === 'update') {
        if (!row) return { data: [], error: null };
        if (has('is', 'cap_alert_sent_at') && row.cap_alert_sent_at) return { data: [], error: null };
        Object.assign(row, q.values);
        return { data: [{ spend_date: date }], error: null };
      }
      return { data: single ? row ?? null : row ? [row] : [], error: null };
    }
    if (table === 'profiles') {
      const role = has('eq', 'role')?.[2];
      const roles = has('in', 'role')?.[2] as string[] | undefined;
      return { data: st.profiles.filter((p) => (role ? p.role === role : roles?.includes(p.role))), error: null };
    }
    if (table === 'ai_analyses') {
      if (q.head) {
        if (has('eq', 'status')) return { count: st.rows.length, error: null }; // countQueued
        const experts = Boolean(has('in', 'items.uploaded_by'));
        if (has('gte', 'last_retry_at')) return { count: experts ? st.counts.expertRetried : st.counts.retried, error: null };
        const since = String(has('gte', 'created_at')?.[2] ?? '');
        if (since >= '2026-12-15T09') return { count: st.counts.recent, error: null };
        return { count: experts ? st.counts.expertCreated : st.counts.created, error: null };
      }
      if (q.op === 'update') {
        st.analysisUpdates.push(q.values!);
        return { data: q.returning ? [{ retry_count: 0, last_retry_at: '2026-12-15T10:00:00Z' }] : null, error: null };
      }
      const ids = has('in', 'id')?.[2] as string[] | undefined;
      if (ids) {
        return {
          data: st.rows.filter((r) => ids.includes(r.id)).map((r) => ({
            id: r.id, item_id: `item-${r.id}`, file_id: `file-${r.id}`,
            items: { title: r.id, contributor_description: null, source_url: null, contributor_language: 'en', archive_batch_id: null },
            item_files: { storage_path: `p/${r.id}`, file_name: `${r.id}.jpg`, mime_type: 'image/jpeg' },
          })),
          error: null,
        };
      }
      if (range) {
        return { data: st.rows.slice(range[0], range[1] + 1).map((r) => ({ id: r.id, created_at: r.created_at, items: { archive_batch_id: null, uploaded_by: r.uploaded_by } })), error: null };
      }
    }
    if (table === 'duplicate_enrichments') {
      if (q.head) return { count: 0, error: null };
      if (q.op === 'update') {
        const id = has('eq', 'id')?.[2];
        return { data: q.returning ? [{ id, new_text: 'New.', existing_item_id: 'item-x' }] : [], error: null };
      }
      if (range) return { data: st.enrichments.slice(range[0], range[1] + 1).map((e) => ({ ...e, archive_batch_id: null })), error: null };
    }
    if (table === 'items') return { data: single ? { title: 'x', description: 'Old.', contributor_description: null } : [], error: null };
    return { data: [], error: null };
  };
  const chain = (table: string) => {
    const q = { op: 'select', values: null as Row | null, filters: [] as Filter[], head: false, returning: false };
    const c = {
      select(_cols?: string, options?: { head?: boolean }) { if (q.op === 'update') q.returning = true; else q.head = Boolean(options?.head); return c; },
      update(values: Row) { q.op = 'update'; q.values = values; return c; },
      eq(k: string, v: unknown) { q.filters.push(['eq', k, v]); return c; },
      neq(k: string, v: unknown) { q.filters.push(['neq', k, v]); return c; },
      is(k: string, v: unknown) { q.filters.push(['is', k, v]); return c; },
      in(k: string, v: unknown) { q.filters.push(['in', k, v]); return c; },
      gte(k: string, v: unknown) { q.filters.push(['gte', k, v]); return c; },
      or() { return c; },
      order() { return c; },
      range(from: number, to: number) { return Promise.resolve(resolve(table, q, false, [from, to])); },
      maybeSingle() { return Promise.resolve(resolve(table, q, true)); },
      then(ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) { return Promise.resolve(resolve(table, q)).then(ok, bad); },
    };
    return c;
  };
  return {
    createAdminSupabase: () => ({
      from: chain,
      rpc: async (name: string, args: Record<string, number | string>) => {
        if (name !== 'increment_ai_daily_spend') return { data: null, error: { message: 'unknown' } };
        if (st.ledgerMissing) return { data: null, error: { code: 'PGRST202', message: 'function not found' } };
        const row = st.spend.get(String(args.p_date)) ?? { spend_date: args.p_date, input_tokens: 0, output_tokens: 0, estimated_usd: 0, cap_alert_sent_at: null };
        row.input_tokens = Number(row.input_tokens) + Number(args.p_input_tokens);
        row.output_tokens = Number(row.output_tokens) + Number(args.p_output_tokens);
        row.estimated_usd = Math.round((Number(row.estimated_usd) + Number(args.p_usd)) * 10_000) / 10_000;
        st.spend.set(String(args.p_date), row);
        return { data: row.estimated_usd, error: null };
      },
      storage: { from: () => ({ remove: async () => ({ error: null }) }) },
    }),
  };
});

const { spendSettings, tokensOf, estimateUsd, capReached } = await import('@/lib/ai/spend-policy');
const { recordUsage, checkSpendCap, meteredClient, SpendCapReached } = await import('@/lib/ai/spend');
const { decideRun, queueSettings } = await import('@/lib/items/ai-queue-policy');
const { planQueue } = await import('@/lib/items/ai-queue-plan');
const { processQueuedReadings } = await import('@/lib/items/ai-queue');
const { splitDuplicates } = await import('@/lib/upload/duplicate-split');

// 12:00 in Jerusalem on 15 December 2026; the Pacific day began at 08:00 UTC.
const NOW = new Date('2026-12-15T10:00:00Z');
const TODAY = '2026-12-15';
const QUIET = { dailyBudget: 20, reserve: 8, perRun: 4, busyThreshold: 2, recentWindowMs: 20 * 60_000 };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  st.spend.clear(); st.ledgerMissing = false; st.rows = []; st.jobs = [];
  st.clock = NOW.getTime(); st.tickMs = 0; st.enrichments = []; st.compareDeadlines = []; st.analysisUpdates = [];
  st.profiles = [
    { id: 'admin-1', email: 'admin@example.org', role: 'admin' },
    { id: 'admin-2', email: 'second@example.org', role: 'admin' },
    { id: 'exp-1', email: 'expert@example.org', role: 'volunteer' },
    { id: 'pend-1', email: 'pending@example.org', role: 'pending' },
  ];
  st.counts = { recent: 0, created: 0, retried: 0, expertCreated: 0, expertRetried: 0 };
  st.mail.mockReset(); st.mail.mockResolvedValue(true);
});
afterEach(() => vi.useRealTimers());

// ── the rules ──────────────────────────────────────────────────────────────
describe('what a call costs', () => {
  it('defaults to a $50 cap and Flash prices, and reads overrides', () => {
    expect(spendSettings({})).toEqual({ capUsd: 50, inputPerMillion: 0.5, outputPerMillion: 3, searchPerCall: 0.035 });
    expect(spendSettings({ AI_DAILY_USD_CAP: '5', GEMINI_PRICE_INPUT_PER_M: '0.3', GEMINI_PRICE_OUTPUT_PER_M: 'x' }))
      .toMatchObject({ capUsd: 5, inputPerMillion: 0.3, outputPerMillion: 3 });
  });

  it('bills the prompt and tool prompt as input, the answer and the thinking as output', () => {
    expect(tokensOf({ promptTokenCount: 1000, toolUsePromptTokenCount: 200, candidatesTokenCount: 300, thoughtsTokenCount: 700 })).toEqual({ input: 1200, output: 1000 });
    expect(tokensOf(undefined)).toEqual({ input: 0, output: 0 });
  });

  it('estimates in dollars, rounded up, with grounded search billed per call', () => {
    const s = spendSettings({});
    expect(estimateUsd({ input: 1_000_000, output: 1_000_000 }, s)).toBe(3.5);
    expect(estimateUsd({ input: 1000, output: 150 }, s)).toBe(0.001); // 0.00095 rounds up
    expect(estimateUsd({ input: 0, output: 0 }, s, true)).toBe(0.035);
    expect(capReached(49.9999, s)).toBe(false);
    expect(capReached(50, s)).toBe(true);
  });
});

// ── the ledger and the alert ───────────────────────────────────────────────
describe('the daily ledger and the administrators’ alert', () => {
  const cheap = { ...spendSettings({}), capUsd: 0.01 };

  it('adds every call to today’s Israel-date row', async () => {
    await recordUsage({ promptTokenCount: 1000, candidatesTokenCount: 1000 });
    await recordUsage({ promptTokenCount: 1000, candidatesTokenCount: 1000 });
    expect(st.spend.get(TODAY)).toMatchObject({ input_tokens: 2000, output_tokens: 2000, estimated_usd: 0.007 });
    // 23:30 UTC on the 15th is already the 16th in Jerusalem.
    await recordUsage({ promptTokenCount: 10 }, false, new Date('2026-12-15T23:30:00Z'));
    expect(st.spend.has('2026-12-16')).toBe(true);
  });

  it('mails every administrator once when the cap is crossed — and not again that day', async () => {
    await recordUsage({ candidatesTokenCount: 1000 }, false, NOW, cheap); // $0.003
    expect(st.mail).not.toHaveBeenCalled();
    await recordUsage({ candidatesTokenCount: 3000 }, false, NOW, cheap); // $0.012 ≥ $0.01
    await recordUsage({ candidatesTokenCount: 3000 }, false, NOW, cheap);
    await checkSpendCap(NOW, cheap);
    expect(st.mail).toHaveBeenCalledTimes(1);
    expect(st.mail.mock.calls[0][0].to).toBe('admin@example.org, second@example.org');
    expect(st.mail.mock.calls[0][0].subject).toMatch(/^AI spend cap reached: \$0\.01 of \$0\.01 \(2026-12-15\)$/);
    expect(st.spend.get(TODAY)!.cap_alert_sent_at).toBeTruthy();
  });

  it('releases the claim when the mail does not go, so the next check tries again', async () => {
    st.spend.set(TODAY, { spend_date: TODAY, input_tokens: 0, output_tokens: 0, estimated_usd: 60, cap_alert_sent_at: null });
    st.mail.mockResolvedValueOnce(false);
    expect((await checkSpendCap(NOW)).capped).toBe(true);
    expect(st.spend.get(TODAY)!.cap_alert_sent_at).toBeNull();
    await checkSpendCap(NOW);
    expect(st.mail).toHaveBeenCalledTimes(2);
    expect(st.spend.get(TODAY)!.cap_alert_sent_at).toBeTruthy();
  });
});

// ── the metered client ─────────────────────────────────────────────────────
describe('every Gemini call goes through the meter', () => {
  const client = () => {
    const generateContent = vi.fn(async () => ({ usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 100, thoughtsTokenCount: 50 } }));
    return { generateContent, client: meteredClient({ models: { generateContent } } as never) as unknown as { models: { generateContent: (p: unknown) => Promise<unknown> } } };
  };

  it('under the cap: calls the model and records what it used', async () => {
    const { generateContent, client: c } = client();
    await c.models.generateContent({ model: 'm' });
    expect(generateContent).toHaveBeenCalledWith({ model: 'm' });
    expect(st.spend.get(TODAY)).toMatchObject({ input_tokens: 1000, output_tokens: 150, estimated_usd: 0.001 });
  });

  it('at the cap: refuses before the model is asked, and mails once', async () => {
    st.spend.set(TODAY, { spend_date: TODAY, input_tokens: 0, output_tokens: 0, estimated_usd: 50, cap_alert_sent_at: null });
    const { generateContent, client: c } = client();
    await expect(c.models.generateContent({})).rejects.toBeInstanceOf(SpendCapReached);
    await expect(c.models.generateContent({})).rejects.toMatchObject({ code: 'cap_reached' });
    expect(generateContent).not.toHaveBeenCalled();
    expect(st.mail).toHaveBeenCalledTimes(1);
  });

  it('before 0045 (no ledger): fails open — the call goes ahead', async () => {
    st.ledgerMissing = true;
    const { generateContent, client: c } = client();
    await c.models.generateContent({});
    expect(generateContent).toHaveBeenCalledTimes(1);
  });
});

// ── AI_DAILY_BUDGET by role ────────────────────────────────────────────────
describe('AI_DAILY_BUDGET holds anonymous and pending uploads only', () => {
  it('the run keeps its per-run cap and busy check; the budget only sizes the room for others', () => {
    expect(decideRun({ recentLive: 0, usedToday: 12, settings: QUIET })).toEqual({ action: 'run', perRun: 4, budgetRoom: 0 });
    expect(decideRun({ recentLive: 0, usedToday: 10, settings: QUIET })).toEqual({ action: 'run', perRun: 4, budgetRoom: 2 });
    expect(decideRun({ recentLive: 2, usedToday: 0, settings: QUIET })).toEqual({ action: 'skip', reason: 'busy' });
    expect(decideRun({ recentLive: 0, usedToday: 0, settings: { ...QUIET, perRun: 0 } })).toEqual({ action: 'skip', reason: 'disabled' });
    expect(queueSettings({}).perRun).toBe(4);
  });

  it('the plan fills the run with experts’ readings when the budget has no room for the rest', () => {
    const c = (id: string, budgeted: boolean, day: number) => ({ id, batchId: null, budgeted, created_at: `2026-12-0${day}T00:00:00Z` });
    const plan = planQueue([c('p1', true, 1), c('e1', false, 2), c('p2', true, 3), c('e2', false, 4)], [], 12, 4, 1);
    expect(plan.order).toEqual(['p1', 'e1', 'e2']);
    expect(plan.heldForBudget).toBe(1);
  });

  it('end to end: experts’ readings run with the budget spent; anonymous and pending ones wait', async () => {
    st.rows = [
      { id: 'anon', created_at: '2026-12-01T00:00:01Z', uploaded_by: null },
      { id: 'exp-a', created_at: '2026-12-01T00:00:02Z', uploaded_by: 'exp-1' },
      { id: 'pend', created_at: '2026-12-01T00:00:03Z', uploaded_by: 'pend-1' },
      { id: 'adm-a', created_at: '2026-12-01T00:00:04Z', uploaded_by: 'admin-1' },
    ];
    st.counts.created = 12; // the budget's room (20 − 8) is spent by other people's readings
    const result = await processQueuedReadings({ settings: QUIET, now: () => NOW.getTime() });
    expect(result).toMatchObject({ attempted: 2, allowance: 4, budgetRoom: 0 });
    expect(st.jobs.map((j) => j.title)).toEqual(['exp-a', 'adm-a']);
  });

  it('experts’ own readings are not counted against the budget', async () => {
    st.rows = [
      { id: 'anon-1', created_at: '2026-12-01T00:00:01Z', uploaded_by: null },
      { id: 'anon-2', created_at: '2026-12-01T00:00:02Z', uploaded_by: null },
    ];
    st.counts.created = 30; st.counts.expertCreated = 25; // 5 count
    const result = await processQueuedReadings({ settings: QUIET, now: () => NOW.getTime() });
    expect(result).toMatchObject({ usedToday: 5, budgetRoom: 4, attempted: 2 });
  });

  it('with only anonymous readings waiting and no room: skipped, as before', async () => {
    st.rows = [{ id: 'anon', created_at: '2026-12-01T00:00:01Z', uploaded_by: null }];
    st.counts.created = 12;
    expect(await processQueuedReadings({ settings: QUIET, now: () => NOW.getTime() })).toMatchObject({ skipped: 'quota_reserve', attempted: 0 });
  });

  it('the USD cap stops the run before anything is claimed — experts’ readings included', async () => {
    st.rows = [{ id: 'exp-a', created_at: '2026-12-01T00:00:02Z', uploaded_by: 'exp-1' }];
    st.spend.set(TODAY, { spend_date: TODAY, input_tokens: 0, output_tokens: 0, estimated_usd: 51.2, cap_alert_sent_at: null });
    const result = await processQueuedReadings({ settings: QUIET, now: () => NOW.getTime() });
    expect(result).toMatchObject({ skipped: 'cap_reached', attempted: 0, spend: { usd: 51.2, capUsd: 50 } });
    expect(st.jobs).toEqual([]);
    expect(st.mail).toHaveBeenCalledTimes(1);
  });
});

// ── duplicates, the pure part ──────────────────────────────────────────────
describe('which files of an item are duplicates', () => {
  it('leaves out known checksums and repeats within the item, keeping order', () => {
    expect(splitDuplicates(['a', 'b', 'a', 'c', 'd'], new Set(['c']))).toEqual({ keep: [0, 1, 4], skipped: [2, 3] });
    expect(splitDuplicates(['x'], new Set(['x']))).toEqual({ keep: [], skipped: [0] });
  });
});

// ── the soft time guard (220 s) ────────────────────────────────────────────
describe('the soft time guard', () => {
  const experts = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, created_at: `2026-12-01T00:00:0${i}Z`, uploaded_by: 'exp-1' }));
  const run = (extra: Partial<typeof QUIET> & { softLimitMs?: number } = {}) =>
    processQueuedReadings({ settings: { ...QUIET, perRun: 20, ...extra }, now: () => st.clock });

  it('stops claiming once 220 s have passed, and leaves the rest queued — nothing marked failed', async () => {
    st.rows = experts(6);
    st.tickMs = 100_000; // each reading takes 100 s
    const result = await run();
    // Claimed at 0 s, 100 s and 200 s; at 300 s the guard stops it.
    expect(result).toMatchObject({ attempted: 3, stopReason: 'time_budget_reached', elapsedMs: 300_000 });
    expect(st.jobs).toHaveLength(3);
    expect(st.analysisUpdates).toHaveLength(3);
    expect(st.analysisUpdates.every((u) => u.status === 'pending')).toBe(true);
  });

  it('stops at exactly the limit, and the limit can be set', async () => {
    st.rows = experts(6);
    st.tickMs = 110_000;
    expect(await run()).toMatchObject({ attempted: 2, stopReason: 'time_budget_reached' });
    st.jobs = []; st.clock = NOW.getTime(); st.analysisUpdates = [];
    expect(await run({ softLimitMs: 60_000 })).toMatchObject({ attempted: 1, stopReason: 'time_budget_reached' });
  });

  it('guards duplicate-text checks too, and bounds their model call by the run’s 280 s deadline', async () => {
    st.rows = experts(1);
    st.enrichments = [
      { id: 'e1', created_at: '2026-12-01T00:00:05Z', submitted_by: 'exp-1' },
      { id: 'e2', created_at: '2026-12-01T00:00:06Z', submitted_by: 'exp-1' },
    ];
    st.tickMs = 115_000;
    const started = st.clock;
    const result = await run();
    // Reading at 0 s, check e1 at 115 s; at 230 s e2 is left queued for the next run.
    expect(result).toMatchObject({ attempted: 2, stopReason: 'time_budget_reached', enrichments: { dismissed: 1 } });
    expect(st.compareDeadlines).toEqual([started + 280_000]);
  });

  it('a light run ends with the plan, or with the per-run cap', async () => {
    st.rows = experts(2);
    expect(await run()).toMatchObject({ attempted: 2, stopReason: 'plan_done' });
    st.jobs = [];
    st.rows = experts(6);
    expect(await run({ perRun: 4 })).toMatchObject({ attempted: 4, stopReason: 'per_run_cap' });
  });
});
