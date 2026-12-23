// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

/** The background Drive import worker and the import routes. No live Drive, Storage or Gemini calls. */

const m = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';
  return {
    rows: [] as Record<string, unknown>[],
    batches: [] as Record<string, unknown>[],
    removed: [] as string[],
    created: [] as Record<string, unknown>[],
    problems: [] as Record<string, unknown>[],
    duplicateTexts: [] as Record<string, unknown>[],
    createItem: vi.fn(),
    who: null as null | { id: string; role: string },
    inspect: vi.fn(),
    start: vi.fn(),
  };
});

type Row = Record<string, unknown>;
function table(name: string) {
  const source = () => (name === 'gdrive_import_items' ? m.rows : m.batches);
  const filters: ((r: Row) => boolean)[] = [];
  let patch: Row | null = null;
  let selecting = false;
  let head = false;
  let limit = Infinity;
  const sorts: string[] = [];
  const chain: Record<string, unknown> = {
    select(_cols?: string, opts?: { head?: boolean }) { selecting = true; head = Boolean(opts?.head); return chain; },
    update(values: Row) { patch = values; return chain; },
    eq(k: string, v: unknown) { filters.push((r) => r[k] === v); return chain; },
    lt(k: string, v: string) { filters.push((r) => typeof r[k] === 'string' && (r[k] as string) < v); return chain; },
    in(k: string, vs: unknown[]) { filters.push((r) => vs.includes(r[k])); return chain; },
    order(k: string) { sorts.push(k); return chain; },
    limit(n: number) { limit = n; return chain; },
    maybeSingle() { limit = 1; (chain as { single: boolean }).single = true; return chain; },
    then(ok: (v: unknown) => unknown) {
      let rows = source().filter((r) => filters.every((f) => f(r)));
      if (patch) for (const r of rows) Object.assign(r, patch);
      rows = [...rows].sort((a, b) => sorts.map((k) => String(a[k]).localeCompare(String(b[k]))).find((n) => n) ?? 0).slice(0, limit);
      const single = (chain as { single?: boolean }).single;
      const data = head ? null : single ? rows[0] ?? null : patch && !selecting ? null : rows.map((r) => ({ ...r }));
      return Promise.resolve({ data, error: null, count: rows.length }).then(ok);
    },
  };
  return chain;
}
vi.mock('@/lib/supabase/admin', () => ({
  createAdminSupabase: () => ({
    from: table,
    storage: { from: () => ({ remove: async (paths: string[]) => { m.removed.push(...paths); return { error: null }; } }) },
  }),
}));
vi.mock('@/lib/items/mutations', () => ({ createItem: m.createItem }));
vi.mock('@/lib/duplicates/record', () => ({ recordDuplicateText: vi.fn(async (input: Record<string, unknown>) => { m.duplicateTexts.push(input); return { outcome: 'identical' }; }) }));
vi.mock('@/lib/problems/record', () => ({ recordProblem: vi.fn(async (p: Record<string, unknown>) => { m.problems.push(p); }) }));
vi.mock('@/lib/supabase/server', () => ({
  getCurrentVolunteer: async () => (m.who && ['volunteer', 'admin'].includes(m.who.role) ? m.who : null),
  getCurrentProfile: async () => m.who,
}));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t: (key: string) => key, language: { code: 'he' } }) }));
vi.mock('@/lib/gdrive/import', async (orig) => ({ ...(await orig<typeof import('@/lib/gdrive/import')>()), inspectDriveFolder: m.inspect, startDriveImport: m.start }));
vi.mock('@/lib/cron-home', () => ({ isCronHome: () => true }));

const { processDriveImports, MAX_IMPORT_ATTEMPTS } = await import('@/lib/gdrive/worker');
const { AllFilesDuplicate } = await import('@/lib/upload/duplicates');
const { DriveAccessError } = await import('@/lib/gdrive/walk');
const { DriveNotConfigured, InvalidDriveLink, queueRows } = await vi.importActual<typeof import('@/lib/gdrive/import')>('@/lib/gdrive/import');
const inspectRoute = (await import('@/app/api/import/gdrive/inspect/route')).POST;
const startRoute = (await import('@/app/api/import/gdrive/start/route')).POST;
const cronRoute = (await import('@/app/api/cron/process-gdrive-import/route')).GET;

