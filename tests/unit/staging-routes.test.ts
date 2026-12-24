// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createFakeDb, type FakeDb } from './helpers/fake-staging-db';

/**
 * /api/staging/drafts/* against an in-memory Supabase: who may call them,
 * creating local and Drive drafts, confirming uploads, saving with the version
 * check, previews from Storage only, the CSV, deleting, and publishing.
 * No network, no Gemini, no mail.
 */

const m = vi.hoisted(() => ({
  db: null as unknown as FakeDb,
  who: null as null | { id: string; role: string },
  createItem: vi.fn(),
  duplicateTexts: [] as Record<string, unknown>[],
  inspect: vi.fn(),
  // A pending account inside its Collection Upload window (0043): may work on its own drafts (0058).
  windowed: false,
  ensureKeywords: vi.fn(async (terms: string[]) => terms),
}));
vi.mock('@/lib/vocabulary/mutations', () => ({ ensureKeywords: m.ensureKeywords }));
vi.mock('@/lib/upload/archive-access-server', () => ({
  getArchiveUploader: async () => {
    if (!m.who) return null;
    if (['volunteer', 'admin'].includes(m.who.role)) return { profile: m.who, access: 'expert' };
    return m.windowed ? { profile: m.who, access: 'window' } : null;
  },
}));
vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: async () => m.db.client(),
  getCurrentVolunteer: async () => (m.who && ['volunteer', 'admin'].includes(m.who.role) ? m.who : null),
  getCurrentProfile: async () => m.who,
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminSupabase: () => m.db.client() }));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t: (key: string) => key, language: { code: 'he' } }) }));
vi.mock('@/lib/vocabulary/load', () => ({ readVocabulary: async () => [{ term: 'Wedding', variants: ['Weddings'] }, { term: 'Bombay', variants: ['Mumbai'] }, { term: 'Levi family', variants: [] }] }));
vi.mock('@/lib/items/mutations', () => ({ createItem: m.createItem }));
vi.mock('@/lib/duplicates/record', () => ({ recordDuplicateText: vi.fn(async (input: Record<string, unknown>) => { m.duplicateTexts.push(input); return { outcome: 'identical' }; }) }));
vi.mock('@/lib/problems/record', () => ({ recordProblem: vi.fn() }));
vi.mock('@/lib/gdrive/import', async (orig) => ({ ...(await orig<typeof import('@/lib/gdrive/import')>()), inspectDriveFolder: m.inspect }));

const list = await import('@/app/api/staging/drafts/route');
const one = await import('@/app/api/staging/drafts/[id]/route');
const confirm = await import('@/app/api/staging/drafts/[id]/files/confirm/route');
const preview = await import('@/app/api/staging/drafts/[id]/files/[fileId]/preview/route');
const report = await import('@/app/api/staging/drafts/[id]/skipped-report/route');
const publish = await import('@/app/api/staging/drafts/[id]/publish/route');
const { publishDraft } = await import('@/lib/staging/publish');
const { AllFilesDuplicate } = await import('@/lib/upload/duplicates');
const { InvalidDriveLink } = await vi.importActual<typeof import('@/lib/gdrive/import')>('@/lib/gdrive/import');

const EXPERT = { id: '0aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', role: 'volunteer' };
const COLLEAGUE = '0bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const req = (method: string, body?: unknown) => new NextRequest('https://a.example/api/staging/drafts', {
  method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
});
const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });
const complete = { periodUnknown: true, creditRequired: false, consentVersion: 'v1' };
const manifest = [
  { name: 'wedding__1.jpg', relativePath: 'Levi/wedding__1.jpg', type: 'image/jpeg', size: 10 },
  { name: 'wedding__2.jpg', relativePath: 'Levi/wedding__2.jpg', type: 'image/jpeg', size: 20 },
  { name: 'wedding.txt', relativePath: 'Levi/wedding.txt', type: 'text/plain', size: 15, text: 'Sara and David' },
  { name: 'song.mp3', relativePath: 'Levi/song.mp3', type: 'audio/mpeg', size: 5 },
];

async function createLocal(metadata: Record<string, unknown> = complete) {
  const response = await list.POST(req('POST', { source: 'browser', title: 'Levi box', metadata, files: manifest }));
  expect(response.status).toBe(201);
  return (await response.json()).data as { draftId: string; uploads: { fileId: string; path: string; token: string; fileName: string; folderPath: string }[]; skipped: { fileName: string; reasonKey: string }[] };
}
const draftRow = (id: string) => m.db.tables.staging_drafts.find((d) => d.id === id)!;

