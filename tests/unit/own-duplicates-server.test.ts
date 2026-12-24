// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { filesToUpload, ownDuplicateHref, ownDuplicates, type OwnDuplicateRow } from '@/lib/files/own-duplicates';

/**
 * "You already uploaded this file" on the server (24.12.2026): the rule (your
 * own live records only, by coalesce(attributed_user_id, uploaded_by)), the
 * upfront route, and the backstop in createItem — refuse when every file is
 * an own duplicate the person did not choose to upload, removing the copies.
 */

const ME = '0aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = '0bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);

const m = vi.hoisted(() => ({
  profile: null as null | { id: string; role: string },
  rows: [] as OwnDuplicateRow[],
  ignoreOwner: false,
  removed: [] as string[][],
  stored: {} as Record<string, string>,
}));

/** item_files with their items, filtered the way the lookup asks (or not, to prove the code checks again). */
vi.mock('@/lib/supabase/admin', () => ({
  createAdminSupabase: () => ({
    storage: { from: () => ({ remove: async (paths: string[]) => { m.removed.push(paths); return { data: null, error: null }; } }) },
    from(table: string) {
      if (table !== 'item_files') {
        // createItem continues to the insert only when nothing was refused: stop it there.
        const stop = { insert: () => { throw new Error('reached insert'); }, select: () => stop, eq: () => stop, single: () => stop };
        return stop;
      }
      let checksums: string[] = [];
      let statuses: string[] = [];
      let owner = '';
      const chain = {
        select: () => chain,
        in: (col: string, values: string[]) => { if (col === 'checksum') checksums = values; else statuses = values; return chain; },
        is: () => chain,
        or: (filter: string, options: { referencedTable?: string }) => {
          expect(options).toEqual({ referencedTable: 'items' });
          owner = /attributed_user_id\.eq\.([0-9a-f-]+)/.exec(filter)![1];
          return chain;
        },
        limit: () => chain,
        then: (resolve: (v: unknown) => unknown) => resolve({
          data: m.rows.filter((r) => checksums.includes(r.checksum) && (m.ignoreOwner || (statuses.includes(r.items!.status)
            && !r.items!.deleted_at && (r.items!.attributed_user_id ?? r.items!.uploaded_by) === owner))),
          error: null,
        }),
      };
      return chain;
    },
  }),
}));
vi.mock('@/lib/files/server-hash', () => ({ storedChecksum: async (path: string) => m.stored[path] }));
vi.mock('@/lib/supabase/server', () => ({ getCurrentProfile: async () => m.profile, createServerSupabase: async () => ({}) }));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t: (key: string) => key, language: { code: 'en' } }) }));
vi.mock('@/lib/rate-limit', () => ({ clientKey: () => 'test', rateLimit: () => ({ allowed: true }) }));

const route = await import('@/app/api/uploads/own-duplicates/route');
const { createItem, OwnDuplicateRefused } = await import('@/lib/items/mutations');

const item = (over: Partial<NonNullable<OwnDuplicateRow['items']>> = {}) => ({
  status: 'pending', access: 'public', category: null, deleted_at: null, uploaded_by: ME, attributed_user_id: null, ...over,
});
const row = (checksum: string, itemId: string, over: Partial<NonNullable<OwnDuplicateRow['items']>> = {}): OwnDuplicateRow => ({ checksum, item_id: itemId, items: item(over) });
const ask = (body: unknown) => route.POST(new NextRequest('https://a.example/api/uploads/own-duplicates', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}));

beforeEach(() => {
  m.profile = { id: ME, role: 'pending' };
  m.rows = [];
  m.ignoreOwner = false;
  m.removed = [];
  m.stored = {};
});

describe('the rule', () => {
  it('own, live records only: pending and approved; never rejected, shadow gallery, binned, or someone else’s', () => {
    const rows = [
      row(A, 'mine-pending'),
      row(B, 'mine-rejected', { status: 'rejected' }),
      row(B, 'mine-shadow', { status: 'shadow_gallery' }),
      row(B, 'mine-binned', { deleted_at: '2026-12-01' }),
      row(C, 'theirs', { uploaded_by: OTHER }),
      row(C, 'uploaded-for-them', { attributed_user_id: OTHER }),
    ];
    expect(ownDuplicates(rows, ME, false)).toEqual([{ checksum: A, itemId: 'mine-pending', state: 'pending', href: '/my-space' }]);
    // Uploaded for me by an expert: mine.
    expect(ownDuplicates([row(A, 'for-me', { uploaded_by: OTHER, attributed_user_id: ME })], ME, false)).toHaveLength(1);
  });

  it('links where the reader may open it: published → /portal; otherwise experts → /review, everyone else → /my-space', () => {
    const published = item({ status: 'accepted', category: 'documents' });
    expect(ownDuplicateHref('x', published, false)).toBe('/portal/x');
    expect(ownDuplicateHref('x', published, true)).toBe('/portal/x');
    expect(ownDuplicateHref('x', item(), false)).toBe('/my-space');
    expect(ownDuplicateHref('x', item(), true)).toBe('/review/x');
    // Approved but not public: not openable on the portal.
    expect(ownDuplicateHref('x', item({ status: 'accepted', category: 'documents', access: 'restricted' }), false)).toBe('/my-space');
    // One answer per checksum, a published one first.
    expect(ownDuplicates([row(A, 'p'), row(A, 'pub', { status: 'accepted', category: 'documents' })], ME, false))
      .toEqual([{ checksum: A, itemId: 'pub', state: 'approved', href: '/portal/pub' }]);
  });

  it('files to upload: own duplicates are left out unless ticked “Upload it anyway”', () => {
    const files = [{ id: '1', checksum: A }, { id: '2', checksum: B }, { id: '3', checksum: null }];
    const matches = new Map([[A, { checksum: A, itemId: 'x', state: 'pending' as const, href: '/my-space' }]]);
    expect(filesToUpload(files, matches, new Set()).map((f) => f.id)).toEqual(['2', '3']);
    expect(filesToUpload(files, matches, new Set(['1'])).map((f) => f.id)).toEqual(['1', '2', '3']);
  });
});