const BATCH = '7f8c1b2e-0d4a-4b6e-9a51-2f3c4d5e6f70';
const row = (id: string, extra: Row = {}): Row => ({
  id, batch_id: BATCH, item_key: 'collection/wedding', item_name: 'wedding', role: 'media', position: 0,
  drive_file_id: `drive${id.padStart(10, '0')}`, folder_path: 'Collection', file_name: `${id}.jpg`, mime_type: 'image/jpeg',
  size_bytes: 5, attempts: 0, status: 'pending', created_at: `2026-12-21T10:00:0${id.length % 10}Z`, claimed_at: null, ...extra,
});

type Plan = Record<string, number | 'error' | string>;
/** Drive answers by file id: a status code, a body, or a thrown network error. Storage takes everything. */
function fakeFetch(drive: Plan) {
  const storage: string[] = [];
  const impl = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === 'project.supabase.test') {
      // Read the stream to the end, as Storage would.
      const reader = (init!.body as ReadableStream<Uint8Array>).getReader();
      let size = 0;
      for (;;) { const { value, done } = await reader.read(); if (done) break; size += value.byteLength; }
      storage.push(`${url.pathname}:${size}`);
      return new Response('{}', { status: 200 });
    }
    expect(url.origin).toBe('https://www.googleapis.com');
    const id = url.pathname.split('/').pop()!;
    const answer = drive[id] ?? 200;
    if (answer === 'error') throw new TypeError('fetch failed');
    if (typeof answer === 'string') return new Response(answer, { status: 200 });
    return new Response(answer === 200 ? new Uint8Array([1, 2, 3, 4, 5]) : '{}', { status: answer });
  });
  return { impl: impl as unknown as typeof fetch, storage };
}

beforeEach(() => {
  vi.stubEnv('GOOGLE_DRIVE_API_KEY', 'drive-key');
  vi.stubEnv('CRON_SECRET', 'cron-secret');
  m.rows = []; m.removed = []; m.created = []; m.problems = []; m.duplicateTexts = [];
  m.batches = [{ id: BATCH, created_by: 'expert-1', import_settings: { period: '1950-1959', collectorCreditRequired: true, collectorName: 'Levi', consentVersion: 'v1', language: 'he' } }];
  m.createItem.mockReset().mockImplementation(async (input: Record<string, unknown>) => { m.created.push(input); return { id: 'item-1' }; });
  m.who = null; m.inspect.mockReset(); m.start.mockReset();
});

