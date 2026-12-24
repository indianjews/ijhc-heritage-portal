import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canCreateShareLinks, canShareUnapprovedItems, isTokenShaped, matchesTags, newShareToken, resolveShare, shareTokenFrom,
  unapprovedSharingState, type ShareLinkRow, type ShareSourceItem, type SharingProfile,
} from '@/lib/sharing/engine';
import { AdminSharingBody, CreateShareBody, expiryProblem } from '@/lib/sharing/schema';

/**
 * The family-sharing rules (0053), with no I/O: who may share, what a link
 * shows, and — above all — what it never shows.
 */

const NOW = new Date('2026-12-24T12:00:00Z');
const OWNER = '0aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = '0bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const expert = (over: Partial<SharingProfile> = {}): SharingProfile => ({ id: OWNER, role: 'volunteer', full_name: 'Ruth Levi', sharing_blocked: false, unapproved_sharing_mode: 'disabled', unapproved_sharing_expires_at: null, ...over });
const link = (over: Partial<ShareLinkRow> = {}): ShareLinkRow => ({ id: 'l1', owner_id: OWNER, title: 'For the family', mode: 'selection', tag_filters: [], tag_match_mode: 'and', revoked_at: null, ...over });
const file = (id: string, position = 0, mime = 'image/jpeg') => ({ id, mime_type: mime, position, preview_path: null, storage_path: `uploads/${id}-secret-name.jpg` });
const item = (id: string, over: Partial<ShareSourceItem> = {}): ShareSourceItem => ({
  id, status: 'accepted', access: 'public', category: 'documents', deleted_at: null, uploaded_by: OWNER, attributed_user_id: null,
  title: `Title ${id}`, period: '1950s', origin_place: 'Bombay', keywords: ['Wedding'], contributor_keywords: [], created_at: `2026-12-0${id.length}T00:00:00Z`,
  files: [file(`${id}-f1`)], sort_order: 0, ...over,
});
const PENDING = (id: string, over: Partial<ShareSourceItem> = {}) => item(id, {
  status: 'pending', category: null, title: 'SECRET pending title', period: 'SECRET period', origin_place: 'SECRET place',
  keywords: ['SECRET-archive-tag'], contributor_keywords: ['Wedding', 'SECRET-suggestion'], files: [file(`${id}-p2`, 1, 'application/pdf'), file(`${id}-p1`, 0)], ...over,
});

describe('who may share', () => {
  it('every registered account that is not blocked — contributors’ pending accounts included', () => {
    expect(canCreateShareLinks(expert())).toBe(true);
    expect(canCreateShareLinks(expert({ role: 'admin' }))).toBe(true);
    expect(canCreateShareLinks(expert({ role: 'pending' }))).toBe(true);
    expect(canCreateShareLinks(expert({ sharing_blocked: true }))).toBe(false);
    expect(canCreateShareLinks(expert({ role: 'pending', sharing_blocked: true }))).toBe(false);
    expect(canCreateShareLinks(expert({ role: 'anon' }))).toBe(false);
    expect(canCreateShareLinks(null)).toBe(false);
  });

  it('pending items: permanent, or temporary until it ends — off by default, for every role, and never while blocked', () => {
    expect(canShareUnapprovedItems(expert(), NOW)).toBe(false);
    expect(canShareUnapprovedItems(expert({ unapproved_sharing_mode: 'permanent' }), NOW)).toBe(true);
    const temp = (until: string) => expert({ unapproved_sharing_mode: 'temporary', unapproved_sharing_expires_at: until });
    expect(canShareUnapprovedItems(temp('2026-12-24T12:00:01Z'), NOW)).toBe(true);
    expect(canShareUnapprovedItems(temp('2026-12-24T12:00:00Z'), NOW)).toBe(false);
    expect(canShareUnapprovedItems(temp('not a date'), NOW)).toBe(false);
    expect(canShareUnapprovedItems(expert({ unapproved_sharing_mode: 'permanent', sharing_blocked: true }), NOW)).toBe(false);
    expect(canShareUnapprovedItems(expert({ role: 'pending' }), NOW)).toBe(false);
    expect(canShareUnapprovedItems(expert({ unapproved_sharing_mode: 'permanent', role: 'pending' }), NOW)).toBe(true);
    expect(canShareUnapprovedItems(expert({ unapproved_sharing_mode: 'permanent', role: 'pending', sharing_blocked: true }), NOW)).toBe(false);
    expect([expert(), temp('2027-01-01T00:00:00Z'), temp('2026-01-01T00:00:00Z'), expert({ unapproved_sharing_mode: 'permanent' })].map((p) => unapprovedSharingState(p, NOW)))
      .toEqual(['off', 'temporary', 'expired', 'permanent']);
  });
});

