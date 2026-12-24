// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';

/**
 * createItem and posters (0056): a poster is stored on the file row only when
 * the bytes it points at really are a small JPEG/WebP and the file is a video
 * or PDF; otherwise it is removed and the upload goes on without one. A
 * database without 0056 still takes the upload (the poster is dropped).
 */

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9]);
const POSTER = 'thumbnails/2026/12/0f1e2d3c-aaaa-4bbb-8ccc-123456789abc.jpg';
const m = vi.hoisted(() => ({
  stored: {} as Record<string, Uint8Array>,
  removed: [] as string[][],
  fileInserts: [] as Record<string, unknown>[][],
  rejectThumbnailColumn: false,
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminSupabase: () => ({
    rpc: async () => ({ data: null, error: null }),
    storage: { from: () => ({
      download: async (p: string) => (m.stored[p] ? { data: new Blob([m.stored[p] as BlobPart]), error: null } : { data: null, error: { message: 'missing' } }),
      remove: async (paths: string[]) => { m.removed.push(paths); return { data: null, error: null }; },
    }) },
    from: (table: string) => {
      let rows: Record<string, unknown>[] = [];
      const chain = {
        insert: (value: Record<string, unknown> | Record<string, unknown>[]) => {
          rows = (Array.isArray(value) ? value : [value]).map((row, i) => ({ id: `${table}-${i}`, ...row }));
          if (table === 'item_files') m.fileInserts.push(rows);
          return chain;
        },
        select: () => chain, eq: () => chain, delete: () => chain,
        single: async () => ({ data: { id: 'item-1', title: 'T', status: 'pending' }, error: null }),
        then: (resolve: (v: unknown) => unknown) => resolve(
          table === 'item_files' && m.rejectThumbnailColumn && rows.some((row) => 'thumbnail_path' in row)
            ? { data: null, error: { code: '42703', message: 'column "thumbnail_path" does not exist' } }
            : { data: rows, error: null },
        ),
      };
      return chain;
    },
  }),
}));
vi.mock('@/lib/supabase/server', () => ({ createServerSupabase: async () => ({}), getCurrentVolunteer: async () => null }));
vi.mock('@/lib/files/server-hash', () => ({ storedChecksum: async () => 'a'.repeat(64) }));
vi.mock('@/lib/vocabulary/mutations', () => ({ recordCandidates: async () => {}, recordContributorCandidates: async () => {}, acceptCandidate: vi.fn(), declineCandidate: vi.fn() }));

const { createItem } = await import('@/lib/items/mutations');
const upload = (mimeType: string, thumbnailPath: string | null) => createItem({
  uploadedBy: null, title: 'T', source: null, sourceUrl: null, contributorEmail: null, contributorFullName: null, consentVersion: 'v',
  contributorDescription: null, contributorKeywords: [], contributorFields: [], collectorName: null, collectorCreditRequired: false,
  files: [{ storagePath: 'uploads/2026/12/f', previewPath: null, thumbnailPath, fileName: 'f', mimeType, byteSize: 10, width: null, height: null, durationMs: null, analysis: null, analysisError: null, noAnalysis: true }],
} as never);
const insertedPoster = () => m.fileInserts.at(-1)![0].thumbnail_path;

beforeEach(() => { m.stored = {}; m.removed = []; m.fileInserts = []; m.rejectThumbnailColumn = false; });

it('a real JPEG poster of a video is stored on its file row', async () => {
  m.stored[POSTER] = JPEG;
  await upload('video/mp4', POSTER);
  expect(insertedPoster()).toBe(POSTER);
  expect(m.removed).toEqual([]);
});

it('bytes that are not a JPEG/WebP: no poster, the object removed, the upload still made', async () => {
  m.stored[POSTER] = PNG;
  await upload('application/pdf', POSTER);
  expect(insertedPoster()).toBeUndefined();
  expect(m.removed.flat()).toContain(POSTER);
});

it('an image never takes a poster (it is its own picture)', async () => {
  m.stored[POSTER] = JPEG;
  await upload('image/jpeg', POSTER);
  expect(insertedPoster()).toBeUndefined();
  expect(m.removed.flat()).toContain(POSTER);
});

it('without 0056, the upload is kept and the poster dropped', async () => {
  m.stored[POSTER] = JPEG;
  m.rejectThumbnailColumn = true;
  await expect(upload('video/mp4', POSTER)).resolves.toBeTruthy();
  expect(m.fileInserts).toHaveLength(2);
  expect('thumbnail_path' in m.fileInserts[1][0]).toBe(false);
  expect(m.removed.flat()).toContain(POSTER);
});
