import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { en, format, type MessageKey } from '@/lib/i18n/messages';

/**
 * The data side of My Personal Space (0052), against a recording fake of the
 * Supabase client: the contributor's UPDATE checks owner + pending again,
 * "from the item's contributor" follows today's owner and never unmasks an
 * anonymous comment, an owner may open their own unpublished files, and a
 * signed-in comment remembers its author.
 */

type Op = { method: string; args: unknown[] };
const m = vi.hoisted(() => ({
  calls: [] as { client: string; table: string; ops: Op[] }[],
  respond: (() => ({ data: null, error: null })) as (table: string, ops: Op[]) => { data: unknown; error: unknown },
  profile: null as null | { id: string; role: string; email: string },
  volunteer: null as null | { id: string; role: string },
}));

function client(name: string) {
  return {
    from(table: string) {
      const entry = { client: name, table, ops: [] as Op[] };
      m.calls.push(entry);
      const done = () => Promise.resolve(m.respond(table, entry.ops));
      const builder: Record<string, unknown> = {};
      for (const method of ['select', 'insert', 'update', 'eq', 'is', 'in', 'or', 'not', 'order', 'range', 'limit']) {
        builder[method] = (...args: unknown[]) => { entry.ops.push({ method, args }); return builder; };
      }
      builder.maybeSingle = () => done();
      builder.single = () => done();
      builder.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => done().then(resolve, reject);
      return builder;
    },
    storage: { from: () => ({ createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://storage.example/${path}?sig` }, error: null }) }) },
  };
}
vi.mock('@/lib/supabase/admin', () => ({ createAdminSupabase: () => client('admin') }));
vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: async () => client('session'),
  getCurrentProfile: async () => m.profile,
  getCurrentVolunteer: async () => m.volunteer,
  getCurrentAdmin: async () => null,
}));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t: (k: MessageKey, v?: Record<string, string | number>) => format(en[k], v), language: { code: 'en' } }) }));

const { updateMyPendingItem, createPublicFeedback } = await import('@/lib/items/mutations');
const { readContributorFeedback, listMyItems } = await import('@/lib/items/queries');
const { GET: getFile } = await import('@/app/api/files/[fileId]/route');
const { filterMyItems, myCounts, rowTags } = await import('@/lib/items/my-space');
const { itemOwner, myItemState } = await import('@/lib/items/my-items');

const ME = '0aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DONOR = '0ccccccc-cccc-4ccc-8ccc-cccccccccccc';
const EXPERT = '0eeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const ITEM = '7f8c1b2e-0d4a-4b6e-9a51-2f3c4d5e6f70';
const op = (ops: Op[], method: string) => ops.filter((o) => o.method === method).map((o) => o.args);

beforeEach(() => {
  m.calls = []; m.profile = null; m.volunteer = null;
  m.respond = () => ({ data: null, error: null });
});