describe('tags', () => {
  it('AND needs every tag, OR any; case and spacing never matter', () => {
    expect(matchesTags(['Wedding', 'Bombay'], ['wedding', ' BOMBAY '], 'and')).toBe(true);
    expect(matchesTags(['Wedding'], ['wedding', 'bombay'], 'and')).toBe(false);
    expect(matchesTags(['Wedding'], ['wedding', 'bombay'], 'or')).toBe(true);
    expect(matchesTags(['Cochin'], ['wedding', 'bombay'], 'or')).toBe(false);
    expect(matchesTags(['Wedding'], [], 'or')).toBe(false);
  });
});

describe('resolveShare', () => {
  it('a revoked link, or an owner who may no longer share, resolves to nothing at all', () => {
    expect(resolveShare(link({ revoked_at: '2026-12-01' }), expert(), [item('a')], NOW)).toBeNull();
    expect(resolveShare(link(), expert({ sharing_blocked: true }), [item('a')], NOW)).toBeNull();
    expect(resolveShare(link(), null, [item('a')], NOW)).toBeNull();
    expect(resolveShare(link(), expert({ id: OTHER }), [item('a')], NOW)).toBeNull();
  });

  it('a contributor’s pending account shares its published items only, until an administrator grants more', () => {
    const contributor = expert({ role: 'pending' });
    const share = resolveShare(link(), contributor, [item('a'), PENDING('p')], NOW)!;
    expect(share.entries.map((e) => e.kind)).toEqual(['published']);
    expect(JSON.stringify(share.entries)).not.toContain('SECRET');
    const granted = resolveShare(link(), { ...contributor, unapproved_sharing_mode: 'permanent' }, [item('a'), PENDING('p')], NOW)!;
    expect(granted.entries.map((e) => e.kind)).toEqual(['published', 'files-only']);
  });

  it('published items carry their public data and a link to the record; nothing private', () => {
    const share = resolveShare(link(), expert(), [item('a')], NOW)!;
    expect(share.title).toBe('For the family');
    expect(share.ownerName).toBe('Ruth Levi');
    expect(share.entries).toEqual([{
      kind: 'published', id: 'a', title: 'Title a', period: '1950s', place: 'Bombay', category: 'documents', tags: ['Wedding'],
      files: [{ id: 'a-f1', mimeType: 'image/jpeg', page: 1, hasRendition: false, hasPoster: false }], href: '/portal/a',
    }]);
  });

  it('pending items are left out without a trace unless the owner holds the permission', () => {
    const share = resolveShare(link(), expert(), [item('a'), PENDING('p')], NOW)!;
    expect(share.entries.map((e) => e.kind)).toEqual(['published']);
    expect(JSON.stringify(share.entries)).not.toMatch(/SECRET|"p"/);
    expect(share.fileIndex.has('p-p1')).toBe(false);
  });

  it('with the permission, a pending item is files only: an opaque label, ids, types and page order — nothing else', () => {
    const share = resolveShare(link(), expert({ unapproved_sharing_mode: 'permanent' }), [item('a', { sort_order: 1 }), PENDING('p', { sort_order: 0 })], NOW)!;
    expect(share.entries[0]).toEqual({
      kind: 'files-only', label: 1,
      files: [{ id: 'p-p1', mimeType: 'image/jpeg', page: 1, hasRendition: false, hasPoster: false }, { id: 'p-p2', mimeType: 'application/pdf', page: 2, hasRendition: false, hasPoster: false }],
    });
    const json = JSON.stringify(share.entries);
    for (const secret of ['SECRET', 'secret-name', '/portal/p', '"p"', 'storage', 'uploads/']) expect(json).not.toContain(secret);
    // The server keeps where each visible file is stored; the browser never gets it.
    expect(share.fileIndex.get('p-p2')).toEqual({ storagePath: 'uploads/p-p2-secret-name.jpg', previewPath: null, thumbnailPath: null });
  });

  it('a temporary permission works until it ends, then the pending items vanish by themselves', () => {
    const owner = expert({ unapproved_sharing_mode: 'temporary', unapproved_sharing_expires_at: '2026-12-31T00:00:00Z' });
    expect(resolveShare(link(), owner, [PENDING('p')], NOW)!.entries).toHaveLength(1);
    expect(resolveShare(link(), owner, [PENDING('p')], new Date('2027-01-01T00:00:00Z'))!.entries).toHaveLength(0);
  });

  it('only what still belongs to the owner: a reassigned, binned or otherwise unpublished item disappears', () => {
    const items = [
      item('mine'),
      item('given-away', { attributed_user_id: OTHER }),
      item('binned', { deleted_at: '2026-12-01' }),
      item('restricted', { access: 'restricted' }),
      item('rejected', { status: 'rejected' }),
      item('shadow', { status: 'shadow_gallery' }),
      item('uncatalogued', { category: null }),
      item('for-me', { uploaded_by: OTHER, attributed_user_id: OWNER }),
    ];
    const share = resolveShare(link(), expert({ unapproved_sharing_mode: 'permanent' }), items, NOW)!;
    expect(share.entries.map((e) => (e.kind === 'published' ? e.id : e.label))).toEqual(['for-me', 'mine']);
  });

  it('tags mode: AND and OR over the archive tags; a pending item matches by its suggestions but never shows them', () => {
    const items = [item('a', { keywords: ['Wedding', 'Bombay'] }), item('bb', { keywords: ['Wedding'] }), PENDING('p')];
    const and = resolveShare(link({ mode: 'tags', tag_filters: ['wedding', 'bombay'], tag_match_mode: 'and' }), expert(), items, NOW)!;
    expect(and.entries.map((e) => (e.kind === 'published' ? e.id : 'files'))).toEqual(['a']);
    const or = resolveShare(link({ mode: 'tags', tag_filters: ['wedding', 'bombay'], tag_match_mode: 'or' }), expert({ unapproved_sharing_mode: 'permanent' }), items, NOW)!;
    expect(or.entries.map((e) => (e.kind === 'published' ? e.id : 'files'))).toEqual(['bb', 'a', 'files']);
    expect(JSON.stringify(or.entries)).not.toContain('SECRET');
  });

  it('a selection keeps the owner’s order, and an item listed twice shows once', () => {
    const share = resolveShare(link(), expert(), [item('b', { sort_order: 2 }), item('a', { sort_order: 1 }), item('a', { sort_order: 1 })], NOW)!;
    expect(share.entries.map((e) => (e.kind === 'published' ? e.id : ''))).toEqual(['a', 'b']);
  });
});

