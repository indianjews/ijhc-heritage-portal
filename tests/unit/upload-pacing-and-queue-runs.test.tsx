import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextRequest } from 'next/server';
import { en, format, type MessageKey } from '@/lib/i18n/messages';
import { MessagesProvider } from '@/lib/i18n/provider';

/**
 * 17.12.2026: an archive upload stopped every 12 files (the sign route's
 * 12-a-minute limit), and a 10-minute queue that never ran looked like a
 * stuck one. The per-person limit, the screens waiting out a 429, the trace
 * of runs (0048) and the warning on /review/upload-status. No network.
 */

const t = (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars);

const m = vi.hoisted(() => ({
  who: null as null | { id: string; email: string; role: string },
  windowAccess: false,
  inserts: [] as Record<string, unknown>[],
  runs: null as unknown,
  process: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => '/', redirect: vi.fn() }));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t, language: { code: 'en' } }) }));
vi.mock('@/lib/supabase/server', () => ({
  getCurrentProfile: async () => m.who,
  getCurrentVolunteer: async () => (m.who && ['volunteer', 'admin'].includes(m.who.role) ? m.who : null),
  createServerSupabase: async () => ({}),
}));
vi.mock('@/lib/upload/archive-access-server', () => ({
  getArchiveUploader: async () => (m.who?.role === 'pending' && m.windowAccess ? { profile: m.who, access: 'window' } : null),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminSupabase: () => ({
    storage: { from: () => ({ createSignedUploadUrl: async (path: string) => ({ data: { path, token: 'tok' }, error: null }) }) },
    from: () => ({
      insert: async (row: Record<string, unknown>) => { m.inserts.push(row); return { error: null }; },
      delete: () => ({ lt: async () => ({ error: null }) }),
    }),
  }),
}));
vi.mock('@/lib/items/ai-queue', () => ({ processQueuedReadings: m.process }));
vi.mock('@/lib/items/queue-runs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/items/queue-runs')>()),
  readLatestQueueRuns: async () => m.runs,
}));
vi.mock('@/lib/batches/queries', () => ({ readUploadStatus: async () => ({ batches: [], unbatchedWaiting: 0, totals: { waiting: 0, done: 0, failed: 0 } }) }));
vi.mock('@/lib/ai/spend', () => ({ readSpendToday: async () => ({ capped: false, usd: 0, capUsd: 50, recorded: true }) }));
vi.mock('@/lib/files/upload', () => ({ uploadSignedFile: vi.fn(async () => ({ error: null })) }));
vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key-for-grants');
vi.stubEnv('CRON_SECRET', 'cron-secret-for-tests');
vi.stubEnv('CRON_HOME', '1');

const { __resetRateLimit } = await import('@/lib/rate-limit');
const { POST: sign } = await import('@/app/api/uploads/sign/route');
const { requestUploadSignature, retryAfterSeconds } = await import('@/lib/files/request-signature');
const { callerOf } = await import('@/lib/items/queue-runs');
const { queueHealth, runSummary } = await import('@/lib/items/queue-health');
const { GET: cron } = await import('@/app/api/cron/process-pending-ai/route');
const { default: UploadStatusPage } = await import('@/app/review/upload-status/page');
const { ArchiveUploadFlow } = await import('@/components/archive-upload-flow');

const person = (role: string) => ({ id: `${role}-1`, email: `${role}@example.org`, role });

beforeEach(() => {
  cleanup();
  __resetRateLimit();
  m.who = null; m.windowAccess = false; m.inserts = []; m.runs = null; m.process.mockReset();
});