describe('updateMyPendingItem', () => {
  it('writes only the words, and only while it is still pending, still theirs and not binned', async () => {
    m.respond = (table) => (table === 'items' ? { data: { id: ITEM }, error: null } : { data: null, error: null });
    const ok = await updateMyPendingItem(ITEM, ME, { mode: 'edit', title: 'Sara', notes: '', period: '1950s', place: null, community: 'cochin' });
    expect(ok).toBe(true);
    const update = m.calls.find((c) => c.table === 'items')!;
    // Exactly the words: no keywords and no contributor_keywords, so the item's tags stay as they are.
    expect(op(update.ops, 'update')[0][0]).toEqual({ title: 'Sara', contributor_description: null, period: '1950s', origin_place: null, community: 'cochin' });
    expect(op(update.ops, 'eq')).toEqual([['id', ITEM], ['status', 'pending']]);
    expect(op(update.ops, 'is')).toEqual([['deleted_at', null]]);
    expect(op(update.ops, 'or')[0][0]).toBe(`attributed_user_id.eq.${ME},and(attributed_user_id.is.null,uploaded_by.eq.${ME})`);
    // Nothing about files, status or attribution is ever written.
    expect(Object.keys(op(update.ops, 'update')[0][0] as object)).not.toEqual(expect.arrayContaining(['status', 'attributed_user_id']));
    expect(m.calls.some((c) => c.table === 'item_files')).toBe(false);
    const audit = m.calls.find((c) => c.table === 'item_events')!;
    expect(op(audit.ops, 'insert')[0][0]).toMatchObject({ item_id: ITEM, actor_id: ME, action: 'edited', changes: expect.objectContaining({ edited_by: 'contributor', mode: 'edit' }) });
  });

  it('a deletion request stamps its time; withdrawing clears all three fields; a lost race returns false', async () => {
    m.respond = (table) => (table === 'items' ? { data: { id: ITEM }, error: null } : { data: null, error: null });
    await updateMyPendingItem(ITEM, ME, { mode: 'deleteRequest', note: 'Wrong photo' });
    const set = op(m.calls[0].ops, 'update')[0][0] as Record<string, unknown>;
    expect(set).toMatchObject({ contributor_delete_requested: true, contributor_delete_note: 'Wrong photo' });
    expect(Date.parse(set.contributor_delete_requested_at as string)).not.toBeNaN();
    m.calls = [];
    await updateMyPendingItem(ITEM, ME, { mode: 'cancelDeleteRequest' });
    expect(op(m.calls[0].ops, 'update')[0][0]).toEqual({ contributor_delete_requested: false, contributor_delete_note: null, contributor_delete_requested_at: null });
    m.respond = () => ({ data: null, error: null });
    expect(await updateMyPendingItem(ITEM, ME, { mode: 'cancelDeleteRequest' })).toBe(false);
  });
});

describe('readContributorFeedback', () => {
  const comments = [
    { id: 'c-donor', item_id: ITEM, author_id: DONOR, anonymous: false },
    { id: 'c-donor-anon', item_id: ITEM, author_id: DONOR, anonymous: true },
    { id: 'c-expert', item_id: ITEM, author_id: EXPERT, anonymous: false },
    { id: 'c-stranger', item_id: ITEM, author_id: ME, anonymous: false },
  ];
  const corrections = [{ id: 'k-donor', item_id: ITEM, author_id: DONOR, anonymous: false }, { id: 'k-stranger', item_id: ITEM, author_id: ME, anonymous: false }];
  let owner = { uploaded_by: EXPERT, attributed_user_id: DONOR as string | null };
  beforeEach(() => {
    owner = { uploaded_by: EXPERT, attributed_user_id: DONOR };
    m.respond = (table) => ({
      data: table === 'items' ? [{ id: ITEM, ...owner }] : table === 'record_comments' ? comments : corrections, error: null,
    });
  });

  it('marks what the item’s owner wrote — the donor it was uploaded for, not the expert who uploaded it — and nobody else’s', async () => {
    const marks = await readContributorFeedback([ITEM]);
    expect([...marks.comments]).toEqual(['c-donor']);
    expect([...marks.corrections]).toEqual(['k-donor']);
    // Only the server reads author_id.
    expect(m.calls.every((c) => c.client === 'admin')).toBe(true);
  });

  it('an anonymous comment is marked for experts only', async () => {
    expect([...(await readContributorFeedback([ITEM], { includeAnonymous: true })).comments].sort()).toEqual(['c-donor', 'c-donor-anon']);
  });

  it('follows today’s owner: without an attribution the uploader is the contributor', async () => {
    owner = { uploaded_by: EXPERT, attributed_user_id: null };
    expect([...(await readContributorFeedback([ITEM])).comments]).toEqual(['c-expert']);
  });
});

