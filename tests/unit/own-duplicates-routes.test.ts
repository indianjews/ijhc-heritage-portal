// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The two item routes and the own-duplicate backstop (24.12.2026): who the
 * record belongs to (any signed-in account now), what they pass to
 * createItem, and the 409 own_duplicate answer — with the caller's own
 * matches only.
 */

const ME = '0aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const m = vi.hoisted(() => ({
  profile: null as null | { id: string; role: string },
  create: vi.fn(),
  Refused: class extends Error {
    constructor(readonly matches: unknown[]) { super('own_duplicate'); }
  },
}));
vi.mock('next/server', async (original) => ({ ...await original<typeof import('next/server')>(), after: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({
  getCurrentProfile: async () => m.profile,
  getCurrentVolunteer: async () => (m.profile && ['volunteer', 'admin'].includes(m.profile.role) ? m.profile : null),
}));
vi.mock('@/lib/items/mutations', () => ({ createItem: m.create, OwnDuplicateRefused: m.Refused }));
vi.mock('@/lib/vocabulary/mutations', () => ({ ensureKeywords: async (words: string[]) => words }));
vi.mock('@/lib/files/grant', () => ({ verifyGrant: () => true }));
vi.mock('@/lib/items/receipt', () => ({ receiptFor: () => 'receipt' }));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t: (key: string) => key, language: { code: 'en' } }) }));
vi.mock('@/lib/rate-limit', () => ({ clientKey: () => 'test', rateLimit: () => ({ allowed: true }) }));
vi.mock('@/lib/problems/record', () => ({ recordProblem: vi.fn() }));

const items = await import('@/app/api/items/route');
const bulk = await import('@/app/api/items/bulk-upload-item/route');

const file = { path: 'uploads/one.jpg', grant: 'g', expiresAt: 1000, fileName: 'one.jpg', mimeType: 'image/jpeg', byteSize: 10, analysis: null };
const standard = (extra: Record<string, unknown> = {}) => items.POST(new NextRequest('https://a.example/api/items', {
  method: 'POST', body: JSON.stringify({ title: 'Wedding', consentVersion: 'v', files: [file], ...extra }),
}));
const quick = (extra: Record<string, unknown> = {}) => bulk.POST(new NextRequest('https://a.example/api/items/bulk-upload-item', {
  method: 'POST', body: JSON.stringify({
    periodUnknown: true, creditRequired: false, consentVersion: 'v',
    files: [{ path: 'uploads/one.jpg', grant: 'g', expiresAt: 1000, fileName: 'one.jpg', mimeType: 'image/jpeg', byteSize: 10 }], ...extra,
  }),
}));
const MATCHES = [{ checksum: 'a'.repeat(64), itemId: 'mine', state: 'pending', href: '/my-space' }];

beforeEach(() => {
  m.profile = null;
  m.create.mockReset().mockResolvedValue({ id: 'new', title: 'Wedding' });
});

describe('POST /api/items', () => {
  it('a signed-in contributor’s upload is now theirs (uploaded_by), and checked against their own records', async () => {
    m.profile = { id: ME, role: 'pending' };
    expect((await standard()).status).toBe(201);
    expect(m.create).toHaveBeenCalledWith(expect.objectContaining({
      uploadedBy: ME, ownDuplicateOwner: { id: ME, role: 'pending' }, allowOwnDuplicates: false,
      // Expert-only behaviour is unchanged for a contributor.
      skipDuplicateFiles: false,
    }));
  });

  it('anonymous: no owner, no own-duplicate check; experts keep their archive-wide skip', async () => {
    expect((await standard()).status).toBe(201);
    expect(m.create).toHaveBeenLastCalledWith(expect.objectContaining({ uploadedBy: null, ownDuplicateOwner: null }));
    m.profile = { id: ME, role: 'volunteer' };
    await standard({ allowOwnDuplicates: true });
    expect(m.create).toHaveBeenLastCalledWith(expect.objectContaining({ uploadedBy: ME, skipDuplicateFiles: true, allowOwnDuplicates: true }));
  });

  it('409 own_duplicate with the caller’s own matches when every file is already theirs', async () => {
    m.profile = { id: ME, role: 'pending' };
    m.create.mockRejectedValueOnce(new m.Refused(MATCHES));
    const response = await standard();
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, error: { code: 'own_duplicate', message: 'owndup.err.refused', matches: MATCHES } });
  });
});

describe('POST /api/items/bulk-upload-item (Quick Upload)', () => {
  it('checks against the expert’s own records, and passes “Upload it anyway”', async () => {
    m.profile = { id: ME, role: 'volunteer' };
    expect((await quick()).status).toBe(201);
    expect(m.create).toHaveBeenLastCalledWith(expect.objectContaining({ uploadedBy: ME, ownDuplicateOwner: { id: ME, role: 'volunteer' }, allowOwnDuplicates: false }));
    await quick({ allowOwnDuplicates: true });
    expect(m.create).toHaveBeenLastCalledWith(expect.objectContaining({ allowOwnDuplicates: true }));
  });

  it('409 own_duplicate with the expert’s own matches', async () => {
    m.profile = { id: ME, role: 'admin' };
    m.create.mockRejectedValueOnce(new m.Refused(MATCHES));
    const response = await quick();
    expect(response.status).toBe(409);
    expect((await response.json()).error).toEqual({ code: 'own_duplicate', message: 'owndup.err.refused', matches: MATCHES });
  });
});