describe('tokens', () => {
  it('32 random bytes in base64url: 43 URL-safe characters, never the same twice', () => {
    const tokens = new Set(Array.from({ length: 200 }, newShareToken));
    expect(tokens.size).toBe(200);
    for (const token of tokens) expect(isTokenShaped(token)).toBe(true);
    expect(shareTokenFrom(new Uint8Array(32).fill(255))).toBe('_'.repeat(42) + '8');
    expect(() => shareTokenFrom(new Uint8Array(16))).toThrow();
    for (const bad of ['', 'abc', 'a'.repeat(44), `${'a'.repeat(42)}=`, `${'a'.repeat(42)}/`, `../${'a'.repeat(40)}`]) expect(isTokenShaped(bad)).toBe(false);
  });
});

describe('request bodies', () => {
  const ID = '7f8c1b2e-0d4a-4b6e-9a51-2f3c4d5e6f70';
  it('three modes, nothing else', () => {
    expect(CreateShareBody.safeParse({ mode: 'single', itemId: ID }).success).toBe(true);
    expect(CreateShareBody.safeParse({ mode: 'selection', itemIds: Array.from({ length: 200 }, (_, i) => `7f8c1b2e-0d4a-4b6e-9a51-${String(i).padStart(12, '0')}`) }).success).toBe(true);
    expect(CreateShareBody.safeParse({ mode: 'selection', itemIds: Array.from({ length: 201 }, (_, i) => `7f8c1b2e-0d4a-4b6e-9a51-${String(i).padStart(12, '0')}`) }).success).toBe(false);
    expect(CreateShareBody.safeParse({ mode: 'selection', itemIds: [ID, ID] }).success).toBe(false);
    expect(CreateShareBody.safeParse({ mode: 'tags', tagFilters: ['Wedding'] }).data).toMatchObject({ tagMatchMode: 'and', title: null });
    expect(CreateShareBody.safeParse({ mode: 'tags', tagFilters: Array.from({ length: 21 }, (_, i) => `t${i}`) }).success).toBe(false);
    expect(CreateShareBody.safeParse({ mode: 'tags', tagFilters: [] }).success).toBe(false);
    expect(CreateShareBody.safeParse({ mode: 'single', itemId: ID, ownerId: ID }).success).toBe(false);
    expect(CreateShareBody.safeParse({ mode: 'everything' }).success).toBe(false);
  });

  it('administrators: a temporary permission ends in the future (at most a year); the others have no end', () => {
    expect(expiryProblem('temporary', '2027-01-01T00:00:00Z', NOW)).toBeNull();
    expect(expiryProblem('temporary', null, NOW)).toBe('needed');
    expect(expiryProblem('temporary', '2026-12-01T00:00:00Z', NOW)).toBe('past');
    expect(expiryProblem('temporary', '2028-06-01T00:00:00Z', NOW)).toBe('too_far');
    expect(expiryProblem('permanent', '2027-01-01T00:00:00Z', NOW)).toBe('not_allowed');
    expect(expiryProblem('disabled', null, NOW)).toBeNull();
    expect(expiryProblem(undefined, null, NOW)).toBeNull();
    expect(AdminSharingBody.safeParse({}).success).toBe(false);
    expect(AdminSharingBody.safeParse({ sharingBlocked: true, role: 'admin' }).success).toBe(false);
  });
});

