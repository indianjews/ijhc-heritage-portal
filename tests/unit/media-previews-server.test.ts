// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { THUMB_MAX_BYTES, isThumbnailPath, sniffThumbnail, wantsThumbnail } from '@/lib/files/thumbnails';

/**
 * Posters for videos and PDFs on the server (0056): the migration, the sign
 * and attach routes, who may see a poster (exactly who may see its file), and
 * that deleting a record takes its poster with it.
 */

const ITEM = '11111111-1111-4111-8111-111111111111';
const FILE = '22222222-2222-4222-8222-222222222222';
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

const m = vi.hoisted(() => ({
  volunteer: null as null | { id: string; role: string },
  profile: null as null | { id: string; role: string },
  admin: null as null | { id: string },
  file: null as Record<string, unknown> | null,
  stored: {} as Record<string, Uint8Array>,
  removed: [] as string[][],
  updates: [] as Record<string, unknown>[],
  updateError: null as null | { code: string },
  guard: null as Response | null,
  ownership: null as Record<string, unknown> | null,
  share: null as null | { fileIndex: Map<string, { storagePath: string; previewPath: string | null; thumbnailPath: string | null }> },
  purgeFiles: [] as Record<string, unknown>[],
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminSupabase: () => ({
    storage: {
      from: () => ({
        createSignedUploadUrl: async (p: string) => ({ data: { path: p, token: 'tok' }, error: null }),
        createSignedUrl: async (p: string) => ({ data: { signedUrl: `https://storage.example/${p}?sig` }, error: null }),
        download: async (p: string) => (m.stored[p] ? { data: new Blob([m.stored[p] as BlobPart]), error: null } : { data: null, error: { message: 'missing' } }),
        remove: async (paths: string[]) => { m.removed.push(paths); return { data: null, error: null }; },
        upload: async () => ({ error: null }),
      }),
    },
    from: () => {
      const chain = {
        select: () => chain, eq: () => chain,
        maybeSingle: async () => ({ data: m.file, error: null }),
        update: (values: Record<string, unknown>) => { m.updates.push(values); return { eq: () => ({ eq: async () => ({ error: m.updateError }) }) }; },
      };
      return chain;
    },
  }),
}));
vi.mock('@/lib/supabase/server', () => ({
  getCurrentVolunteer: async () => m.volunteer,
  getCurrentProfile: async () => m.profile ?? m.volunteer,
  getCurrentAdmin: async () => m.admin,
  createServerSupabase: async () => ({
    from: () => {
      const chain = {
        select: () => chain, eq: () => chain, not: () => chain,
        delete: () => chain,
        then: (resolve: (v: unknown) => unknown) => resolve({ data: m.purgeFiles, error: null, count: 1 }),
      };
      return chain;
    },
  }),
}));
vi.mock('@/lib/items/review-guard', () => ({ reviewGuard: async () => m.guard }));
vi.mock('@/lib/items/queries', () => ({ readItemOwnership: async () => m.ownership }));
vi.mock('@/lib/sharing/server', () => ({ loadShare: async () => m.share }));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t: (key: string) => key }) }));
vi.mock('@/lib/rate-limit', () => ({ clientKey: () => 'test', rateLimit: () => ({ allowed: true }) }));
vi.mock('@/lib/files/sign-limit', () => ({ signLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key-for-grants');

const sign = await import('@/app/api/uploads/thumbnail/route');
const attach = await import('@/app/api/items/[id]/thumbnail/route');
const files = await import('@/app/api/files/[fileId]/route');
const shareFiles = await import('@/app/api/shares/[token]/files/[fileId]/route');
const { issueGrant } = await import('@/lib/files/grant');
const { checkStoredThumbnail, grantedThumbnail } = await import('@/lib/files/thumbnails-server');

const POSTER = 'thumbnails/2026/12/0f1e2d3c-aaaa-4bbb-8ccc-123456789abc.jpg';
const claim = (p = POSTER) => ({ path: p, ...issueGrant(p) });
const json = (url: string, body: unknown) => new NextRequest(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const fileRow = (over: Record<string, unknown> = {}) => ({
  id: FILE, item_id: ITEM, storage_path: 'uploads/2026/12/film.mp4', preview_path: null, thumbnail_path: POSTER, mime_type: 'video/mp4', checksum: 'x',
  items: { status: 'pending', access: 'public', deleted_at: null, collector_name: null, source: null }, ...over,
});

beforeEach(() => {
  Object.assign(m, { volunteer: null, profile: null, admin: null, file: null, stored: {}, removed: [], updates: [], updateError: null, guard: null, ownership: null, share: null, purgeFiles: [] });
});

describe('0056_file_thumbnails.sql', () => {
  const raw = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/0056_file_thumbnails.sql'), 'utf8');
  const sql = raw.replace(/--.*$/gm, '');
  it('follows 0055: a nullable thumbnail_path with a strict check, in one transaction', () => {
    const names = fs.readdirSync(path.join(process.cwd(), 'supabase/migrations')).sort();
    expect(names[names.indexOf('0056_file_thumbnails.sql') - 1]).toBe('0055_banner_archive_items.sql');
    expect(sql).toMatch(/add column if not exists thumbnail_path text;/);
    expect(sql).toMatch(/position\('\.\.' in thumbnail_path\) = 0/);
    expect(sql).toContain("thumbnail_path ~ '^thumbnails(/[A-Za-z0-9][A-Za-z0-9._-]*)+\\.(jpg|webp)$'");
    expect(sql.trim().startsWith('begin;')).toBe(true);
    expect(sql.trim().endsWith('commit;')).toBe(true);
  });
  it('a cancelled batch also returns its posters to be removed; nothing is granted to anon', () => {
    expect(sql).toMatch(/create or replace function public\.cancel_archive_batch/);
    expect(sql).toMatch(/select f\.thumbnail_path from item_files f/);
    expect(sql).not.toMatch(/to anon/);
  });
  it('the runbook has its undo', () => {
    const row = fs.readFileSync(path.join(process.cwd(), 'docs/RUNBOOK.md'), 'utf8').split('\n').find((l) => l.startsWith('| 0056 |'))!;
    for (const part of ['thumbnail_path', 'item_files_thumbnail_path_check', 'cancel_archive_batch', 'drop column']) expect(row).toContain(part);
  });
  it('the app’s path rule is the database’s (the same cases as the scratch Postgres run)', () => {
    for (const bad of ['/thumbnails/a.jpg', 'thumbnails/../x.jpg', 'thumbnails//a.jpg', 'thumbnails/a.png', 'uploads/2026/a.jpg', 'thumbnails/a b.jpg', 'thumbnails/.hidden.jpg', 'thumbnails/a.jpg/', 'thumbnails/a.JPG']) {
      expect(isThumbnailPath(bad)).toBe(false);
    }
    expect(isThumbnailPath(POSTER)).toBe(true);
    expect(isThumbnailPath('thumbnails/2026/12/ok.webp')).toBe(true);
  });
});

describe('the rules', () => {
  it('only videos and PDFs; bytes are what their signature says', () => {
    expect([wantsThumbnail('video/mp4'), wantsThumbnail('video/quicktime'), wantsThumbnail('application/pdf'), wantsThumbnail('image/jpeg'), wantsThumbnail('audio/mpeg')])
      .toEqual(['video', 'video', 'pdf', null, null]);
    expect(sniffThumbnail(JPEG)).toBe('image/jpeg');
    expect(sniffThumbnail(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniffThumbnail(PNG)).toBeNull();
  });
  it('a claim counts only with its own grant, unexpired, on a poster path', () => {
    expect(grantedThumbnail(claim())).toBe(POSTER);
    expect(grantedThumbnail({ ...claim(), path: 'thumbnails/2026/12/other.jpg' })).toBeNull();
    expect(grantedThumbnail({ ...claim('uploads/2026/12/x.jpg') })).toBeNull();
    expect(grantedThumbnail({ ...claim(), expiresAt: Date.now() - 1 })).toBeNull();
  });
  it('a stored poster is kept only if it is a JPEG/WebP of at most 500 KB; otherwise it is removed', async () => {
    m.stored[POSTER] = JPEG;
    expect(await checkStoredThumbnail(POSTER)).toBe(true);
    m.stored[POSTER] = PNG;
    expect(await checkStoredThumbnail(POSTER)).toBe(false);
    m.stored[POSTER] = new Uint8Array(THUMB_MAX_BYTES + 1).fill(0xff);
    expect(await checkStoredThumbnail(POSTER)).toBe(false);
    expect(m.removed).toEqual([[POSTER], [POSTER]]);
  });
});

describe('POST /api/uploads/thumbnail', () => {
  const ask = (body: unknown) => sign.POST(json('https://a.example/api/uploads/thumbnail', body));
  it('signs a JPEG or WebP of at most 500 KB, always to a fresh name under thumbnails/, with a grant', async () => {
    const response = await ask({ mimeType: 'image/webp', byteSize: 1000 });
    const { data } = await response.json();
    expect(data.path).toMatch(/^thumbnails\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.webp$/);
    expect(grantedThumbnail({ path: data.path, grant: data.grant, expiresAt: data.expiresAt })).toBe(data.path);
  });
  it('refuses any other type, anything over 500 KB, and a path of the caller’s choosing', async () => {
    expect((await ask({ mimeType: 'image/png', byteSize: 1000 })).status).toBe(400);
    expect((await ask({ mimeType: 'image/svg+xml', byteSize: 1000 })).status).toBe(400);
    expect((await ask({ mimeType: 'image/jpeg', byteSize: THUMB_MAX_BYTES + 1 })).status).toBe(400);
    expect((await ask({ mimeType: 'image/jpeg', byteSize: 1000, path: 'thumbnails/mine.jpg' })).status).toBe(400);
  });
});

describe('POST /api/items/[id]/thumbnail', () => {
  const post = (body: unknown) => attach.POST(json(`https://a.example/api/items/${ITEM}/thumbnail`, body), { params: Promise.resolve({ id: ITEM }) });
  beforeEach(() => { m.volunteer = { id: 'expert', role: 'volunteer' }; m.file = fileRow({ thumbnail_path: null }); m.stored[POSTER] = JPEG; });

  it('signed out or a contributor: 401; a record the expert may not edit: the guard’s answer', async () => {
    m.volunteer = null;
    expect((await post({ fileId: FILE, thumbnail: claim() })).status).toBe(401);
    m.volunteer = { id: 'expert', role: 'volunteer' };
    m.guard = new Response(null, { status: 403 });
    expect((await post({ fileId: FILE, thumbnail: claim() })).status).toBe(403);
    expect(m.updates).toEqual([]);
  });
  it('a forged or foreign poster path: 403, nothing written', async () => {
    expect((await post({ fileId: FILE, thumbnail: { ...claim(), path: 'thumbnails/2026/12/forged.jpg' } })).status).toBe(403);
    expect((await post({ fileId: FILE, thumbnail: claim('uploads/2026/12/x.jpg') })).status).toBe(403);
    expect(m.updates).toEqual([]);
  });
  it('only a video or PDF of this record; bytes that are not a small JPEG/WebP are refused and removed', async () => {
    m.file = null;
    expect((await post({ fileId: FILE, thumbnail: claim() })).status).toBe(404);
    m.file = fileRow({ mime_type: 'image/jpeg', thumbnail_path: null });
    expect((await post({ fileId: FILE, thumbnail: claim() })).status).toBe(400);
    m.file = fileRow({ thumbnail_path: null });
    m.stored[POSTER] = PNG;
    expect((await post({ fileId: FILE, thumbnail: claim() })).status).toBe(415);
    expect(m.updates).toEqual([]);
    expect(m.removed.flat()).toContain(POSTER);
  });
  it('attaches it, removes the poster it replaces, and answers the poster’s address', async () => {
    m.file = fileRow({ thumbnail_path: 'thumbnails/2026/11/old.jpg' });
    const response = await post({ fileId: FILE, thumbnail: claim() });
    expect(response.status).toBe(200);
    expect(m.updates).toEqual([{ thumbnail_path: POSTER }]);
    expect(m.removed).toContainEqual(['thumbnails/2026/11/old.jpg']);
    expect((await response.json()).data.poster).toMatch(new RegExp(`^/api/files/${FILE}\\?poster&v=\\d+$`));
  });
  it('before 0056: 503, and the uploaded poster is removed', async () => {
    m.updateError = { code: '42703' };
    expect((await post({ fileId: FILE, thumbnail: claim() })).status).toBe(503);
    expect(m.removed.flat()).toContain(POSTER);
  });
});

describe('GET /api/files/[id]?poster — exactly the parent file’s rules', () => {
  const get = (query = '?poster') => files.GET(new NextRequest(`https://a.example/api/files/${FILE}${query}`), { params: Promise.resolve({ fileId: FILE }) });

  it('a pending record’s poster is never served to a signed-out visitor', async () => {
    m.file = fileRow();
    const response = await get();
    expect(response.status).toBe(403);
    expect(response.headers.get('location')).toBeNull();
  });
  it('nor to another signed-in person; but to its owner and to experts — the poster, not the video', async () => {
    m.file = fileRow();
    m.profile = { id: 'someone', role: 'pending' };
    m.ownership = { uploaded_by: 'owner', attributed_user_id: null, deleted_at: null };
    expect((await get()).status).toBe(403);
    m.profile = { id: 'owner', role: 'pending' };
    expect((await get()).headers.get('location')).toBe(`https://storage.example/${POSTER}?sig`);
    m.profile = null; m.volunteer = { id: 'expert', role: 'volunteer' };
    expect((await get()).headers.get('location')).toBe(`https://storage.example/${POSTER}?sig`);
  });
  it('a published record’s poster goes to anyone; a file without one answers 404; a binned record only to an administrator', async () => {
    m.file = fileRow({ items: { status: 'accepted', access: 'public', deleted_at: null } });
    expect((await get()).status).toBe(307);
    m.file = fileRow({ thumbnail_path: null, items: { status: 'accepted', access: 'public', deleted_at: null } });
    expect((await get()).status).toBe(404);
    m.file = fileRow({ items: { status: 'accepted', access: 'public', deleted_at: '2026-12-01' } });
    m.volunteer = { id: 'expert', role: 'volunteer' };
    expect((await get()).status).toBe(403);
  });
});

describe('GET /api/shares/[token]/files/[id]?poster', () => {
  const get = () => shareFiles.GET(new NextRequest(`https://a.example/api/shares/tok/files/${FILE}?poster`), { params: Promise.resolve({ token: 'tok', fileId: FILE }) });
  it('only for a file the link shows now, and only when it has a poster', async () => {
    m.share = { fileIndex: new Map() };
    expect((await get()).status).toBe(404);
    m.share = { fileIndex: new Map([[FILE, { storagePath: 'uploads/x.mp4', previewPath: null, thumbnailPath: null }]]) };
    expect((await get()).status).toBe(404);
    m.share = { fileIndex: new Map([[FILE, { storagePath: 'uploads/x.mp4', previewPath: null, thumbnailPath: POSTER }]]) };
    const response = await get();
    expect(response.headers.get('location')).toBe(`https://storage.example/${POSTER}?sig`);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });
});

describe('deleting a record for good', () => {
  it('removes the master, its derivative and its poster', async () => {
    const { purgeItem } = await import('@/lib/items/mutations');
    m.purgeFiles = [
      { storage_path: 'uploads/a.mp4', preview_path: null, thumbnail_path: POSTER },
      { storage_path: 'uploads/b.tif', preview_path: 'renditions/b.jpg', thumbnail_path: null },
    ];
    expect(await purgeItem(ITEM)).toBe(true);
    expect(m.removed).toEqual([['uploads/a.mp4', POSTER, 'uploads/b.tif', 'renditions/b.jpg']]);
  });
});