describe('listMyItems', () => {
  it('asks for exactly coalesce(attributed_user_id, uploaded_by) = me, on my own session, and says which were uploaded for me', async () => {
    m.respond = (table) => (table === 'items' ? {
      data: [
        { id: 'own', title: 'Mine', status: 'pending', uploaded_by: ME, attributed_user_id: null, keywords: null, contributor_keywords: ['A'], item_files: [] },
        { id: 'for-me', title: 'For me', status: 'accepted', uploaded_by: EXPERT, attributed_user_id: ME, keywords: ['B'], contributor_keywords: [], item_files: [] },
      ], error: null,
    } : { data: null, error: null });
    const items = await listMyItems(ME);
    const query = m.calls[0];
    expect(query.client).toBe('session');
    expect(op(query.ops, 'or')[0][0]).toBe(`attributed_user_id.eq.${ME},and(attributed_user_id.is.null,uploaded_by.eq.${ME})`);
    expect(op(query.ops, 'is')).toContainEqual(['deleted_at', null]);
    expect(items.map((i) => [i.id, i.uploadedForYou])).toEqual([['own', false], ['for-me', true]]);
    expect(items[0].keywords).toEqual([]);
  });
});

describe('listMyItems: search text in every stored language', () => {
  it('collects the translations of title, description, period and place (never transcripts) and the tags’ translated labels', async () => {
    m.respond = (table) => (table === 'items' ? {
      data: [
        { id: 'en-titled', title: 'Silver Hanukkah lamp', status: 'accepted', uploaded_by: ME, attributed_user_id: null, keywords: ['Ceremony'], contributor_keywords: [], item_files: [],
          item_translations: [
            { field: 'title', value: 'חנוכייה מכסף' }, { field: 'origin_place', value: 'כוצ׳ין' },
            { field: 'transcript', value: 'PRIVATE transcript' },
          ] },
        { id: 'he-titled', title: 'מכתב מסבתא', status: 'pending', uploaded_by: ME, attributed_user_id: null, keywords: [], contributor_keywords: [], item_files: [],
          item_translations: [{ field: 'title', value: 'A letter from grandmother' }] },
      ], error: null,
    } : table === 'keywords' ? { data: [{ term: 'Ceremony', keyword_translations: [{ label: 'טקס' }] }], error: null } : { data: null, error: null });
    const items = await listMyItems(ME);
    expect(op(m.calls[0].ops, 'select')[0][0]).toContain('item_translations(field, value)');
    expect(items[0].searchText).toEqual(['חנוכייה מכסף', 'כוצ׳ין', 'טקס']);
    expect(items[1].searchText).toEqual(['A letter from grandmother']);
    expect(JSON.stringify(items)).not.toContain('PRIVATE');
    // A Hebrew search finds the English-titled item, and an English one the Hebrew-titled item.
    expect(filterMyItems(items, { text: 'חנוכייה', status: 'all', tag: '' }).map((i) => i.id)).toEqual(['en-titled']);
    expect(filterMyItems(items, { text: 'טקס', status: 'all', tag: '' }).map((i) => i.id)).toEqual(['en-titled']);
    expect(filterMyItems(items, { text: 'grandmother', status: 'all', tag: '' }).map((i) => i.id)).toEqual(['he-titled']);
    expect(filterMyItems(items, { text: 'transcript', status: 'all', tag: '' })).toEqual([]);
  });

  it('a failure reading tag translations only means fewer matches, never a broken page', async () => {
    m.respond = (table) => (table === 'items'
      ? { data: [{ id: 'x', title: 'X', status: 'accepted', uploaded_by: ME, attributed_user_id: null, keywords: ['A'], contributor_keywords: [], item_files: [], item_translations: [] }], error: null }
      : table === 'keywords' ? { data: null, error: { message: 'boom' } } : { data: null, error: null });
    expect((await listMyItems(ME))[0].searchText).toEqual([]);
  });
});

