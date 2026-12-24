import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { en, format, type MessageKey } from '@/lib/i18n/messages';

/**
 * A share link's life (24.12.2026), end to end over an in-memory copy of the
 * tables: deactivate (kept, no pictures, /share/[token] 404), renew (same
 * address, pictures back; never for a blocked account), delete permanently
 * (row and items gone, from active or deactivated), and nobody else's link
 * can be touched. The real routes, the real loadShare, the real list.
 */

const ME = '0aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = '0bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ACTIVE = '30000000-0000-4000-8000-000000000001';
const SECOND = '30000000-0000-4000-8000-000000000002';
const THEIRS = '30000000-0000-4000-8000-000000000003';
const ITEM = '10000000-0000-4000-8000-000000000001';
const token = (c: string) => c.repeat(43);

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]> }));
const m = vi.hoisted(() => ({ profile: null as null | Row }));

/** A small query builder: filters, then select / update / delete when awaited, with share_links → share_link_items cascading. */
vi.mock('@/lib/supabase/admin', () => ({
  createAdminSupabase: () => ({
    from(table: string) {
      const filters: ((r: Row) => boolean)[] = [];
      let mode: 'select' | 'update' | 'delete' = 'select';
      let patch: Row = {};
      let columns = '';
      let limit = Infinity;
      const matching = () => (db.tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
      const shape = (r: Row): Row => {
        if (table === 'items') return { ...r, item_files: (db.tables.item_files ?? []).filter((f) => f.item_id === r.id) };
        if (table === 'share_links' && columns.includes('share_link_items(count)')) {
          return { ...r, share_link_items: [{ count: (db.tables.share_link_items ?? []).filter((i) => i.share_link_id === r.id).length }] };
        }
        return { ...r };
      };
      const run = () => {
        const hit = matching();
        if (mode === 'update') hit.forEach((r) => Object.assign(r, patch));
        if (mode === 'delete') {
          const gone = new Set(hit);
          db.tables[table] = db.tables[table].filter((r) => !gone.has(r));
          if (table === 'share_links') {
            const ids = new Set(hit.map((r) => r.id));
            db.tables.share_link_items = db.tables.share_link_items.filter((r) => !ids.has(r.share_link_id));
          }
        }
        return { data: hit.slice(0, limit).map(shape), error: null };
      };
      const builder = {
        select: (cols = '') => { columns = cols; return builder; },
        update: (p: Row) => { mode = 'update'; patch = p; return builder; },
        delete: () => { mode = 'delete'; return builder; },
        eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return builder; },
        in: (c: string, v: unknown[]) => { filters.push((r) => v.includes(r[c])); return builder; },
        is: (c: string, v: unknown) => { filters.push((r) => (r[c] ?? null) === v); return builder; },
        or: (f: string) => { const owner = /attributed_user_id\.eq\.([0-9a-f-]+)/.exec(f)![1]; filters.push((r) => (r.attributed_user_id ?? r.uploaded_by) === owner); return builder; },
        order: () => builder,
        limit: (n: number) => { limit = n; return builder; },
        range: (from: number, to: number) => { limit = to - from + 1; return builder; },
        maybeSingle: async () => { const { data } = run(); return { data: data[0] ?? null, error: null }; },
        single: async () => { const { data } = run(); return { data: data[0] ?? null, error: null }; },
        then: (resolve: (v: unknown) => unknown) => resolve(run()),
      };
      return builder;
    },
    storage: { from: () => ({ createSignedUrl: async (p: string) => ({ data: { signedUrl: `https://storage.example/${p}` }, error: null }) }) },
  }),
}));
vi.mock('@/lib/supabase/server', () => ({ getCurrentProfile: async () => m.profile }));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t: (k: MessageKey, v?: Record<string, string | number>) => format(en[k], v), language: { code: 'en' } }) }));

const one = await import('@/app/api/my-shares/[id]/route');
const list = await import('@/app/api/my-shares/route');
const { loadShare } = await import('@/lib/sharing/server');

const me = (over: Row = {}) => ({ id: ME, role: 'pending', full_name: 'Ruth', sharing_blocked: false, unapproved_sharing_mode: 'disabled', unapproved_sharing_expires_at: null, ...over });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const deactivate = (id: string) => one.DELETE(new NextRequest(`https://a.example/api/my-shares/${id}`, { method: 'DELETE' }), ctx(id));
const destroy = (id: string) => one.DELETE(new NextRequest(`https://a.example/api/my-shares/${id}?permanent=true`, { method: 'DELETE' }), ctx(id));
const renew = (id: string, body: unknown = { action: 'renew' }) => one.PATCH(new NextRequest(`https://a.example/api/my-shares/${id}`, {
  method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}), ctx(id));
const myLinks = async () => ((await (await list.GET()).json()).data.links as { id: string; revokedAt: string | null; previews: unknown[] }[]);
const row = (id: string) => db.tables.share_links.find((r) => r.id === id);

