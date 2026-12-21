import { describe, expect, it, vi } from 'vitest';

/** readUploadStatus marks which failed items "Retry AI" can requeue, and counts only those. */
const tables: Record<string, Record<string, unknown>[]> = {
  archive_batches: [{ id: 'b1', name: 'Box', created_by: null, created_at: '2026-12-20T09:00:00Z' }],
  items: [
    { id: 'film', title: 'Wedding film', status: 'pending', archive_batch_id: 'b1',
      item_files: [{ id: 'f-film', mime_type: 'video/mp4' }],
      ai_analyses: [{ id: 'a1', file_id: 'f-film', status: 'failed', error: 'x', created_at: '2026-12-20T10:00:00Z' }] },
    { id: 'poster', title: 'Poster', status: 'pending', archive_batch_id: 'b1',
      item_files: [{ id: 'f-poster', mime_type: 'image/jpeg' }],
      ai_analyses: [{ id: 'a2', file_id: 'f-poster', status: 'failed', error: 'y', created_at: '2026-12-20T10:00:00Z' }] },
    { id: 'mixed', title: 'Film and poster', status: 'shadow_gallery', archive_batch_id: 'b1',
      item_files: [{ id: 'f-v', mime_type: 'video/webm' }, { id: 'f-p', mime_type: 'application/pdf' }],
      ai_analyses: [{ id: 'a3', file_id: 'f-p', status: 'failed', error: 'z', created_at: '2026-12-20T10:00:00Z' }] },
    { id: 'done', title: 'Letter', status: 'pending', archive_batch_id: 'b1',
      item_files: [{ id: 'f-l', mime_type: 'image/png' }],
      ai_analyses: [{ id: 'a4', file_id: 'f-l', status: 'succeeded', error: null, created_at: '2026-12-20T10:00:00Z' }] },
  ],
  item_archive_paths: [],
};
const selects: string[] = [];
function builder(table: string) {
  const rows = tables[table] ?? [];
  const chain: Record<string, unknown> = {
    select: (columns: string) => { selects.push(`${table}:${columns}`); return chain; },
    then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null, count: 0 }).then(ok),
  };
  for (const name of ['eq', 'is', 'not', 'in', 'order', 'range']) chain[name] = () => chain;
  return chain;
}
vi.mock('@/lib/supabase/server', () => ({ createServerSupabase: async () => ({ from: builder }), getCurrentVolunteer: async () => null }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminSupabase: () => { throw new Error('no service role here'); } }));

describe('readUploadStatus', () => {
  it('flags video-only failures as not retryable and leaves them out of the batch retry count', async () => {
    const { readUploadStatus } = await import('@/lib/batches/queries');
    const status = await readUploadStatus();
    const [box] = status.batches;
    const byId = Object.fromEntries(box.items.map((i) => [i.id, i]));
    expect(byId.film).toMatchObject({ state: 'failed', retryable: false });
    expect(byId.poster).toMatchObject({ state: 'failed', retryable: true });
    expect(byId.mixed).toMatchObject({ state: 'failed', retryable: true });
    expect(byId.done).toMatchObject({ state: 'done', retryable: false });
    expect(box.failed).toBe(3);
    expect(box.retryable).toBe(2);
    expect(selects.find((s) => s.startsWith('items:'))).toContain('item_files(id, mime_type)');
    // The newest of the batch's creation and its readings' creation or claim times.
    expect(box.lastActivityAt).toBe('2026-12-20T10:00:00Z');
    expect(selects.find((s) => s.startsWith('items:'))).toContain('last_retry_at');
  });
});

describe('readRetryableItems', () => {
  it('lists only the batch items whose failure another try may fix', async () => {
    const { readRetryableItems } = await import('@/lib/batches/queries');
    tables.items.push({ id: 'paper', title: 'Newspaper', status: 'pending', archive_batch_id: 'b1',
      item_files: [{ id: 'f-paper', mime_type: 'image/jpeg' }],
      ai_analyses: [{ id: 'a5', file_id: 'f-paper', status: 'failed', error: 'The background reading failed (E-KPARNW) [ai:recitation].', created_at: '2026-12-20T10:00:00Z' }] });
    expect(await readRetryableItems('b1')).toEqual(['poster', 'mixed']);
  });
});

describe('readUploadStatus for a Google Drive import', () => {
  it('counts the import queue per batch and keeps an importing batch out of the fold', async () => {
    const { readUploadStatus } = await import('@/lib/batches/queries');
    Object.assign(tables.archive_batches[0], { source: 'google_drive', skipped_files: [{ path: 'C', fileName: 'Doc', mimeType: 'x', sizeBytes: null, reasonKey: 'google_workspace_doc' }] });
    tables.gdrive_import_items = [
      { batch_id: 'b1', status: 'imported', updated_at: '2026-12-20T11:00:00Z' },
      { batch_id: 'b1', status: 'failed', updated_at: '2026-12-20T11:05:00Z' },
      { batch_id: 'b1', status: 'pending', updated_at: '2026-12-20T09:30:00Z' },
      { batch_id: 'b1', status: 'processing', updated_at: '2026-12-20T09:30:00Z' },
    ];
    const [box] = (await readUploadStatus()).batches;
    expect(box.driveImport).toEqual({ total: 4, imported: 1, failed: 1, waiting: 2, skipped: 1 });
    expect(box.importWaiting).toBe(2);
    expect(box.lastActivityAt).toBe('2026-12-20T11:05:00Z');
  });
});
