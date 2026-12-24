import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { en, format, type MessageKey } from '@/lib/i18n/messages';

/**
 * PATCH /api/my-items/[id] (0052): a contributor's own pending item — their
 * words, or a critical deletion request — and nothing else, nobody else's,
 * and never once an expert has reviewed it.
 */

const ME = '0aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = '0bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ITEM = '7f8c1b2e-0d4a-4b6e-9a51-2f3c4d5e6f70';
const m = vi.hoisted(() => ({
  profile: null as null | { id: string; role: string; email: string },
  item: null as null | Record<string, unknown>,
  update: vi.fn(async () => true),
}));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t: (k: MessageKey, v?: Record<string, string | number>) => format(en[k], v), language: { code: 'en' } }) }));
vi.mock('@/lib/supabase/server', () => ({ getCurrentProfile: async () => m.profile }));
vi.mock('@/lib/items/queries', () => ({ readItemOwnership: async () => m.item }));
vi.mock('@/lib/items/mutations', () => ({ updateMyPendingItem: m.update }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const { PATCH } = await import('@/app/api/my-items/[id]/route');
const patch = (body: unknown, id = ITEM) => PATCH(new NextRequest(`https://a.example/api/my-items/${id}`, {
  method: 'PATCH', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.7.0.${Math.floor(Math.random() * 250)}` }, body: JSON.stringify(body),
}), { params: Promise.resolve({ id }) });
const EDIT = { mode: 'edit', title: 'Wedding of Sara', notes: 'Bombay, 1954', period: '1950s', place: 'Bombay', community: 'bene_israel' };

beforeEach(() => {
  m.profile = { id: ME, role: 'pending', email: 'me@example.org' };
  m.item = { id: ITEM, status: 'pending', deleted_at: null, uploaded_by: ME, attributed_user_id: null, reviewed_by: null };
  m.update.mockReset().mockResolvedValue(true);
});

describe('PATCH /api/my-items/[id]', () => {
  it('401 signed out; 404 for a bad or unknown id', async () => {
    m.profile = null;
    expect((await patch(EDIT)).status).toBe(401);
    m.profile = { id: ME, role: 'pending', email: 'me@example.org' };
    expect((await patch(EDIT, 'not-an-id')).status).toBe(404);
    m.item = null;
    expect((await patch(EDIT)).status).toBe(404);
    m.item = { id: ITEM, status: 'pending', deleted_at: '2026-12-01', uploaded_by: ME, attributed_user_id: null, reviewed_by: null };
    expect((await patch(EDIT)).status).toBe(404);
    expect(m.update).not.toHaveBeenCalled();
  });

  it('only the words: files, status, attribution or category in the body are refused outright', async () => {
    for (const extra of [{ status: 'accepted' }, { files: [] }, { attributedUserId: OTHER }, { category: 'documents' }, { uploaded_by: OTHER }]) {
      expect((await patch({ ...EDIT, ...extra })).status).toBe(400);
    }
    expect((await patch({ mode: 'edit', title: '' , notes: null, period: null, place: null, community: null })).status).toBe(400);
    // Tags are not the contributor's to edit (24.12.2026): a body carrying them is refused whole.
    for (const tags of [['New tag'], [], null]) expect((await patch({ ...EDIT, tags })).status).toBe(400);
    expect((await patch({ ...EDIT, contributor_keywords: ['x'] })).status).toBe(400);
    expect((await patch({ ...EDIT, keywords: ['x'] })).status).toBe(400);
    expect((await patch({ mode: 'deleteRequest', note: '   ' })).status).toBe(400);
    expect((await patch({ mode: 'replaceFile' })).status).toBe(400);
    expect(m.update).not.toHaveBeenCalled();
  });

  it('403 for someone else’s item — including the expert who uploaded it for a donor', async () => {
    m.item = { ...m.item, uploaded_by: OTHER };
    expect((await patch(EDIT)).status).toBe(403);
    // Uploaded by me, but for someone else: theirs now.
    m.item = { ...m.item, uploaded_by: ME, attributed_user_id: OTHER };
    expect((await patch(EDIT)).status).toBe(403);
    expect(m.update).not.toHaveBeenCalled();
  });

  it('the person it was uploaded for may edit it', async () => {
    m.item = { ...m.item, uploaded_by: OTHER, attributed_user_id: ME };
    expect((await patch(EDIT)).status).toBe(200);
    expect(m.update).toHaveBeenCalledWith(ITEM, ME, EDIT);
  });

  it('409 once an expert has reviewed it, or if a review lands mid-request', async () => {
    for (const status of ['accepted', 'rejected', 'shadow_gallery']) {
      m.item = { ...m.item, status };
      const response = await patch(EDIT);
      expect(response.status).toBe(409);
      expect((await response.json()).error.message).toBe(en['my.err.reviewed']);
    }
    m.item = { ...m.item, status: 'pending' };
    m.update.mockResolvedValueOnce(false);
    expect((await patch(EDIT)).status).toBe(409);
  });

  it('a deletion request with its note; updating it; withdrawing it', async () => {
    expect((await patch({ mode: 'deleteRequest', note: 'Wrong photo, please remove.' })).status).toBe(200);
    expect(m.update).toHaveBeenLastCalledWith(ITEM, ME, { mode: 'deleteRequest', note: 'Wrong photo, please remove.' });
    expect((await patch({ mode: 'deleteRequest', note: 'Privacy: my aunt asked.' })).status).toBe(200);
    expect((await patch({ mode: 'cancelDeleteRequest' })).status).toBe(200);
    expect(m.update).toHaveBeenLastCalledWith(ITEM, ME, { mode: 'cancelDeleteRequest' });
  });
});
