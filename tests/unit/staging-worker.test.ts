// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeDb, type FakeDb } from './helpers/fake-staging-db';

/**
 * /api/cron/process-gdrive-import also fills the staging drafts' Drive
 * snapshots (0051): each Drive file streamed into staging/{draft}/…, a .txt
 * read into its item's empty note, 403/404 for good, 5xx retried (3 attempts,
 * once per run). Archive imports go first and are unchanged. No live calls.
 */

const m = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';
  return { db: null as unknown as FakeDb, createItem: vi.fn(), problems: [] as Record<string, unknown>[] };
});
vi.mock('@/lib/supabase/admin', () => ({ createAdminSupabase: () => m.db.client() }));
vi.mock('@/lib/items/mutations', () => ({ createItem: m.createItem }));
vi.mock('@/lib/duplicates/record', () => ({ recordDuplicateText: vi.fn() }));
vi.mock('@/lib/problems/record', () => ({ recordProblem: vi.fn(async (p: Record<string, unknown>) => { m.problems.push(p); }) }));

const { processDriveImports, MAX_IMPORT_ATTEMPTS } = await import('@/lib/gdrive/worker');

const DRAFT = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const staged = (id: string, extra: Record<string, unknown> = {}) => ({
  id, draft_id: DRAFT, item_id: 'item-1', role: 'media', drive_file_id: `drive${id.padStart(10, '0')}`,
  storage_path: `staging/${DRAFT}/${id}.jpg`, mime_type: 'image/jpeg', original_file_name: `${id}.jpg`, original_folder_path: 'Levi',
  copy_status: 'pending', copy_attempts: 0, last_attempt_at: null, created_at: `2026-12-21T10:00:0${id.length % 10}Z`, ...extra,
});

/** Drive answers by file id; Storage keeps what it is sent. */
function fakeFetch(drive: Record<string, number | string | 'error'>) {
  const stored = new Map<string, { size: number; upsert: string | null }>();
  const impl = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === 'project.supabase.test') {
      const reader = (init!.body as ReadableStream<Uint8Array>).getReader();
      let size = 0;
      for (;;) { const { value, done } = await reader.read(); if (done) break; size += value.byteLength; }
      stored.set(decodeURIComponent(url.pathname.replace('/storage/v1/object/heritage/', '')), { size, upsert: (init!.headers as Record<string, string>)['x-upsert'] });
      return new Response('{}', { status: 200 });
    }
    expect(url.origin).toBe('https://www.googleapis.com');
    const answer = drive[url.pathname.split('/').pop()!] ?? 200;
    if (answer === 'error') throw new TypeError('fetch failed');
    if (typeof answer === 'string') return new Response(answer, { status: 200 });
    return new Response(answer === 200 ? new Uint8Array([1, 2, 3, 4]) : '{}', { status: answer });
  });
  return { impl: impl as unknown as typeof fetch, stored };
}

beforeEach(() => {
  vi.stubEnv('GOOGLE_DRIVE_API_KEY', 'drive-key');
  m.problems = [];
  m.createItem.mockReset().mockResolvedValue({ id: 'archive-item' });
  m.db = createFakeDb({
    staging_items: [{ id: 'item-1', draft_id: DRAFT, note_text: null }],
    gdrive_import_items: [],
  });
});