describe('POST /api/uploads/own-duplicates', () => {
  it('signed out: 401 — an anonymous visitor can never ask whether the archive holds a file', async () => {
    m.profile = null;
    m.rows = [row(A, 'anything')];
    expect((await ask({ checksums: [A] })).status).toBe(401);
  });

  it('answers only the caller’s own matches, never cached; a broken query returning others still leaks nothing', async () => {
    m.rows = [row(A, 'mine'), row(B, 'theirs', { uploaded_by: OTHER })];
    const response = await ask({ checksums: [A, B, C] });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect((await response.json()).data.matches).toEqual([{ checksum: A, itemId: 'mine', state: 'pending', href: '/my-space' }]);
    m.ignoreOwner = true;
    const leaked = JSON.stringify(await (await ask({ checksums: [A, B] })).json());
    expect(leaked).not.toContain('theirs');
  });

  it('experts get the review screen for their pending records', async () => {
    m.profile = { id: ME, role: 'volunteer' };
    m.rows = [row(A, 'mine')];
    expect((await (await ask({ checksums: [A] })).json()).data.matches[0].href).toBe('/review/mine');
  });

  it('only well-formed SHA-256 checksums, at most 200, and nothing else in the body', async () => {
    expect((await ask({ checksums: ['nope'] })).status).toBe(400);
    expect((await ask({ checksums: [] })).status).toBe(400);
    expect((await ask({ checksums: Array.from({ length: 201 }, () => A) })).status).toBe(400);
    expect((await ask({ checksums: [A], ownerId: OTHER })).status).toBe(400);
  });
});

describe('createItem backstop', () => {
  const input = (over: Record<string, unknown> = {}) => ({
    uploadedBy: ME, title: 'T', source: null, sourceUrl: null, contributorEmail: null, contributorFullName: null, consentVersion: 'v',
    contributorDescription: null, contributorKeywords: [], contributorFields: [], collectorName: null, collectorCreditRequired: false,
    ownDuplicateOwner: { id: ME, role: 'pending' },
    files: [
      { storagePath: 'uploads/one.jpg', previewPath: 'renditions/one.webp', fileName: 'one.jpg', mimeType: 'image/jpeg', byteSize: 1, width: null, height: null, durationMs: null, analysis: null, analysisError: null },
      { storagePath: 'uploads/two.jpg', previewPath: null, fileName: 'two.jpg', mimeType: 'image/jpeg', byteSize: 1, width: null, height: null, durationMs: null, analysis: null, analysisError: null },
    ],
    ...over,
  }) as never;

  it('every file an own live duplicate, not chosen: refused, nothing created, the uploaded copies (and renditions) removed', async () => {
    m.stored = { 'uploads/one.jpg': A, 'uploads/two.jpg': B };
    m.rows = [row(A, 'mine-a'), row(B, 'mine-b', { status: 'accepted', category: 'documents' })];
    const refusal = await createItem(input()).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(OwnDuplicateRefused);
    expect((refusal as InstanceType<typeof OwnDuplicateRefused>).matches.map((match) => match.itemId).sort()).toEqual(['mine-a', 'mine-b']);
    expect(m.removed).toEqual([['uploads/one.jpg', 'renditions/one.webp', 'uploads/two.jpg']]);
  });

  it('goes ahead when any file is new, when the person chose “Upload it anyway”, for someone else’s file, or without an owner', async () => {
    m.rows = [row(A, 'mine-a'), row(B, 'theirs', { uploaded_by: OTHER })];
    m.stored = { 'uploads/one.jpg': A, 'uploads/two.jpg': C };
    await expect(createItem(input())).rejects.toThrow('reached insert');
    m.stored = { 'uploads/one.jpg': A, 'uploads/two.jpg': A };
    await expect(createItem(input({ allowOwnDuplicates: true }))).rejects.toThrow('reached insert');
    m.stored = { 'uploads/one.jpg': B, 'uploads/two.jpg': B };
    await expect(createItem(input())).rejects.toThrow('reached insert');
    m.stored = { 'uploads/one.jpg': A, 'uploads/two.jpg': A };
    await expect(createItem(input({ ownDuplicateOwner: null }))).rejects.toThrow('reached insert');
    expect(m.removed).toEqual([]);
  });
});