beforeEach(() => {
  m.db = createFakeDb({ profiles: [{ id: EXPERT.id, full_name: 'Dina', email: 'dina@example.org' }, { id: COLLEAGUE, full_name: 'Avi', email: 'avi@example.org' }] });
  m.db.uid = EXPERT.id;
  m.who = EXPERT;
  m.windowed = false;
  m.ensureKeywords.mockClear();
  m.duplicateTexts = [];
  m.createItem.mockReset().mockImplementation(async (input: Record<string, unknown>) => ({ id: `item-${(input.files as unknown[]).length}-${Math.random()}` }));
  m.inspect.mockReset();
});

describe('who may use staging drafts', () => {
  it('401 signed out; 403 for a pending account, even one with an archive-upload window', async () => {
    for (const who of [null, { id: 'p', role: 'pending' }]) {
      m.who = who;
      const expected = who ? 403 : 401;
      const id = '11111111-1111-4111-8111-111111111111';
      expect((await list.GET(req('GET'))).status).toBe(expected);
      expect((await list.POST(req('POST', { source: 'browser', title: 'x', files: manifest }))).status).toBe(expected);
      expect((await one.GET(req('GET'), ctx({ id }))).status).toBe(expected);
      expect((await one.PATCH(req('PATCH', { expectedVersion: 1 }), ctx({ id }))).status).toBe(expected);
      expect((await one.DELETE(req('DELETE'), ctx({ id }))).status).toBe(expected);
      expect((await confirm.POST(req('POST', { fileIds: [id] }), ctx({ id }))).status).toBe(expected);
      expect((await preview.GET(req('GET'), ctx({ id, fileId: id }))).status).toBe(expected);
      expect((await report.GET(req('GET'), ctx({ id }))).status).toBe(expected);
      expect((await publish.POST(req('POST', { expectedVersion: 1 }), ctx({ id }))).status).toBe(expected);
    }
    expect(m.db.tables.staging_drafts).toHaveLength(0);
  });
});