describe('the pure helpers', () => {
  const rows = [
    { id: '1', title: 'Wedding album', status: 'accepted', keywords: ['Wedding'], contributor_keywords: [], contributor_description: null, period: '1950s', origin_place: 'Bombay' },
    { id: '2', title: 'Letter', status: 'pending', keywords: [], contributor_keywords: ['Family'], contributor_description: 'From Kochi', period: null, origin_place: null },
    { id: '3', title: 'Copy', status: 'rejected', keywords: [], contributor_keywords: [], contributor_description: null, period: null, origin_place: null },
  ];
  it('owner, state, tags, counts and filters', () => {
    expect(itemOwner({ attributed_user_id: DONOR, uploaded_by: EXPERT })).toBe(DONOR);
    expect(itemOwner({ attributed_user_id: null, uploaded_by: EXPERT })).toBe(EXPERT);
    expect(['accepted', 'pending', 'rejected', 'shadow_gallery'].map(myItemState)).toEqual(['approved', 'pending', 'declined', 'declined']);
    expect(myCounts(rows)).toEqual({ total: 3, approved: 1, pending: 1 });
    expect(rowTags(rows[0])).toEqual(['Wedding']);
    expect(filterMyItems(rows, { text: '', status: 'pending', tag: '' }).map((r) => r.id)).toEqual(['2']);
    expect(filterMyItems(rows, { text: '', status: 'all', tag: 'Wedding' }).map((r) => r.id)).toEqual(['1']);
    expect(filterMyItems(rows, { text: 'kochi', status: 'all', tag: '' }).map((r) => r.id)).toEqual(['2']);
    expect(filterMyItems(rows, { text: 'bombay', status: 'approved', tag: '' }).map((r) => r.id)).toEqual(['1']);
  });
});

describe('GET /api/files/[fileId] for an unpublished file', () => {
  const serve = (owner: { uploaded_by: string | null; attributed_user_id: string | null; deleted_at?: string | null }) => {
    m.respond = (table) => (table === 'item_files'
      ? { data: { item_id: ITEM, storage_path: 'uploads/x.jpg', preview_path: null, mime_type: 'image/jpeg', checksum: 'c',
        items: { status: 'pending', access: 'public', deleted_at: owner.deleted_at ?? null, collector_name: null, source: null } }, error: null }
      : { data: { id: ITEM, status: 'pending', reviewed_by: null, deleted_at: owner.deleted_at ?? null, ...owner }, error: null });
  };
  const get = () => getFile(new NextRequest('https://a.example/api/files/f1'), { params: Promise.resolve({ fileId: 'f1' }) });

  it('its owner may open it (also when it was uploaded for them); anyone else is refused', async () => {
    serve({ uploaded_by: ME, attributed_user_id: null });
    expect((await get()).status).toBe(403);
    m.profile = { id: ME, role: 'pending', email: 'me@example.org' };
    expect([302, 307]).toContain((await get()).status);
    serve({ uploaded_by: EXPERT, attributed_user_id: ME });
    expect([302, 307]).toContain((await get()).status);
    // Uploaded by me for someone else: no longer mine to open.
    serve({ uploaded_by: ME, attributed_user_id: DONOR });
    expect((await get()).status).toBe(403);
    // Never from the bin.
    serve({ uploaded_by: ME, attributed_user_id: null, deleted_at: '2026-12-01' });
    expect((await get()).status).toBe(403);
  });

  it('a database without 0052 answers "not theirs", as before, instead of breaking', async () => {
    m.profile = { id: ME, role: 'pending', email: 'me@example.org' };
    serve({ uploaded_by: ME, attributed_user_id: null });
    const respond = m.respond;
    m.respond = (table, ops) => (table === 'items' ? { data: null, error: { code: '42703', message: 'column items.attributed_user_id does not exist' } } : respond(table, ops));
    expect((await get()).status).toBe(403);
  });
});

describe('createPublicFeedback', () => {
  it('remembers the signed-in author of a comment or a correction, and nobody for a visitor', async () => {
    m.respond = (table) => (table === 'items' ? { data: { id: ITEM }, error: null } : { data: null, error: null });
    await createPublicFeedback({ id: 'c1', itemId: ITEM, kind: 'comment', anonymous: false, name: 'Ruth', email: 'r@example.org', body: 'My grandmother.', authorId: DONOR });
    expect(op(m.calls.find((c) => c.table === 'record_comments')!.ops, 'insert')[0][0]).toMatchObject({ author_id: DONOR, body: 'My grandmother.' });
    m.calls = [];
    await createPublicFeedback({ id: 'c2', itemId: ITEM, kind: 'comment', anonymous: false, name: 'X', email: 'x@example.org', body: 'Hi.' });
    expect(op(m.calls.find((c) => c.table === 'record_comments')!.ops, 'insert')[0][0]).not.toHaveProperty('author_id');
  });
});