describe('processDriveImports', () => {
  it('streams each page into Storage and creates one archive item, queued for the AI reading', async () => {
    m.rows = [row('p1'), row('p2', { position: 1 }), row('t1', { role: 'text', file_name: 'wedding.txt', mime_type: 'text/plain', drive_file_id: 'driveTEXT000001' })];
    const { impl, storage } = fakeFetch({ driveTEXT000001: '\uFEFFThe wedding of Sara and David, Bombay 1954.\r\n' });
    const result = await processDriveImports({ fetchImpl: impl });
    expect(result).toMatchObject({ items: 1, created: 1, failedFiles: 0, retried: 0, stopReason: 'done' });
    expect(storage).toHaveLength(2);
    expect(storage.every((s) => s.startsWith('/storage/v1/object/heritage/uploads/') && s.endsWith(':5'))).toBe(true);
    const input = m.created[0] as { files: Record<string, unknown>[]; [k: string]: unknown };
    expect(input).toMatchObject({
      uploadedBy: 'expert-1', archiveBatchId: BATCH, folderPath: 'Collection', skipDuplicateFiles: true,
      contributorDescription: 'The wedding of Sara and David, Bombay 1954.', period: '1950-1959', collectorName: 'Levi',
      collectorCreditRequired: true, consentVersion: 'v1', contributorLanguage: 'he',
    });
    expect(input.files.map((f) => f.fileName)).toEqual(['p1.jpg', 'p2.jpg']);
    expect(input.files.every((f) => f.analysisQueued === true && f.noAnalysis === false)).toBe(true);
    expect(m.rows.map((r) => [r.id, r.status, r.result, r.item_id])).toEqual([
      ['p1', 'imported', 'created', 'item-1'], ['p2', 'imported', 'created', 'item-1'], ['t1', 'imported', 'created', 'item-1'],
    ]);
  });

  it('a video is imported but never queued for reading', async () => {
    m.rows = [row('v1', { file_name: 'film.mp4', mime_type: 'video/mp4' })];
    await processDriveImports({ fetchImpl: fakeFetch({}).impl });
    expect((m.created[0] as { files: Record<string, unknown>[] }).files[0]).toMatchObject({ analysisQueued: false, noAnalysis: true });
  });

  it('403 or 404 from Drive fails that file for good, and the rest of the item is still imported', async () => {
    m.rows = [row('p1'), row('p2', { position: 1, drive_file_id: 'driveGONE000001' })];
    const result = await processDriveImports({ fetchImpl: fakeFetch({ driveGONE000001: 404 }).impl });
    expect(result).toMatchObject({ created: 1, failedFiles: 1, retried: 0 });
    expect(m.rows.find((r) => r.id === 'p2')).toMatchObject({ status: 'failed', error_reason: 'drive_unavailable', attempts: 0 });
    expect((m.created[0] as { files: unknown[] }).files).toHaveLength(1);
    expect(m.problems[0]).toMatchObject({ place: 'drive import' });
  });

  it('an item whose every page is gone (folder unshared) fails without retries', async () => {
    m.rows = [row('p1', { drive_file_id: 'drivePRIV000001' })];
    const result = await processDriveImports({ fetchImpl: fakeFetch({ drivePRIV000001: 403 }).impl });
    expect(result).toMatchObject({ created: 0, failedFiles: 1, retried: 0, remaining: 0 });
    expect(m.rows[0]).toMatchObject({ status: 'failed', error_reason: 'drive_unavailable' });
    expect(m.createItem).not.toHaveBeenCalled();
  });

  it('5xx goes back to the queue, at most 3 attempts in all, removing partial copies', async () => {
    m.rows = [row('p1'), row('p2', { position: 1, drive_file_id: 'driveBUSY000001' })];
    const { impl } = fakeFetch({ driveBUSY000001: 503 });
    for (let attempt = 1; attempt < MAX_IMPORT_ATTEMPTS; attempt++) {
      const result = await processDriveImports({ fetchImpl: impl });
      expect(result).toMatchObject({ retried: 1, created: 0 });
      expect(m.rows.map((r) => [r.status, r.attempts])).toEqual([['pending', attempt], ['pending', attempt]]);
      // One run handles an item once: the requeued item waits for the next run.
      expect(result.items).toBe(1);
    }
    expect(m.removed.length).toBeGreaterThan(0);
    const last = await processDriveImports({ fetchImpl: impl });
    expect(last).toMatchObject({ retried: 0, failedFiles: 2, remaining: 0 });
    expect(m.rows.map((r) => [r.status, r.attempts, r.error_reason])).toEqual([['failed', 3, 'drive_temporary'], ['failed', 3, 'drive_temporary']]);
    expect(m.problems.at(-1)).toMatchObject({ place: 'drive import' });
    expect(m.problems[0]).toMatchObject({ place: 'drive import (will retry)' });
  });

  it('a network error is retried the same way', async () => {
    m.rows = [row('p1', { drive_file_id: 'driveNET0000001' })];
    const result = await processDriveImports({ fetchImpl: fakeFetch({ driveNET0000001: 'error' }).impl });
    expect(result.retried).toBe(1);
    expect(m.rows[0]).toMatchObject({ status: 'pending', attempts: 1 });
  });

  it('files the archive already holds go through the duplicate-text check, not into a new item', async () => {
    m.rows = [row('p1')];
    m.createItem.mockRejectedValueOnce(new AllFilesDuplicate(['p1.jpg'], ['sha']));
    const result = await processDriveImports({ fetchImpl: fakeFetch({}).impl });
    expect(result).toMatchObject({ duplicates: 1, created: 0 });
    expect(m.rows[0]).toMatchObject({ status: 'imported', result: 'duplicate' });
    expect(m.duplicateTexts[0]).toMatchObject({ checksums: ['sha'], source: 'archive_upload', batchId: BATCH, submittedBy: 'expert-1' });
  });

  it('stops taking items at the soft time limit, and says when the key is missing', async () => {
    m.rows = [row('p1'), row('q1', { item_key: 'collection/other', item_name: 'other' })];
    // Each item takes 250 s of the clock: the first is done, the second never started.
    let clock = 0;
    m.createItem.mockImplementation(async (input: Record<string, unknown>) => { m.created.push(input); clock += 250_000; return { id: 'item-1' }; });
    const result = await processDriveImports({ fetchImpl: fakeFetch({}).impl, now: () => clock, softLimitMs: 220_000 });
    expect(result.stopReason).toBe('time_budget_reached');
    expect(m.created).toHaveLength(1);
    vi.stubEnv('GOOGLE_DRIVE_API_KEY', '');
    expect((await processDriveImports({ fetchImpl: fakeFetch({}).impl })).stopReason).toBe('not_configured');
  });

  it('takes back rows a dead run left processing', async () => {
    m.rows = [row('p1', { status: 'processing', claimed_at: '2026-01-01T00:00:00Z' })];
    await processDriveImports({ fetchImpl: fakeFetch({}).impl });
    expect(m.rows[0]).toMatchObject({ status: 'imported' });
  });
});