// ── the sign route's limit ─────────────────────────────────────────────────
describe('/api/uploads/sign: who may sign how many', () => {
  const ask = (ip = '10.0.0.1') => sign(new NextRequest('https://a.example/api/uploads/sign', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({ fileName: 'scan.jpg', mimeType: 'image/jpeg', byteSize: 1000 }),
  }));
  const run = async (n: number, ip?: string) => { const out: number[] = []; for (let i = 0; i < n; i++) out.push((await ask(ip)).status); return out; };

  it('anonymous: still 12 a minute per address, and the 13th says when to come back', async () => {
    const statuses = await run(12);
    expect(statuses.every((s) => s === 200)).toBe(true);
    const refused = await ask();
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(0);
  });

  it('a pending account without a window is held like anyone else', async () => {
    m.who = person('pending');
    expect((await run(13)).at(-1)).toBe(429);
  });

  it.each(['volunteer', 'admin'] as const)('a %s may sign a whole archive upload: 300 per 10 minutes, per person', async (role) => {
    m.who = person(role);
    expect((await run(40)).every((s) => s === 200)).toBe(true);
    // Their own allowance, not the address's: an anonymous visitor on the same IP keeps theirs.
    m.who = null;
    expect((await run(12)).every((s) => s === 200)).toBe(true);
  });

  it('so may a pending account inside its archive-upload window', async () => {
    m.who = person('pending'); m.windowAccess = true;
    expect((await run(40)).every((s) => s === 200)).toBe(true);
  });

  it('even the trusted allowance ends: 301st in ten minutes is refused', async () => {
    m.who = person('volunteer');
    const statuses = await run(301);
    expect(statuses.slice(0, 300).every((s) => s === 200)).toBe(true);
    expect(statuses[300]).toBe(429);
  });
});

// ── the screens wait out a 429 ─────────────────────────────────────────────
describe('requestUploadSignature', () => {
  const reply = (status: number, body: unknown, retryAfter?: string) =>
    new Response(JSON.stringify(body), { status, headers: retryAfter ? { 'Retry-After': retryAfter } : {} });

  it('waits as long as the server says, tells the screen, and carries on', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(reply(429, { ok: false, error: { message: 'slow down' } }, '7'))
      .mockResolvedValueOnce(reply(200, { ok: true, data: { path: 'p' } })));
    const waits: number[] = [];
    const slept: number[] = [];
    const result = await requestUploadSignature({ fileName: 'a' }, { onWait: (s) => waits.push(s), sleep: async (ms) => { slept.push(ms); } });
    expect(result).toEqual({ ok: true, data: { path: 'p' } });
    expect(waits).toEqual([7, 0]);
    expect(slept).toEqual([7000]);
    vi.unstubAllGlobals();
  });

  it('gives up after a few waits with the server’s own answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(429, { ok: false, error: { message: 'slow down' } }, '1')));
    const result = await requestUploadSignature({}, { maxWaits: 2, sleep: async () => {} });
    expect(result).toEqual({ ok: false, error: { message: 'slow down' } });
    expect((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(3);
    vi.unstubAllGlobals();
  });

  it('reads Retry-After sensibly', () => {
    expect(retryAfterSeconds('37')).toBe(37);
    expect(retryAfterSeconds('500')).toBe(70);
    expect(retryAfterSeconds(null)).toBe(15);
    expect(retryAfterSeconds('soon')).toBe(15);
  });
});

describe('an archive upload of 14 files finishes in one click, through the limit', () => {
  it('the 13th file waits, then every item is sent — none fails', async () => {
    let signs = 0;
    const posted: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (url === '/api/archive-batches') return new Response(JSON.stringify({ ok: true, data: { id: 'b-1', name: 'x' } }), { status: 201 });
      if (url === '/api/items/archive-upload/duplicates') return new Response(JSON.stringify({ ok: true, data: { duplicates: [] } }));
      if (url === '/api/uploads/sign') {
        signs += 1;
        if (signs === 13) return new Response(JSON.stringify({ ok: false, error: { code: 'rate_limited', message: 'Too many' } }), { status: 429, headers: { 'Retry-After': '1' } });
        return new Response(JSON.stringify({ ok: true, data: { path: `p/${signs}`, token: 't', grant: 'g', expiresAt: Date.now() + 3_600_000 } }));
      }
      posted.push(JSON.parse(init.body as string).name);
      return new Response(JSON.stringify({ ok: true, data: { id: `id-${posted.length}`, title: 'x', receipt: 'r' } }), { status: 201 });
    }));
    render(<MessagesProvider catalogue={en}><ArchiveUploadFlow consentVersion="v" expert /></MessagesProvider>);
    const files = Array.from({ length: 14 }, (_, i) => new File([`x${i}`], `scan-${String(i).padStart(2, '0')}.jpg`, { type: 'image/jpeg' }));
    fireEvent.change(document.querySelectorAll('input[type=file]')[1], { target: { files } });
    fireEvent.click(screen.getByLabelText(t('bulk.dateUnknown')));
    fireEvent.click(screen.getByLabelText(t('bulk.creditNo')));
    fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(t('bulk.consentLink')) }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('archive.upload', { count: 14 }) })); });
    await waitFor(() => expect(screen.getByText(t('upload.signWait', { seconds: 1 }))).toHaveAttribute('role', 'status'));
    await waitFor(() => expect(posted).toHaveLength(14), { timeout: 4000 });
    expect(signs).toBe(15); // 14 files, one of them asked twice
    expect(screen.queryAllByRole('alert').filter((el) => el.textContent?.includes('Too many'))).toEqual([]);
    vi.unstubAllGlobals();
  });
});