beforeEach(() => {
  m.profile = me();
  db.tables = {
    profiles: [me(), { id: OTHER, role: 'pending', full_name: 'Other', sharing_blocked: false, unapproved_sharing_mode: 'disabled' }],
    items: [{
      id: ITEM, status: 'accepted', access: 'public', category: 'documents', deleted_at: null, uploaded_by: ME, attributed_user_id: null,
      title: 'Wedding', period: null, origin_place: null, keywords: ['Wedding'], contributor_keywords: [], created_at: '2026-12-01',
    }],
    item_files: [{ id: '20000000-0000-4000-8000-000000000001', item_id: ITEM, mime_type: 'image/jpeg', position: 0, preview_path: null, storage_path: 'items/w.jpg' }],
    share_links: [
      { id: ACTIVE, token: token('A'), owner_id: ME, title: 'Cousins', mode: 'single', tag_filters: [], tag_match_mode: 'and', revoked_at: null, created_at: '2026-12-20' },
      { id: SECOND, token: token('B'), owner_id: ME, title: 'Old', mode: 'single', tag_filters: [], tag_match_mode: 'and', revoked_at: '2026-12-21T00:00:00Z', created_at: '2026-12-19' },
      { id: THEIRS, token: token('C'), owner_id: OTHER, title: 'Theirs', mode: 'single', tag_filters: [], tag_match_mode: 'and', revoked_at: null, created_at: '2026-12-18' },
    ],
    share_link_items: [ACTIVE, SECOND, THEIRS].map((id) => ({ share_link_id: id, item_id: ITEM, sort_order: 0 })),
  };
});

describe('deactivate (partial removal)', () => {
  it('stops the address at once, keeps the link listed as inactive with no pictures', async () => {
    expect(await loadShare(token('A'))).not.toBeNull();
    expect((await myLinks()).find((l) => l.id === ACTIVE)!.previews).toHaveLength(1);
    const response = await deactivate(ACTIVE);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { revoked: true } });
    expect(row(ACTIVE)!.revoked_at).toEqual(expect.any(String));
    expect(await loadShare(token('A'))).toBeNull();
    const listed = (await myLinks()).find((l) => l.id === ACTIVE)!;
    expect(listed.revokedAt).not.toBeNull();
    expect(listed.previews).toEqual([]);
    expect(db.tables.share_link_items.some((r) => r.share_link_id === ACTIVE)).toBe(true);
  });
});

describe('renew', () => {
  it('brings a deactivated link back at the same address, answering it with its pictures', async () => {
    expect(await loadShare(token('B'))).toBeNull();
    const response = await renew(SECOND);
    expect(response.status).toBe(200);
    const link = (await response.json()).data;
    expect(link).toMatchObject({ id: SECOND, revokedAt: null, path: `/share/${token('B')}` });
    expect(link.previews).toEqual([{ kind: 'image', thumb: '/api/files/20000000-0000-4000-8000-000000000001?thumb' }]);
    expect(row(SECOND)!.revoked_at).toBeNull();
    expect(row(SECOND)!.token).toBe(token('B'));
    expect((await loadShare(token('B')))!.entries).toHaveLength(1);
  });

  it('never for a blocked account (403, nothing changes); only { action: "renew" } is accepted', async () => {
    m.profile = me({ sharing_blocked: true });
    const response = await renew(SECOND);
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe('sharing_blocked');
    expect(row(SECOND)!.revoked_at).not.toBeNull();
    m.profile = me();
    for (const body of [{}, { action: 'activate' }, { action: 'renew', revoked_at: null }]) expect((await renew(SECOND, body)).status).toBe(400);
    expect(row(SECOND)!.revoked_at).not.toBeNull();
  });
});

describe('delete permanently', () => {
  it.each([['an active link', ACTIVE, 'A'], ['a deactivated link', SECOND, 'B']])('removes %s and its items for good; it leaves the list and the address never resolves', async (_label, id, c) => {
    const response = await destroy(id);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { deleted: true } });
    expect(row(id)).toBeUndefined();
    expect(db.tables.share_link_items.some((r) => r.share_link_id === id)).toBe(false);
    expect(await loadShare(token(c))).toBeNull();
    expect((await myLinks()).map((l) => l.id)).not.toContain(id);
    // Renewing what no longer exists: 404.
    expect((await renew(id)).status).toBe(404);
    expect((await destroy(id)).status).toBe(404);
  });
});

describe('only the owner', () => {
  it('nobody can deactivate, renew or delete someone else’s link (403), and nothing changes', async () => {
    for (const attempt of [() => deactivate(THEIRS), () => destroy(THEIRS), () => renew(THEIRS)]) {
      const response = await attempt();
      expect(response.status).toBe(403);
      expect((await response.json()).error.code).toBe('not_yours');
    }
    expect(row(THEIRS)).toMatchObject({ revoked_at: null });
    expect(db.tables.share_link_items.some((r) => r.share_link_id === THEIRS)).toBe(true);
    expect(await loadShare(token('C'))).not.toBeNull();
  });

  it('signed out: 401 for all three; a malformed or unknown id: 404', async () => {
    m.profile = null;
    for (const attempt of [() => deactivate(ACTIVE), () => destroy(ACTIVE), () => renew(SECOND)]) expect((await attempt()).status).toBe(401);
    m.profile = me();
    expect((await destroy('nope')).status).toBe(404);
    expect((await renew('30000000-0000-4000-8000-0000000000ff')).status).toBe(404);
    expect(db.tables.share_links).toHaveLength(3);
  });
});