describe('0053_family_sharing_and_permissions.sql', () => {
  const sql = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/0053_family_sharing_and_permissions.sql'), 'utf8').replace(/--.*$/gm, '');
  it('follows 0052, with the account columns and their rules', () => {
    const names = fs.readdirSync(path.join(process.cwd(), 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
    expect(names[names.indexOf('0053_family_sharing_and_permissions.sql') - 1]).toBe('0052_personal_space_and_attribution.sql');
    expect(sql).toMatch(/sharing_blocked boolean not null default false/);
    expect(sql).toMatch(/unapproved_sharing_mode text not null default 'disabled'/);
    expect(sql).toMatch(/check \(unapproved_sharing_mode in \('disabled', 'temporary', 'permanent'\)\)/);
    expect(sql).toMatch(/check \(\(unapproved_sharing_mode = 'temporary'\) = \(unapproved_sharing_expires_at is not null\)\)/);
    // No new UPDATE policy on profiles: profiles_admin_update (0007) stays the only one.
    expect(sql).not.toMatch(/policy[^;]*on public\.profiles/);
  });

  it('share links: an unguessable unique token, three modes, tags only for a tags link, cascading items', () => {
    expect(sql).toMatch(/token text not null unique check \(char_length\(token\) between 40 and 64 and token ~ '\^\[A-Za-z0-9_-\]\+\$'\)/);
    expect(sql).toMatch(/owner_id uuid not null references public\.profiles\(id\) on delete cascade/);
    expect(sql).toMatch(/mode text not null check \(mode in \('single', 'selection', 'tags'\)\)/);
    expect(sql).toMatch(/check \(mode <> 'tags' or cardinality\(tag_filters\) between 1 and 20\)/);
    expect(sql).toMatch(/item_id uuid not null references public\.items\(id\) on delete cascade/);
    expect(sql).toMatch(/primary key \(share_link_id, item_id\)/);
    expect(sql).toMatch(/share_links_owner_idx on public\.share_links \(owner_id, created_at desc\)/);
  });

  it('anon has nothing; signed-in people read only their own and write nothing', () => {
    expect(sql).toMatch(/revoke all on public\.share_links from anon/);
    expect(sql).toMatch(/revoke all on public\.share_link_items from anon/);
    expect(sql).toMatch(/revoke insert, update, delete on public\.share_links from authenticated/);
    expect(sql).toMatch(/create policy share_links_owner_select on public\.share_links\s+for select to authenticated using \(owner_id = auth\.uid\(\)\)/);
    expect(sql).not.toMatch(/to anon/);
    expect(sql).not.toMatch(/for (insert|update|delete|all)/);
  });

  it('the runbook has its undo', () => {
    const row = fs.readFileSync(path.join(process.cwd(), 'docs/RUNBOOK.md'), 'utf8').split('\n').find((l) => l.startsWith('| 0053 |'))!;
    for (const name of ['share_link_items', 'share_links', 'sharing_blocked', 'unapproved_sharing_mode', 'unapproved_sharing_expires_at', 'sharing_updated_by', 'profiles_unapproved_sharing_expiry_check']) expect(row).toContain(name);
  });
});