// ── the trace of queue runs (0048) ─────────────────────────────────────────
describe('recording queue runs', () => {
  const call = (userAgent: string) => cron(new Request('https://a.example/api/cron/process-pending-ai', {
    headers: { authorization: 'Bearer cron-secret-for-tests', 'user-agent': userAgent },
  }));

  it('tells the nightly fallback from the 10-minute workflow, and keeps only counts and reasons', () => {
    expect(callerOf('vercel-cron/1.0')).toBe('vercel-cron');
    expect(callerOf('curl/8.5.0')).toBe('external');
    expect(callerOf(null)).toBe('external');
    expect(runSummary({ attempted: 3, stopReason: 'plan_done', settings: { perRun: 4 }, spend: { usd: 1 } })).toEqual({ attempted: 3, stopReason: 'plan_done' });
  });

  it('every run that gets past the secret leaves a row — a failed one too', async () => {
    m.process.mockResolvedValueOnce({ attempted: 2, stopReason: 'plan_done', remainingPending: 14 });
    expect((await call('curl/8.5.0')).status).toBe(200);
    m.process.mockRejectedValueOnce(new Error('boom'));
    expect((await call('vercel-cron/1.0')).status).toBe(500);
    // (The failure is also written to the problem log; only the run rows are checked here.)
    expect(m.inserts.filter((row) => 'caller' in row)).toEqual([
      expect.objectContaining({ caller: 'external', summary: { attempted: 2, stopReason: 'plan_done', remainingPending: 14 } }),
      expect.objectContaining({ caller: 'vercel-cron', summary: { failed: true } }),
    ]);
  });

  it('a call without the secret leaves nothing', async () => {
    const response = await cron(new Request('https://a.example/api/cron/process-pending-ai', { headers: { authorization: 'Bearer wrong-secret-of-same-length!' } }));
    expect(response.status).toBe(401);
    expect(m.inserts).toEqual([]);
  });

  it('health: 30 minutes without the 10-minute run is stale; never is never', () => {
    const now = new Date('2026-12-17T12:00:00Z');
    expect(queueHealth('2026-12-17T11:45:00Z', now)).toBe('ok');
    expect(queueHealth('2026-12-17T11:29:00Z', now)).toBe('stale');
    expect(queueHealth(null, now)).toBe('never');
  });
});

describe('/review/upload-status says when the 10-minute run stops arriving', () => {
  const when = (iso: string) => new Date(iso).toLocaleString('en', { timeZone: 'Asia/Jerusalem', dateStyle: 'medium', timeStyle: 'short' });
  const show = async () => {
    m.who = person('volunteer');
    render(<MessagesProvider catalogue={en}>{await UploadStatusPage({ searchParams: Promise.resolve({}) })}</MessagesProvider>);
  };

  it('never arrived: a status warning, with when the nightly fallback last ran', async () => {
    m.runs = { external: null, fallback: { ranAt: '2026-12-16T23:30:00Z', caller: 'vercel-cron', summary: {} } };
    await show();
    const warning = screen.getAllByRole('status').find((el) => el.textContent?.includes(t('runs.never')))!;
    expect(warning).toHaveTextContent(`${t('runs.never')} ${t('runs.fallback', { time: when('2026-12-16T23:30:00Z') })}`);
  });

  it('stopped arriving: the warning names the last time', async () => {
    m.runs = { external: { ranAt: '2026-12-15T10:00:00Z', caller: 'external', summary: {} }, fallback: null };
    await show();
    expect(screen.getAllByRole('status').some((el) => el.textContent === t('runs.stale', { time: when('2026-12-15T10:00:00Z') }))).toBe(true);
  });

  it('arriving: a quiet line, no warning; before 0048: nothing', async () => {
    m.runs = { external: { ranAt: new Date().toISOString(), caller: 'external', summary: {} }, fallback: null };
    await show();
    expect(screen.getByText(/^The 10-minute background reading last reached the server at/)).not.toHaveAttribute('role');
    cleanup();
    m.runs = null;
    await show();
    expect(screen.queryByText(/10-minute background reading/)).toBeNull();
  });
});