describe('Drive snapshots for staging drafts', () => {
  it('streams each page into staging/ (overwriting a partial copy) and marks it ready', async () => {
    m.db.tables.staging_files.push(staged('p1'), staged('p2'));
    const { impl, stored } = fakeFetch({});
    const result = await processDriveImports({ fetchImpl: impl });
    expect(result.staging).toEqual({ copied: 2, failed: 0, retried: 0, remaining: 0 });
    expect([...stored.keys()]).toEqual([`staging/${DRAFT}/p1.jpg`, `staging/${DRAFT}/p2.jpg`]);
    expect([...stored.values()].every((v) => v.size === 4 && v.upsert === 'true')).toBe(true);
    expect(m.db.tables.staging_files.map((f) => f.copy_status)).toEqual(['ready', 'ready']);
  });

  it('a .txt is read into the item’s note when the note is still empty, and never stored', async () => {
    m.db.tables.staging_files.push(staged('t1', { role: 'text', storage_path: null, drive_file_id: 'driveTEXT000001' }));
    const { impl, stored } = fakeFetch({ driveTEXT000001: '\uFEFFThe wedding of Sara and David.\r\n' });
    await processDriveImports({ fetchImpl: impl });
    expect(m.db.tables.staging_items[0].note_text).toBe('The wedding of Sara and David.');
    expect(stored.size).toBe(0);
    // An expert's note is never replaced.
    m.db.tables.staging_items[0].note_text = 'Written by an expert';
    m.db.tables.staging_files.push(staged('t2', { role: 'text', storage_path: null, drive_file_id: 'driveTEXT000002' }));
    await processDriveImports({ fetchImpl: fakeFetch({ driveTEXT000002: 'Other text' }).impl });
    expect(m.db.tables.staging_items[0].note_text).toBe('Written by an expert');
  });

  it('403 or 404 fails the file for good, with its reason', async () => {
    m.db.tables.staging_files.push(staged('gone', { drive_file_id: 'driveGONE000001' }), staged('priv', { drive_file_id: 'drivePRIV000001' }));
    const result = await processDriveImports({ fetchImpl: fakeFetch({ driveGONE000001: 404, drivePRIV000001: 403 }).impl });
    expect(result.staging).toMatchObject({ copied: 0, failed: 2, retried: 0 });
    expect(m.db.tables.staging_files.map((f) => [f.copy_status, f.copy_error, f.copy_attempts])).toEqual([['failed', 'drive_unavailable', 0], ['failed', 'drive_unavailable', 0]]);
    expect(m.problems[0]).toMatchObject({ place: 'staging copy' });
  });

  it('5xx is retried, once per run, at most 3 attempts, then fails', async () => {
    m.db.tables.staging_files.push(staged('busy', { drive_file_id: 'driveBUSY000001' }));
    const { impl } = fakeFetch({ driveBUSY000001: 503 });
    for (let attempt = 1; attempt < MAX_IMPORT_ATTEMPTS; attempt++) {
      const result = await processDriveImports({ fetchImpl: impl });
      expect(result.items).toBe(1);
      expect(result.staging).toMatchObject({ retried: 1, failed: 0 });
      expect(m.db.tables.staging_files[0]).toMatchObject({ copy_status: 'pending', copy_attempts: attempt });
    }
    const last = await processDriveImports({ fetchImpl: impl });
    expect(last.staging).toMatchObject({ failed: 1, retried: 0, remaining: 0 });
    expect(m.db.tables.staging_files[0]).toMatchObject({ copy_status: 'failed', copy_error: 'drive_temporary', copy_attempts: 3 });
    expect(m.problems[0]).toMatchObject({ place: 'staging copy (will retry)' });
  });

  it('archive imports still go first and are unchanged; both share the per-run cap', async () => {
    m.db.tables.archive_batches.push({ id: 'b1', created_by: 'expert', import_settings: { period: null, collectorCreditRequired: false, collectorName: null, consentVersion: 'v1', language: 'he' } });
    m.db.tables.gdrive_import_items.push({
      id: 'g1', batch_id: 'b1', item_key: 'levi/x', item_name: 'x', role: 'media', position: 0, drive_file_id: 'driveIMPORT0001',
      folder_path: 'Levi', file_name: 'x.jpg', mime_type: 'image/jpeg', size_bytes: 4, attempts: 0, status: 'pending', created_at: '2026-12-21T09:00:00Z',
    });
    m.db.tables.staging_files.push(staged('p1'), staged('p2'));
    const result = await processDriveImports({ fetchImpl: fakeFetch({}).impl, perRun: 2 });
    expect(result).toMatchObject({ items: 2, created: 1, stopReason: 'per_run_limit' });
    expect(m.db.tables.gdrive_import_items[0]).toMatchObject({ status: 'imported', result: 'created' });
    expect(result.staging).toMatchObject({ copied: 1, remaining: 1 });
    expect(m.createItem).toHaveBeenCalledTimes(1);
  });

  it('takes back a file a dead run left processing', async () => {
    m.db.tables.staging_files.push(staged('p1', { copy_status: 'processing', last_attempt_at: '2026-01-01T00:00:00Z' }));
    await processDriveImports({ fetchImpl: fakeFetch({}).impl });
    expect(m.db.tables.staging_files[0].copy_status).toBe('ready');
  });

  it('before 0051 (no staging table), the worker runs archive imports exactly as before', async () => {
    const client = m.db.client() as { from: (t: string) => unknown };
    const original = client.from;
    client.from = (table: string) => {
      if (table !== 'staging_files') return original(table);
      const missing = { error: { code: '42P01', message: 'relation does not exist' }, data: null, count: null };
      const chain: Record<string, unknown> = {};
      for (const name of ['select', 'update', 'eq', 'lt', 'in', 'order', 'limit']) chain[name] = () => chain;
      chain.then = (ok: (v: unknown) => unknown) => Promise.resolve(missing).then(ok);
      return chain;
    };
    const result = await processDriveImports({ fetchImpl: fakeFetch({}).impl });
    expect(result.stopReason).toBe('done');
    expect(result.staging.remaining).toBe(0);
  });
});
