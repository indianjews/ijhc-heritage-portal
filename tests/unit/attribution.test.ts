import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { en, format, type MessageKey } from '@/lib/i18n/messages';

/**
 * Attribution (0052): looking accounts up, creating a Collection Upload for a
 * donor, and changing a batch's or an item's attribution afterwards. Experts
 * and administrators only; minimal payloads; an attribution always names a
 * real account.
 */

const DONOR = '9d3f0c1e-1a2b-4c3d-8e4f-5a6b7c8d9e0f';
const ITEM = '7f8c1b2e-0d4a-4b6e-9a51-2f3c4d5e6f70';
const BATCH = '3c2b1a0f-9e8d-4c7b-a6f5-e4d3c2b1a0f9';
const m = vi.hoisted(() => ({
  profile: null as null | { id: string; role: string; email: string; full_name?: string | null },
  uploader: null as null | { access: 'expert' | 'window'; profile: { id: string; role: string; email: string } },
  profiles: [] as { id: string; full_name: string | null; email: string; role?: string }[],
  queries: [] as { table: string; select?: string; or?: string; limit?: number; in?: string[] }[],
  createBatch: vi.fn(async (input: Record<string, unknown>) => ({ id: 'b-1', name: String(input.name) })),
  start: vi.fn(async () => ({ batchId: 'b-2', queued: 3 })),
  inspect: vi.fn(async () => ({ rootName: 'Levi', folderId: 'f', items: [{ key: 'a' }], skipped: [] })),
  setItem: vi.fn(async () => true),
  setBatch: vi.fn(async () => ({ items: 7 })),
  ownership: null as null | Record<string, unknown>,
}));

vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t: (k: MessageKey, v?: Record<string, string | number>) => format(en[k], v), language: { code: 'en' } }) }));
vi.mock('@/lib/supabase/server', () => ({
  getCurrentProfile: async () => m.profile,
  getCurrentVolunteer: async () => (m.profile && (m.profile.role === 'volunteer' || m.profile.role === 'admin') ? m.profile : null),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminSupabase: () => ({
    from: (table: string) => {
      const q: (typeof m.queries)[number] = { table };
      m.queries.push(q);
      const rows = () => m.profiles.filter((p) => !q.in || q.in.includes(p.id));
      const builder = {
        select(columns: string) { q.select = columns; return builder; },
        or(filter: string) { q.or = filter; return builder; },
        order() { return builder; },
        in(_: string, ids: string[]) { q.in = ids; return builder; },
        limit(n: number) { q.limit = n; return builder; },
        then(resolve: (v: unknown) => unknown) { return Promise.resolve({ data: rows(), error: null }).then(resolve); },
      };
      return builder;
    },
  }),
}));
vi.mock('@/lib/items/queries', () => ({
  likeTerm: (q: string) => q.replace(/[\\%_]/g, (c) => `\\${c}`),
  readItemOwnership: async () => m.ownership,
}));
vi.mock('@/lib/upload/archive-access-server', () => ({ getArchiveUploader: async () => m.uploader }));
vi.mock('@/lib/batches/mutations', () => ({ createArchiveBatch: m.createBatch }));
vi.mock('@/lib/gdrive/import', () => ({ inspectDriveFolder: m.inspect, startDriveImport: m.start }));
vi.mock('@/lib/items/mutations', () => ({ setItemAttribution: m.setItem, setBatchAttribution: m.setBatch }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const search = await import('@/app/api/users/search/route');
const batches = await import('@/app/api/archive-batches/route');
const driveStart = await import('@/app/api/import/gdrive/start/route');
const batchAttribution = await import('@/app/api/archive-batches/[id]/attribution/route');
const itemAttribution = await import('@/app/api/items/[id]/attribution/route');

const EXPERT = { id: 'e-1', role: 'volunteer', email: 'e@example.org' };
const ADMIN = { id: 'a-1', role: 'admin', email: 'a@example.org' };
const PENDING = { id: 'p-1', role: 'pending', email: 'p@example.org' };
const req = (url: string, method = 'GET', body?: unknown) => new NextRequest(`https://a.example${url}`, {
  method, headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.9.0.${Math.floor(Math.random() * 250)}` },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  m.profile = null; m.uploader = null; m.queries = []; m.ownership = null;
  m.profiles = [{ id: DONOR, full_name: 'Ruth Levi', email: 'ruth@example.org', role: 'pending' }];
  for (const fn of [m.createBatch, m.start, m.setItem, m.setBatch, m.inspect]) fn.mockClear();
});

describe('GET /api/users/search', () => {
  it('401 signed out, 403 for a pending account, before anything is read', async () => {
    expect((await search.GET(req('/api/users/search?q=ruth'))).status).toBe(401);
    m.profile = PENDING;
    expect((await search.GET(req('/api/users/search?q=ruth'))).status).toBe(403);
    expect(m.queries).toHaveLength(0);
  });

  it('experts and administrators get id, name and e-mail only, at most 10, by name or e-mail', async () => {
    for (const who of [EXPERT, ADMIN]) {
      m.profile = who;
      m.queries = [];
      const response = await search.GET(req('/api/users/search?q=Ru%25th'));
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect((await response.json()).data.users).toEqual([{ id: DONOR, name: 'Ruth Levi', email: 'ruth@example.org' }]);
      expect(m.queries[0]).toMatchObject({ table: 'profiles', select: 'id, full_name, email', limit: 10 });
      // The wildcard typed is a literal, and both columns are searched.
      expect(m.queries[0].or).toBe('full_name.ilike.%Ru\\%th%,email.ilike.%Ru\\%th%');
    }
  });

  it('fewer than two characters finds nothing and asks nothing', async () => {
    m.profile = EXPERT;
    expect((await (await search.GET(req('/api/users/search?q=r'))).json()).data.users).toEqual([]);
    expect(m.queries).toHaveLength(0);
  });
});

describe('creating a Collection Upload for a donor', () => {
  it('an expert may attribute a new batch to a registered account', async () => {
    m.uploader = { access: 'expert', profile: EXPERT };
    expect((await batches.POST(req('/api/archive-batches', 'POST', { name: 'Box', attributedUserId: DONOR }))).status).toBe(201);
    expect(m.createBatch).toHaveBeenCalledWith({ name: 'Box', createdBy: 'e-1', attributedUserId: DONOR });
  });

  it('a windowed pending account uploads only as itself; an unknown account is refused', async () => {
    m.uploader = { access: 'window', profile: PENDING };
    expect((await batches.POST(req('/api/archive-batches', 'POST', { name: 'Box', attributedUserId: DONOR }))).status).toBe(403);
    m.uploader = { access: 'expert', profile: EXPERT };
    expect((await batches.POST(req('/api/archive-batches', 'POST', { name: 'Box', attributedUserId: '11111111-1111-4111-8111-111111111111' }))).status).toBe(422);
    expect(m.createBatch).not.toHaveBeenCalled();
  });

  it('a Drive import carries the attribution to its batch', async () => {
    m.profile = EXPERT;
    const body = { url: 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz', periodUnknown: true, creditRequired: false, consentVersion: 'v1', attributedUserId: DONOR };
    expect((await driveStart.POST(req('/api/import/gdrive/start', 'POST', body))).status).toBe(201);
    expect(m.start).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'e-1', DONOR);
  });
});

describe('changing an attribution afterwards', () => {
  it('a batch, and every item in it: experts only; null clears it', async () => {
    m.profile = PENDING;
    expect((await batchAttribution.PATCH(req('/x', 'PATCH', { attributedUserId: DONOR }), ctx(BATCH))).status).toBe(403);
    m.profile = EXPERT;
    const set = await batchAttribution.PATCH(req('/x', 'PATCH', { attributedUserId: DONOR }), ctx(BATCH));
    expect(set.status).toBe(200);
    expect((await set.json()).data).toEqual({ attributedUserId: DONOR, items: 7 });
    expect(m.setBatch).toHaveBeenCalledWith(BATCH, DONOR);
    await batchAttribution.PATCH(req('/x', 'PATCH', { attributedUserId: null }), ctx(BATCH));
    expect(m.setBatch).toHaveBeenLastCalledWith(BATCH, null);
    expect((await batchAttribution.PATCH(req('/x', 'PATCH', { attributedUserId: '11111111-1111-4111-8111-111111111111' }), ctx(BATCH))).status).toBe(422);
    expect((await batchAttribution.PATCH(req('/x', 'PATCH', { attributedUserId: DONOR, extra: 1 }), ctx(BATCH))).status).toBe(400);
  });

  it('one item, under the same rule as editing it (a published record: its uploader, approver or an administrator)', async () => {
    m.profile = EXPERT;
    m.ownership = { id: ITEM, status: 'pending', deleted_at: null, uploaded_by: 'someone', attributed_user_id: null, reviewed_by: null };
    expect((await itemAttribution.PATCH(req('/x', 'PATCH', { attributedUserId: DONOR }), ctx(ITEM))).status).toBe(200);
    expect(m.setItem).toHaveBeenCalledWith(ITEM, DONOR, 'e-1');
    m.ownership = { ...m.ownership, status: 'accepted' };
    expect((await itemAttribution.PATCH(req('/x', 'PATCH', { attributedUserId: DONOR }), ctx(ITEM))).status).toBe(403);
    m.profile = ADMIN;
    expect((await itemAttribution.PATCH(req('/x', 'PATCH', { attributedUserId: null }), ctx(ITEM))).status).toBe(200);
    m.profile = PENDING;
    expect((await itemAttribution.PATCH(req('/x', 'PATCH', { attributedUserId: DONOR }), ctx(ITEM))).status).toBe(403);
    m.profile = EXPERT;
    m.ownership = null;
    expect((await itemAttribution.PATCH(req('/x', 'PATCH', { attributedUserId: DONOR }), ctx(ITEM))).status).toBe(404);
  });
});