describe('a permitted uploader works on their own drafts only (0058)', () => {
  const UPLOADER = { id: '0ccccccc-cccc-4ccc-8ccc-cccccccccccc', role: 'pending' };
  async function asUploader() {
    const theirs = await createLocal(); // the expert's draft
    m.who = UPLOADER; m.windowed = true; m.db.uid = UPLOADER.id;
    return theirs.draftId;
  }

  it('creates a draft from this computer as their own, and lists only their own (expert drafts stay invisible)', async () => {
    const expertDraft = await asUploader();
    const own = await createLocal();
    expect(draftRow(own.draftId).created_by).toBe(UPLOADER.id);
    expect(draftRow(own.draftId).attributed_user_id ?? null).toBeNull();
    const listed = (await (await list.GET(req('GET'))).json()).data.drafts as { id: string }[];
    expect(listed.map((d) => d.id)).toEqual([own.draftId]);
    expect(listed.map((d) => d.id)).not.toContain(expertDraft);
    // Asking for "all" changes nothing for them.
    const all = new NextRequest('https://a.example/api/staging/drafts?mine=0');
    expect(((await (await list.GET(all)).json()).data.drafts as { id: string }[]).map((d) => d.id)).toEqual([own.draftId]);
    expect((await one.GET(req('GET'), ctx({ id: own.draftId }))).status).toBe(200);
  });

  it('another person’s draft is “not found” on every route, and nothing changes', async () => {
    const id = await asUploader();
    const before = JSON.stringify(m.db.tables.staging_drafts);
    expect((await one.GET(req('GET'), ctx({ id }))).status).toBe(404);
    expect((await one.PATCH(req('PATCH', { expectedVersion: 1, title: 'mine now' }), ctx({ id }))).status).toBe(404);
    expect((await one.DELETE(req('DELETE'), ctx({ id }))).status).toBe(404);
    expect((await confirm.POST(req('POST', { fileIds: [id] }), ctx({ id }))).status).toBe(404);
    expect((await preview.GET(req('GET'), ctx({ id, fileId: id }))).status).toBe(404);
    expect((await report.GET(req('GET'), ctx({ id }))).status).toBe(404);
    expect((await publish.POST(req('POST', { expectedVersion: 1 }), ctx({ id }))).status).toBe(404);
    expect(JSON.stringify(m.db.tables.staging_drafts)).toBe(before);
    expect(m.createItem).not.toHaveBeenCalled();
  });

  it('never for someone else, and never from Drive: both are staff work', async () => {
    await asUploader();
    const attributed = await list.POST(req('POST', { source: 'browser', title: 'x', files: manifest, attributedUserId: COLLEAGUE }));
    expect(attributed.status).toBe(403);
    const drive = await list.POST(req('POST', { source: 'google_drive', url: 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz' }));
    expect(drive.status).toBe(403);
    expect(m.inspect).not.toHaveBeenCalled();
    const own = await createLocal();
    const patch = await one.PATCH(req('PATCH', { expectedVersion: draftRow(own.draftId).version, attributedUserId: COLLEAGUE }), ctx({ id: own.draftId }));
    expect(patch.status).toBe(403);
    expect(draftRow(own.draftId).attributed_user_id ?? null).toBeNull();
  });

  it('once the window closes, even their own draft is closed (403)', async () => {
    await asUploader();
    const own = await createLocal();
    m.windowed = false;
    expect((await one.GET(req('GET'), ctx({ id: own.draftId }))).status).toBe(403);
    expect((await list.GET(req('GET'))).status).toBe(403);
  });

  it('staff see every draft; `?mine=1` (My Space) narrows them to their own', async () => {
    const expertDraft = await asUploader();
    const own = await createLocal();
    m.who = EXPERT; m.windowed = false; m.db.uid = EXPERT.id;
    const all = ((await (await list.GET(req('GET'))).json()).data.drafts as { id: string }[]).map((d) => d.id);
    expect(all.sort()).toEqual([expertDraft, own.draftId].sort());
    const mine = new NextRequest('https://a.example/api/staging/drafts?mine=1');
    expect(((await (await list.GET(mine)).json()).data.drafts as { id: string }[]).map((d) => d.id)).toEqual([expertDraft]);
    expect((await one.GET(req('GET'), ctx({ id: own.draftId }))).status).toBe(200);
  });
});

describe('a draft from this computer', () => {
  it('seeds the tree, signs an upload into staging/ for each page, and confirms what arrived', async () => {
    const created = await createLocal();
    expect(created.uploads).toHaveLength(2);
    expect(created.uploads.every((u) => u.path.startsWith(`staging/${created.draftId}/`) && u.token)).toBe(true);
    // The browser matches each signed upload to its own file by folder and name.
    expect(created.uploads.map((u) => [u.folderPath, u.fileName]).sort()).toEqual([['Levi', 'wedding__1.jpg'], ['Levi', 'wedding__2.jpg']]);
    expect(created.skipped).toEqual([expect.objectContaining({ fileName: 'song.mp3', reasonKey: 'unsupported_type' })]);
    const item = m.db.tables.staging_items[0];
    expect(item).toMatchObject({ label: 'wedding', note_text: 'Sara and David' });
    expect(draftRow(created.draftId)).toMatchObject({ source: 'browser', status: 'draft', version: 1, created_by: EXPERT.id });

    // One arrives whole, the other short.
    m.db.objects.set(created.uploads[0].path, 10);
    m.db.objects.set(created.uploads[1].path, 7);
    const answer = await confirm.POST(req('POST', { fileIds: created.uploads.map((u) => u.fileId) }), ctx({ id: created.draftId }));
    expect((await answer.json()).data).toEqual({ ready: 1, failed: 1, ignored: 0 });
    const files = m.db.tables.staging_files;
    expect(files.find((f) => f.id === created.uploads[0].fileId)).toMatchObject({ copy_status: 'ready' });
    expect(files.find((f) => f.id === created.uploads[1].fileId)).toMatchObject({ copy_status: 'failed', copy_error: 'size_mismatch' });
  });

  it('a selection with nothing stageable is refused with the reasons', async () => {
    const response = await list.POST(req('POST', { source: 'browser', title: 'x', files: [manifest[3]] }));
    expect(response.status).toBe(422);
    expect((await response.json()).skipped[0]).toMatchObject({ reasonKey: 'unsupported_type' });
  });
});

describe('a draft from a Google Drive folder', () => {
  it('walks the folder again on the server, seeds the tree and queues every file for the snapshot copy', async () => {
    m.inspect.mockResolvedValueOnce({
      folderId: '1AbCdEfGhIjKlMn', rootName: 'Levi',
      skipped: [{ path: 'Levi', fileName: 'Notes', mimeType: 'application/vnd.google-apps.document', sizeBytes: null, reasonKey: 'google_workspace_doc' }],
      summary: { items: 1, files: 2, bytes: 2, skipped: 1 },
      items: [{ key: 'levi/w', name: 'w', folderPath: 'Levi', media: [{ id: 'driveFile0001', name: 'w.jpg', mimeType: 'image/jpeg', type: 'image/jpeg', sizeBytes: 1, md5: 'x', folderPath: 'Levi' }],
        text: { id: 'driveFile0002', name: 'w.txt', mimeType: 'text/plain', sizeBytes: 1, md5: null, folderPath: 'Levi' } }],
    });
    const url = 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMn';
    const response = await list.POST(req('POST', { source: 'google_drive', url }));
    expect(response.status).toBe(201);
    const { draftId } = (await response.json()).data;
    expect(m.inspect).toHaveBeenCalledWith(url);
    expect(draftRow(draftId)).toMatchObject({ source: 'google_drive', title: 'Levi', drive_folder_id: '1AbCdEfGhIjKlMn' });
    expect((draftRow(draftId).drive_skipped as unknown[])).toHaveLength(1);
    expect(m.db.tables.staging_files.map((f) => [f.role, f.drive_file_id, f.copy_status])).toEqual([['media', 'driveFile0001', 'pending'], ['text', 'driveFile0002', 'pending']]);
    // Nothing was fetched from Drive or Storage here: the worker copies in the background.
    expect(m.db.objects.size).toBe(0);
  });

  it('a bad link is refused before anything is made', async () => {
    m.inspect.mockRejectedValueOnce(new InvalidDriveLink());
    expect((await list.POST(req('POST', { source: 'google_drive', url: 'https://evil.example/x' }))).status).toBe(400);
    expect(m.db.tables.staging_drafts).toHaveLength(0);
  });
});

describe('reading and saving a draft', () => {
  it('GET gives the tree, what each item will publish with, and the vocabulary', async () => {
    const { draftId } = await createLocal();
    const body = (await (await one.GET(req('GET'), ctx({ id: draftId }))).json()).data;
    expect(body.draft.version).toBe(1);
    expect(body.items).toHaveLength(1);
    expect(body.effective[body.items[0].id]).toMatchObject({ text: 'Sara and David', folderPath: 'Levi', excluded: false });
    expect(body.vocabulary.categories).toContain('documents');
    expect(body.vocabulary.terms[0].term).toBe('Wedding');
  });

  it('saves edits when the version is current, and refuses a stale one with who saved last', async () => {
    const { draftId } = await createLocal();
    const folderId = m.db.tables.staging_folders[0].id as string;
    const itemId = m.db.tables.staging_items[0].id as string;
    const save = (expectedVersion: number, operations: unknown[]) => one.PATCH(req('PATCH', { expectedVersion, operations }), ctx({ id: draftId }));

    const first = await save(1, [
      { op: 'updateFolder', id: folderId, noteText: 'The Levi box.', tags: ['Levi family'], category: 'documents' },
      { op: 'updateItem', id: itemId, tags: ['Weddings', 'Mumbai'] },
    ]);
    expect(first.status).toBe(200);
    expect((await first.json()).data).toEqual({ version: 2 });
    expect(m.db.tables.staging_items[0].tags).toEqual(['Wedding', 'Bombay']);
    expect(m.db.calls.rpc[0]).toMatchObject({ name: 'staging_save_draft', p_expected: 1 });

    // A colleague saved meanwhile.
    m.db.uid = COLLEAGUE;
    expect((await save(2, [{ op: 'updateItem', id: itemId, label: 'Album' }])).status).toBe(200);
    m.db.uid = EXPERT.id;
    const stale = await save(2, [{ op: 'updateItem', id: itemId, label: 'Mine' }]);
    expect(stale.status).toBe(409);
    const conflict = await stale.json();
    expect(conflict.current).toMatchObject({ version: 3, updatedBy: { id: COLLEAGUE, name: 'Avi' } });
    expect(m.db.tables.staging_items[0].label).toBe('Album');
  });

  it('refuses a cycle, an unknown tag, an unknown category; saves nothing', async () => {
    const { draftId } = await createLocal();
    const folderId = m.db.tables.staging_folders[0].id as string;
    const itemId = m.db.tables.staging_items[0].id as string;
    const save = (operations: unknown[]) => one.PATCH(req('PATCH', { expectedVersion: 1, operations }), ctx({ id: draftId }));
    const cycle = await save([{ op: 'createFolder', id: '22222222-2222-4222-8222-222222222222', parentId: folderId, name: 'Sub' },
      { op: 'moveFolder', id: folderId, parentId: '22222222-2222-4222-8222-222222222222' }]);
    expect(cycle.status).toBe(422);
    expect((await cycle.json()).error.code).toBe('cycle');
    const vocab = await save([{ op: 'updateItem', id: itemId, tags: ['Invented'], category: 'paintings' }]);
    expect(vocab.status).toBe(422);
    expect((await vocab.json()).problems).toEqual({ unknownCategories: ['paintings'], unknownTags: ['Invented'] });
    expect(draftRow(draftId).version).toBe(1);
    expect(m.db.calls.rpc).toHaveLength(0);
  });
});

describe('previews and the report', () => {
  it('a ready page is served by a short-lived Storage URL, never from Drive', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { draftId, uploads } = await createLocal();
    const pending = await preview.GET(req('GET'), ctx({ id: draftId, fileId: uploads[0].fileId }));
    expect(pending.status).toBe(409);
    m.db.tables.staging_files.find((f) => f.id === uploads[0].fileId)!.copy_status = 'ready';
    const ready = await (await preview.GET(req('GET'), ctx({ id: draftId, fileId: uploads[0].fileId }))).json();
    expect(ready.data).toEqual({ url: `https://storage.test/sign/${uploads[0].path}?expires=300`, expiresIn: 300 });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('the CSV lists Drive skips and failed copies, with a BOM and formula-safe cells', async () => {
    const { draftId, uploads } = await createLocal();
    draftRow(draftId).drive_skipped = [{ path: 'Levi', fileName: '=HYPERLINK("x")', mimeType: 'x', sizeBytes: null, reasonKey: 'google_workspace_doc' }];
    Object.assign(m.db.tables.staging_files.find((f) => f.id === uploads[1].fileId)!, { copy_status: 'failed', copy_error: 'drive_unavailable' });
    const response = await report.GET(req('GET'), ctx({ id: draftId }));
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain(`"Levi","'=HYPERLINK(""x"")","gdrive.reason.google_workspace_doc"`);
    expect(text).toContain('"Levi","wedding__2.jpg","gdrive.reason.drive_unavailable"');
  });
});

describe('deleting a draft', () => {
  it('removes every staging/ object and every row; not while publishing', async () => {
    const { draftId, uploads } = await createLocal();
    for (const u of uploads) m.db.objects.set(u.path, 1);
    m.db.objects.set('uploads/2026/12/keep.jpg', 1);
    draftRow(draftId).status = 'publishing';
    expect((await one.DELETE(req('DELETE'), ctx({ id: draftId }))).status).toBe(409);
    draftRow(draftId).status = 'draft';
    const response = await one.DELETE(req('DELETE'), ctx({ id: draftId }));
    expect((await response.json()).data).toEqual({ removedObjects: 2 });
    expect([...m.db.objects.keys()]).toEqual(['uploads/2026/12/keep.jpg']);
    expect(m.db.tables.staging_items).toHaveLength(0);
    expect(m.db.tables.staging_files).toHaveLength(0);
  });
});

/** root "Levi" (note, tag, category) ─ "Letters" (excluded) ─ [letter]; root ─ [wedding, poster(excluded)] */
function seedPublishable(): string {
  const d = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  m.db.tables.staging_drafts.push({ id: d, title: 'Levi box', source: 'browser', status: 'draft', version: 4, metadata: complete, drive_skipped: [], published_batch_id: null, created_by: EXPERT.id, updated_by: EXPERT.id, updated_at: '2026-12-21T10:00:00Z' });
  m.db.tables.staging_folders.push(
    { id: 'f-root', draft_id: d, parent_id: null, name: 'Levi', sort_order: 0, note_text: 'The Levi box.', category: 'documents', tags: ['Levi family'], excluded: false },
    { id: 'f-letters', draft_id: d, parent_id: 'f-root', name: 'Letters', sort_order: 0, note_text: null, category: null, tags: [], excluded: true },
  );
  m.db.tables.staging_items.push(
    { id: 'i-wedding', draft_id: d, folder_id: 'f-root', label: 'Wedding album', sort_order: 0, note_text: 'Sara and David.', category: 'material_culture', tags: ['Wedding'], excluded: false, publish_status: null },
    { id: 'i-poster', draft_id: d, folder_id: 'f-root', label: 'Poster', sort_order: 1, note_text: null, category: null, tags: [], excluded: true, publish_status: null },
    { id: 'i-letter', draft_id: d, folder_id: 'f-letters', label: 'Letter', sort_order: 0, note_text: null, category: null, tags: [], excluded: false, publish_status: null },
  );
  const file = (id: string, itemId: string, sort: number, mime = 'image/jpeg', status = 'ready') => {
    const p = `staging/${d}/${id}.jpg`;
    m.db.objects.set(p, 100);
    return { id, draft_id: d, item_id: itemId, role: 'media', original_file_name: `${id}.jpg`, original_folder_path: 'Levi', mime_type: mime, size_bytes: 100, md5_checksum: null, sort_order: sort, storage_path: p, drive_file_id: null, copy_status: status };
  };
  m.db.tables.staging_files.push(file('w2', 'i-wedding', 1), file('w1', 'i-wedding', 0), file('film', 'i-wedding', 2, 'video/mp4'), file('p1', 'i-poster', 0), file('l1', 'i-letter', 0));
  return d;
}

describe('free-text tags and "None (AI will decide)" (PR #51)', () => {
  function withNewTags() {
    const wedding = m.db.tables.staging_items.find((i) => i.id === 'i-wedding')!;
    wedding.tags = ['Wedding', 'Mehndi night', 'mumbai'];
    wedding.category = 'ai_decides';
  }

  async function firstItem() {
    const { draftId } = await createLocal();
    const loaded = (await (await one.GET(req('GET'), ctx({ id: draftId }))).json()).data as { draft: { version: number }; items: { id: string }[] };
    return { draftId, version: loaded.draft.version, itemId: loaded.items[0].id };
  }

  it('a save keeps a tag the vocabulary does not hold (as typed), still canonicalises the known ones, and accepts "ai_decides"', async () => {
    const { draftId, version, itemId } = await firstItem();
    const saved = await one.PATCH(req('PATCH', { expectedVersion: version, operations: [{ op: 'updateItem', id: itemId, tags: ['weddings', 'Mehndi night', 'mehndi NIGHT'], category: 'ai_decides' }] }), ctx({ id: draftId }));
    expect(saved.status).toBe(200);
    const item = m.db.tables.staging_items.find((i) => i.id === itemId)!;
    expect(item.tags).toEqual(['Wedding', 'Mehndi night']);
    expect(item.category).toBe('ai_decides');
  });

  it('an expert publishes: new tags join the vocabulary first (as on /review); the item has them all; "AI decides" publishes no category', async () => {
    const d = seedPublishable();
    withNewTags();
    expect((await publish.POST(req('POST', { expectedVersion: 4 }), ctx({ id: d }))).status).toBe(200);
    expect(m.ensureKeywords).toHaveBeenCalledWith(['Mehndi night']);
    const input = m.createItem.mock.calls[0][0];
    expect(input.keywords).toEqual(['Levi family', 'Wedding', 'Mehndi night', 'Bombay']);
    expect(input.contributorKeywords).toEqual([]);
    expect(input.suggestedKeywords).toBeUndefined();
    expect(input.category).toBeNull();
  });

  it('a permitted uploader publishes: no vocabulary write; known tags stay terms, new ones are their own words and suggestions', async () => {
    const UPLOADER = { id: '0ccccccc-cccc-4ccc-8ccc-cccccccccccc', role: 'pending' };
    const d = seedPublishable();
    withNewTags();
    m.db.tables.staging_drafts.find((x) => x.id === d)!.created_by = UPLOADER.id;
    m.who = UPLOADER; m.windowed = true; m.db.uid = UPLOADER.id;
    expect((await publish.POST(req('POST', { expectedVersion: 4 }), ctx({ id: d }))).status).toBe(200);
    expect(m.ensureKeywords).not.toHaveBeenCalled();
    const input = m.createItem.mock.calls[0][0];
    expect(input.keywords).toEqual(['Levi family', 'Wedding', 'Bombay']);
    expect(input.contributorKeywords).toEqual(['Mehndi night']);
    expect(input.suggestedKeywords).toEqual(['Mehndi night']);
  });

  it('an unknown category is still refused', async () => {
    const { draftId, version, itemId } = await firstItem();
    const saved = await one.PATCH(req('PATCH', { expectedVersion: version, operations: [{ op: 'updateItem', id: itemId, category: 'paintings' }] }), ctx({ id: draftId }));
    expect(saved.status).toBe(422);
  });
});

describe('publishing a draft', () => {
  it('publishes the included items with their inherited text, tags and category, skips the excluded, and cleans staging/', async () => {
    const d = seedPublishable();
    const response = await publish.POST(req('POST', { expectedVersion: 4 }), ctx({ id: d }));
    expect(response.status).toBe(200);
    const progress = (await response.json()).data;
    expect(progress).toMatchObject({ status: 'published', done: 1, failed: 0, remaining: 0 });
    expect(progress.batchId).toBeTruthy();
    expect(m.db.tables.archive_batches).toEqual([expect.objectContaining({ id: progress.batchId, name: 'Levi box', source: 'browser', created_by: EXPERT.id })]);

    expect(m.createItem).toHaveBeenCalledTimes(1);
    const input = m.createItem.mock.calls[0][0];
    expect(input).toMatchObject({
      contributorDescription: 'The Levi box.\n\nSara and David.',
      keywords: ['Levi family', 'Wedding'],
      category: 'material_culture',
      folderPath: 'Levi',
      archiveBatchId: progress.batchId,
      skipDuplicateFiles: true,
      consentVersion: 'v1',
      period: null,
      collectorCreditRequired: false,
      uploadedBy: EXPERT.id,
    });
    // Pages in order, copied to the archive's own paths; images queued for the AI, the video not.
    expect(input.files.map((f: { fileName: string }) => f.fileName)).toEqual(['w1.jpg', 'w2.jpg', 'film.jpg']);
    expect(input.files.every((f: { storagePath: string }) => f.storagePath.startsWith('uploads/'))).toBe(true);
    expect(input.files.map((f: { analysisQueued: boolean }) => f.analysisQueued)).toEqual([true, true, false]);

    // Every staging object is gone, the excluded ones too; the archive copies remain.
    expect([...m.db.objects.keys()].filter((k) => k.startsWith('staging/'))).toEqual([]);
    expect([...m.db.objects.keys()].filter((k) => k.startsWith('uploads/'))).toHaveLength(3);
    expect(draftRow(d)).toMatchObject({ status: 'published', published_batch_id: progress.batchId });
    expect(m.db.tables.staging_items.find((i) => i.id === 'i-wedding')).toMatchObject({ publish_status: 'published' });

    // Again: nothing more is created.
    const again = await (await publish.POST(req('POST', { expectedVersion: 4 }), ctx({ id: d }))).json();
    expect(again.data).toMatchObject({ status: 'published', remaining: 0 });
    expect(m.createItem).toHaveBeenCalledTimes(1);
  });

  it('refuses while files are still copying, when answers are missing, and on a stale version', async () => {
    const d = seedPublishable();
    m.db.tables.staging_files.find((f) => f.id === 'w1')!.copy_status = 'processing';
    const copying = await publish.POST(req('POST', { expectedVersion: 4 }), ctx({ id: d }));
    expect(copying.status).toBe(409);
    expect((await copying.json()).error.code).toBe('copies_pending');
    // A file still copying in an EXCLUDED item does not block.
    m.db.tables.staging_files.find((f) => f.id === 'w1')!.copy_status = 'ready';
    m.db.tables.staging_files.find((f) => f.id === 'p1')!.copy_status = 'pending';
    draftRow(d).metadata = { periodUnknown: true };
    const incomplete = await publish.POST(req('POST', { expectedVersion: 4 }), ctx({ id: d }));
    expect(incomplete.status).toBe(422);
    draftRow(d).metadata = complete;
    const stale = await publish.POST(req('POST', { expectedVersion: 3 }), ctx({ id: d }));
    expect(stale.status).toBe(409);
    expect((await stale.json()).current.version).toBe(4);
    expect(m.createItem).not.toHaveBeenCalled();
    expect(draftRow(d).status).toBe('draft');
  });

  it('works in time-boxed steps and resumes without repeating an item', async () => {
    const d = seedPublishable();
    draftRow(d).metadata = complete;
    m.db.tables.staging_items.find((i) => i.id === 'i-poster')!.excluded = false;
    let clock = 0;
    m.createItem.mockImplementation(async () => { clock += 150_000; return { id: `item-${clock}` }; });
    const first = await publishDraft({ draftId: d, expectedVersion: 4, publisher: { id: EXPERT.id }, language: 'he', now: () => clock, softLimitMs: 100_000 });
    expect(first).toMatchObject({ ok: true, status: 'publishing', done: 1, remaining: 1 });
    expect(draftRow(d).status).toBe('publishing');
    // Saving is refused while it publishes.
    expect((await one.PATCH(req('PATCH', { expectedVersion: 4, operations: [] }), ctx({ id: d }))).status).toBe(409);
    const second = await publishDraft({ draftId: d, expectedVersion: 4, publisher: { id: EXPERT.id }, language: 'he', now: () => clock, softLimitMs: 100_000 });
    expect(second).toMatchObject({ ok: true, status: 'published', done: 2, remaining: 0 });
    expect(m.createItem).toHaveBeenCalledTimes(2);
    expect(new Set(m.createItem.mock.calls.map((c) => c[0].contributorDescription)).size).toBe(2);
    expect(m.db.tables.archive_batches).toHaveLength(1);
  });

  it('pages the archive already holds go to the duplicate-text check, not a new item', async () => {
    const d = seedPublishable();
    m.createItem.mockRejectedValueOnce(new AllFilesDuplicate(['w1.jpg'], ['sha']));
    const progress = (await (await publish.POST(req('POST', { expectedVersion: 4 }), ctx({ id: d }))).json()).data;
    expect(progress).toMatchObject({ status: 'published', done: 1 });
    expect(m.db.tables.staging_items.find((i) => i.id === 'i-wedding')).toMatchObject({ publish_status: 'duplicate' });
    expect(m.duplicateTexts[0]).toMatchObject({ checksums: ['sha'], text: 'The Levi box.\n\nSara and David.', source: 'archive_upload' });
  });

  it('a failed item leaves the draft failed with its staged files, and publishing again retries just it', async () => {
    const d = seedPublishable();
    m.createItem.mockRejectedValueOnce(new Error('storage down'));
    const failed = (await (await publish.POST(req('POST', { expectedVersion: 4 }), ctx({ id: d }))).json()).data;
    expect(failed).toMatchObject({ status: 'failed', done: 0, failed: 1 });
    expect([...m.db.objects.keys()].filter((k) => k.startsWith('uploads/'))).toEqual([]);
    expect([...m.db.objects.keys()].filter((k) => k.startsWith('staging/')).length).toBeGreaterThan(0);
    const retried = (await (await publish.POST(req('POST', { expectedVersion: 4 }), ctx({ id: d }))).json()).data;
    expect(retried).toMatchObject({ status: 'published', done: 1, failed: 0 });
  });
});

describe('expert-set category and tags are never overwritten by the AI', () => {
  it('the AI reading never writes `items` at all (it writes ai_analyses and item_fields only)', () => {
    const root = path.join(process.cwd(), 'src');
    const aiFiles = ['lib/items/background-reading.ts', 'lib/items/ai-queue.ts', 'lib/items/retry-reading.ts', ...fs.readdirSync(path.join(root, 'lib/ai')).map((f) => `lib/ai/${f}`)];
    for (const file of aiFiles) {
      const source = fs.readFileSync(path.join(root, file), 'utf8');
      expect(source, file).not.toMatch(/from\(['"]items['"]\)\s*\.(update|upsert|insert)/);
    }
  });

  it('the only automated fill (bulk approval) leaves a set category and tags alone', async () => {
    const { fillFromAi } = await import('@/lib/items/bulk-ai-fill');
    const review = { title: 'x', category: 'documents', keywords: ['Wedding'], description: 'Set by an expert', fields: [] };
    const reading = { status: 'succeeded', provider: 'gemini', off_topic: false, summary: 'AI text', suggested_category: 'material_culture', suggested_community: null, language: null, suggested_period: null, suggested_origin: null, keywords: ['Bombay'] };
    const { review: after, filled } = fillFromAi(review, { analysis: reading as never, fields: [] }, [{ term: 'Bombay', variants: [] }], { adoptAiCategory: true, adoptAiOtherFields: true });
    expect(after).toMatchObject({ category: 'documents', keywords: ['Wedding'], description: 'Set by an expert' });
    expect(filled).toEqual([]);
  });
});

describe('attribution (0052)', () => {
  it('a draft attributed to a donor publishes its batch and every item for them', async () => {
    const d = seedPublishable();
    draftRow(d).attributed_user_id = COLLEAGUE;
    const progress = (await (await publish.POST(req('POST', { expectedVersion: 4 }), ctx({ id: d }))).json()).data;
    expect(m.db.tables.archive_batches).toEqual([expect.objectContaining({ id: progress.batchId, attributed_user_id: COLLEAGUE })]);
    expect(m.createItem.mock.calls[0][0]).toMatchObject({ uploadedBy: EXPERT.id, attributedUserId: COLLEAGUE });
  });

  it('PATCH sets and clears the attribution only after a save that passed its version check; an unknown account is refused', async () => {
    const { draftId } = await createLocal();
    const unknown = await one.PATCH(req('PATCH', { expectedVersion: 1, attributedUserId: '0ccccccc-cccc-4ccc-8ccc-cccccccccccc' }), ctx({ id: draftId }));
    expect(unknown.status).toBe(422);
    expect(draftRow(draftId).attributed_user_id ?? null).toBeNull();
    const set = await one.PATCH(req('PATCH', { expectedVersion: 1, attributedUserId: COLLEAGUE }), ctx({ id: draftId }));
    expect(set.status).toBe(200);
    expect(draftRow(draftId).attributed_user_id).toBe(COLLEAGUE);
    const loaded = (await (await one.GET(req('GET'), ctx({ id: draftId }))).json()).data;
    expect(loaded.attribution).toEqual({ id: COLLEAGUE, name: 'Avi', email: 'avi@example.org' });
    // A stale version changes nothing, the attribution included.
    const stale = await one.PATCH(req('PATCH', { expectedVersion: 1, attributedUserId: null }), ctx({ id: draftId }));
    expect(stale.status).toBe(409);
    expect(draftRow(draftId).attributed_user_id).toBe(COLLEAGUE);
    await one.PATCH(req('PATCH', { expectedVersion: draftRow(draftId).version, attributedUserId: null }), ctx({ id: draftId }));
    expect(draftRow(draftId).attributed_user_id).toBeNull();
  });

  it('a new draft can be created for a donor', async () => {
    const response = await list.POST(req('POST', { source: 'browser', title: 'For Avi', metadata: complete, attributedUserId: COLLEAGUE, files: manifest }));
    expect(response.status).toBe(201);
    expect(draftRow((await response.json()).data.draftId).attributed_user_id).toBe(COLLEAGUE);
  });
});