describe('queueRows', () => {
  it('one row per Drive file, pages in order, the .txt as text', () => {
    const rows = queueRows(BATCH, {
      rootName: 'C', skipped: [], summary: { items: 1, files: 3, bytes: 0, skipped: 0 },
      items: [{
        key: 'c/w', name: 'w', folderPath: 'C',
        media: [{ id: 'a0000000001', name: 'w__1.jpg', mimeType: 'image/jpeg', type: 'image/jpeg', sizeBytes: 1, md5: 'x', folderPath: 'C' },
          { id: 'a0000000002', name: 'w__2.jpg', mimeType: 'image/jpeg', type: 'image/jpeg', sizeBytes: 1, md5: null, folderPath: 'C' }],
        text: { id: 'a0000000003', name: 'w.txt', mimeType: 'text/plain', sizeBytes: 1, md5: null, folderPath: 'C' },
      }],
    });
    expect(rows.map((r) => [r.role, r.position, r.drive_file_id])).toEqual([['media', 0, 'a0000000001'], ['media', 1, 'a0000000002'], ['text', 0, 'a0000000003']]);
  });
});

describe('the import routes', () => {
  const post = (handler: (r: NextRequest) => Promise<Response>, body: unknown) =>
    handler(new NextRequest('https://a.example/api/import/gdrive/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  const link = 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz';
  const start = { url: link, periodUnknown: true, creditRequired: false, consentVersion: 'v1' };

  it('experts and administrators only: 401 signed out, 403 pending, before anything is read', async () => {
    for (const handler of [inspectRoute, startRoute]) {
      m.who = null;
      expect((await post(handler, { url: link })).status).toBe(401);
      m.who = { id: 'p', role: 'pending' };
      const refused = await post(handler, start);
      expect(refused.status).toBe(403);
      expect((await refused.json()).error.message).toBe('gdrive.err.forbidden');
    }
    expect(m.inspect).not.toHaveBeenCalled();
    expect(m.start).not.toHaveBeenCalled();
  });

  it('inspect: the plan, or a plain error for a missing key, a bad link, a private folder', async () => {
    m.who = { id: 'v', role: 'volunteer' };
    m.inspect.mockResolvedValueOnce({ rootName: 'C', summary: { items: 1, files: 1, bytes: 5, skipped: 0 }, items: [{ name: 'w', folderPath: 'C', media: [{ name: 'w.jpg', sizeBytes: 5 }], text: null }], skipped: [] });
    const ok = await post(inspectRoute, { url: link });
    expect(ok.status).toBe(200);
    expect((await ok.json()).data).toMatchObject({ folderName: 'C', summary: { items: 1 }, items: [{ name: 'w', files: [{ name: 'w.jpg' }] }] });
    for (const [error, status, message] of [
      [new DriveNotConfigured(), 503, 'gdrive.err.notConfigured'],
      [new InvalidDriveLink(), 400, 'gdrive.err.invalidLink'],
      [new DriveAccessError('not_shared'), 422, 'gdrive.err.notShared'],
      [new DriveAccessError('not_a_folder'), 422, 'gdrive.err.notAFolder'],
    ] as const) {
      m.inspect.mockRejectedValueOnce(error);
      const answer = await post(inspectRoute, { url: link });
      expect(answer.status).toBe(status);
      expect((await answer.json()).error.message).toBe(message);
    }
  });

  it('start: walks again on the server, queues, and answers with the batch at once', async () => {
    m.who = { id: 'admin-1', role: 'admin' };
    const plan = { rootName: 'C', items: [{ key: 'k' }], skipped: [], summary: { items: 1, files: 1, bytes: 5, skipped: 0 } };
    m.inspect.mockResolvedValueOnce(plan);
    m.start.mockResolvedValueOnce({ batchId: BATCH, queued: 1 });
    const answer = await post(startRoute, start);
    expect(answer.status).toBe(201);
    expect((await answer.json()).data).toEqual({ batchId: BATCH, queued: 1, items: 1 });
    expect(m.inspect).toHaveBeenCalledWith(link);
    expect(m.start).toHaveBeenCalledWith(plan, expect.objectContaining({ period: null, collectorCreditRequired: false, consentVersion: 'v1', language: 'he' }), 'admin-1', null);
  });

  it('start refuses a body without the batch answers, extra fields, or nothing to import', async () => {
    m.who = { id: 'v', role: 'volunteer' };
    expect((await post(startRoute, { url: link })).status).toBe(400);
    expect((await post(startRoute, { ...start, manifest: [{ id: 'forged' }] })).status).toBe(400);
    m.inspect.mockResolvedValueOnce({ rootName: 'C', items: [], skipped: [], summary: { items: 0, files: 0, bytes: 0, skipped: 3 } });
    expect((await post(startRoute, start)).status).toBe(409);
    expect(m.start).not.toHaveBeenCalled();
  });

  it('the worker route needs the cron secret', async () => {
    const call = (auth?: string) => cronRoute(new Request('https://a.example/api/cron/process-gdrive-import', { headers: auth ? { authorization: auth } : {} }));
    expect((await call()).status).toBe(401);
    expect((await call('Bearer wrong')).status).toBe(401);
    expect((await call('Bearer cron-secret')).status).toBe(200);
  });
});

describe('GET /api/import/gdrive/[batchId]/report', () => {
  it('CSV of skipped and failed files, in the reader’s language, experts only', async () => {
    vi.resetModules();
    vi.doMock('@/lib/gdrive/queries', () => ({
      readDriveReport: async () => ({ name: 'Levi collection', rows: [
        { path: 'Levi/1950s', fileName: 'Notes', reasonKey: 'google_workspace_doc' },
        { path: 'Levi', fileName: 'gone.jpg', reasonKey: 'drive_unavailable' },
      ] }),
    }));
    const { GET } = await import('@/app/api/import/gdrive/[batchId]/report/route');
    const call = (id: string) => GET(new NextRequest(`https://a.example/api/import/gdrive/${id}/report`), { params: Promise.resolve({ batchId: id }) });
    m.who = { id: 'p', role: 'pending' };
    expect((await call(BATCH)).status).toBe(403);
    m.who = { id: 'v', role: 'volunteer' };
    expect((await call('not-a-uuid')).status).toBe(404);
    const response = await call(BATCH);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="drive-import-Levi-collection-skipped.csv"');
    const bytes = new Uint8Array(await response.arrayBuffer());
    // UTF-8 byte-order mark, so Excel reads the Hebrew paths correctly.
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('"Levi/1950s","Notes","gdrive.reason.google_workspace_doc"');
    expect(text).toContain('"Levi","gone.jpg","gdrive.reason.drive_unavailable"');
  });
});

describe('attribution (0052)', () => {
  it('every item of an attributed Drive import belongs to the donor; an unattributed one to nobody but its uploader', async () => {
    m.batches[0] = { ...m.batches[0], attributed_user_id: 'donor-1' } as never;
    m.rows = [row('p1')];
    await processDriveImports({ fetchImpl: fakeFetch({}).impl });
    expect(m.created[0]).toMatchObject({ uploadedBy: 'expert-1', attributedUserId: 'donor-1' });
    m.created = [];
    m.batches[0] = { ...m.batches[0], attributed_user_id: null } as never;
    m.rows = [row('p2')];
    await processDriveImports({ fetchImpl: fakeFetch({}).impl });
    expect(m.created[0]).toMatchObject({ uploadedBy: 'expert-1', attributedUserId: null });
  });
});
