import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { en, format, type MessageKey } from '@/lib/i18n/messages';

/**
 * Duplicate texts (0046): the normalization, the three stages on both upload
 * paths, the background check, and the experts' routes — against in-memory
 * databases, with the model mocked. No live Gemini call, no mail.
 */

const t = (key: MessageKey, vars?: Record<string, string | number>) => format(en[key], vars);
type Row = Record<string, unknown>;

const m = vi.hoisted(() => ({
  // The archive (service role): files by checksum, records, and enrichments.
  files: [] as { checksum: string; item_id: string; created_at: string }[],
  items: [] as { id: string; title: string; description: string | null; contributor_description: string | null }[],
  enrichments: [] as Row[],
  upserts: [] as Row[][],
  updates: [] as { table: string; values: Row; filters: [string, string, unknown][] }[],
  claimOk: true,
  // The expert's session.
  who: null as null | { id: string; email: string; role: string },
  session: { enrichment: null as Row | null, itemsUpdateOk: true, closed: false, events: [] as Row[], updates: [] as { table: string; values: Row }[] },
  uploader: null as null | { profile: { id: string; email: string; role: string; full_name: string | null }; access: 'expert' | 'window' },
  createItem: vi.fn(),
  compare: vi.fn(),
  web: vi.fn(),
}));

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {} }), headers: async () => new Headers() }));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t, language: { code: 'en' } }) }));
vi.mock('@/lib/items/mutations', () => ({ createItem: m.createItem, OwnDuplicateRefused: class extends Error {} }));
vi.mock('@/lib/upload/archive-access-server', () => ({ getArchiveUploader: async () => m.uploader }));
vi.mock('@/lib/batches/mutations', () => ({ ownsArchiveBatch: async () => true, ownArchiveBatch: async (id: string) => ({ id, attributedUserId: null }) }));
vi.mock('@/lib/ai/duplicate-merge', () => ({ compareTexts: m.compare, enrichFromWeb: m.web }));
vi.mock('@/lib/supabase/server', () => ({
  getCurrentProfile: async () => m.who,
  getCurrentVolunteer: async () => (m.who && ['volunteer', 'admin'].includes(m.who.role) ? m.who : null),
  getCurrentAdmin: async () => (m.who?.role === 'admin' ? m.who : null),
  createServerSupabase: async () => ({
    from: (table: string) => {
      let update: Row | null = null;
      const c = {
        select: () => c, eq: () => c, in: () => c, is: () => c, order: () => c,
        update: (values: Row) => { update = values; m.session.updates.push({ table, values }); return c; },
        insert: async (row: Row) => { if (table === 'item_events') m.session.events.push(row); return { error: null }; },
        maybeSingle: async () => ({ data: table === 'duplicate_enrichments' ? m.session.enrichment : null, error: null }),
        then: (ok: (v: unknown) => unknown) => {
          if (update && table === 'items') return Promise.resolve({ data: m.session.itemsUpdateOk ? [{ id: 'x' }] : [], error: null }).then(ok);
          if (update && table === 'duplicate_enrichments') return Promise.resolve({ data: m.session.closed ? [] : [{ id: 'e' }], error: null }).then(ok);
          return Promise.resolve({ data: [], error: null }).then(ok);
        },
      };
      return c;
    },
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminSupabase: () => ({
    from: (table: string) => {
      const filters: [string, string, unknown][] = [];
      let update: Row | null = null;
      const answer = () => {
        const inValues = (key: string) => filters.find(([k, c]) => k === 'in' && c === key)?.[2] as string[] | undefined;
        if (update) {
          m.updates.push({ table, values: update, filters });
          const isClaim = 'ai_claimed_at' in update && update.ai_claimed_at !== null && table === 'duplicate_enrichments';
          if (isClaim) {
            const id = filters.find(([k, c]) => k === 'eq' && c === 'id')?.[2];
            const row = m.enrichments.find((e) => e.id === id);
            return { data: m.claimOk && row ? [{ id: row.id, new_text: row.new_text, existing_item_id: row.existing_item_id }] : [], error: null };
          }
          return { data: [], error: null };
        }
        if (table === 'item_files') {
          const wanted = inValues('checksum') ?? [];
          return { data: m.files.filter((f) => wanted.includes(f.checksum)).map((f) => ({ checksum: f.checksum, item_id: f.item_id, items: { created_at: f.created_at } })), error: null };
        }
        if (table === 'ai_analyses') return { data: [], error: null };
        if (table === 'items') {
          const ids = inValues('id');
          const id = filters.find(([k, c]) => k === 'eq' && c === 'id')?.[2];
          return { data: m.items.filter((i) => (ids ? ids.includes(i.id) : i.id === id)), error: null };
        }
        if (table === 'duplicate_enrichments') {
          const ids = inValues('existing_item_id') ?? [];
          return { data: m.enrichments.filter((e) => ids.includes(e.existing_item_id as string)), error: null };
        }
        return { data: [], error: null };
      };
      const c = {
        select: () => c, eq: (k: string, v: unknown) => { filters.push(['eq', k, v]); return c; },
        in: (k: string, v: unknown) => { filters.push(['in', k, v]); return c; },
        is: (k: string, v: unknown) => { filters.push(['is', k, v]); return c; },
        or: (v: string) => { filters.push(['or', '', v]); return c; },
        order: () => c,
        update: (values: Row) => { update = values; return c; },
        upsert: (rows: Row[]) => { m.upserts.push(rows); return { select: async () => ({ data: rows.map((_, i) => ({ id: `new-${i}` })), error: null }) }; },
        maybeSingle: async () => { const r = answer(); return { data: (r.data as Row[])[0] ?? null, error: null }; },
        then: (ok: (v: unknown) => unknown) => Promise.resolve(answer()).then(ok),
      };
      return c;
    },
    storage: { from: () => ({ remove: async () => ({ error: null }) }) },
  }),
}));
vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key-for-grants');

const { normalizeText, normalizedTextHash, duplicateStage } = await import('@/lib/text/normalize');
const { recordDuplicateText } = await import('@/lib/duplicates/record');
const { checkEnrichment } = await import('@/lib/duplicates/background');
const { AllFilesDuplicate } = await import('@/lib/upload/duplicates');
const { SpendCapReached } = await import('@/lib/ai/spend');
const { POST: archiveItem } = await import('@/app/api/items/archive-upload/route');
const { POST: archiveText } = await import('@/app/api/items/archive-upload/enrichment/route');
const { POST: standardItem } = await import('@/app/api/items/route');
const { POST: scanMerge } = await import('@/app/api/duplicates/[id]/scan-merge/route');
const { POST: webEnrich } = await import('@/app/api/duplicates/[id]/web-enrich/route');
const { POST: approve } = await import('@/app/api/duplicates/[id]/approve/route');
const { POST: reject } = await import('@/app/api/duplicates/[id]/reject/route');
const { issueGrant } = await import('@/lib/files/grant');
const { createAdminSupabase } = await import('@/lib/supabase/admin');

const H = (c: string) => c.repeat(64);
const BATCH = '7f8c1b2e-0d4a-4b6e-9a51-2f3c4d5e6f70';
const ENR = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
const person = (role: string) => ({ id: `${role}-1`, email: `${role}@example.org`, role, full_name: 'Dina' });

beforeEach(() => {
  m.files = [{ checksum: H('a'), item_id: 'item-1', created_at: '2026-01-01T00:00:00Z' }];
  m.items = [{ id: 'item-1', title: 'Wedding, Bombay', description: null, contributor_description: 'Wedding of Sarah and Elijah.\r\nBombay, 1954.' }];
  m.enrichments = []; m.upserts = []; m.updates = []; m.claimOk = true;
  m.who = null; m.uploader = null;
  m.session = { enrichment: null, itemsUpdateOk: true, closed: false, events: [], updates: [] };
  m.createItem.mockReset(); m.compare.mockReset(); m.web.mockReset();
});

// ── the pure rules ─────────────────────────────────────────────────────────
describe('normalizing text', () => {
  it('ignores line endings, trailing spaces, extra blank lines, a BOM and the Unicode form', () => {
    const a = '﻿  Wedding of Sarah.  \r\n\r\n\r\n\r\nBombay, 1954.\t\n';
    expect(normalizeText(a)).toBe('Wedding of Sarah.\n\nBombay, 1954.');
    expect(normalizedTextHash(a)).toBe(normalizedTextHash('Wedding of Sarah.\n\nBombay, 1954.'));
    // Composed and decomposed Hebrew with a point are one text.
    expect(normalizedTextHash('שׁ')).toBe(normalizedTextHash('שׁ'.normalize('NFD')));
    expect(normalizedTextHash('abc')).toMatch(/^[a-f0-9]{64}$/);
  });

  it('keeps words, case and punctuation: those can be meaning', () => {
    expect(normalizedTextHash('Bombay, 1954')).not.toBe(normalizedTextHash('bombay 1954'));
  });

  it('decides the stage: no text, identical (record or earlier enrichment), new', () => {
    const known = { texts: ['Wedding of Sarah.\r\nBombay.', null], hashes: [normalizedTextHash('Sent before.')] };
    expect(duplicateStage('   \n ', known)).toBe('no_text');
    expect(duplicateStage(undefined, known)).toBe('no_text');
    expect(duplicateStage('Wedding of Sarah.\nBombay.  ', known)).toBe('identical');
    expect(duplicateStage('Sent before.\r\n', known)).toBe('identical');
    expect(duplicateStage('Wedding of Sarah and Elijah, Bombay, 1954.', known)).toBe('new_text');
  });
});

// ── recording a duplicate's text ───────────────────────────────────────────
describe('the three stages, as recorded', () => {
  const record = (text: string | null, source: 'standard' | 'archive_upload' = 'archive_upload', checksums = [H('a')]) =>
    recordDuplicateText({ checksums, text, source, batchId: source === 'archive_upload' ? BATCH : null, submittedBy: 'u-1' });

  it('stage 1 — no text: nothing stored', async () => {
    expect(await record(null)).toMatchObject({ outcome: 'no_text', created: 0 });
    expect(m.upserts).toEqual([]);
  });

  it('stage 2 — the same text as the record’s, however it was typed: nothing stored, no AI', async () => {
    expect(await record('Wedding of Sarah and Elijah.\nBombay, 1954.\n\n')).toMatchObject({ outcome: 'identical', created: 0 });
    expect(m.upserts).toEqual([]);
    expect(m.compare).not.toHaveBeenCalled();
  });

  it('stage 2 — the same text as one already sent for this record (any status): nothing stored', async () => {
    m.enrichments = [{ id: 'old', existing_item_id: 'item-1', normalized_text_hash: normalizedTextHash('Her brother sang.'), status: 'rejected' }];
    expect(await record('Her brother sang.\r\n')).toMatchObject({ outcome: 'identical' });
    expect(m.upserts).toEqual([]);
  });

  it('stage 3 — new text from the archive upload: one queued_ai row on the existing record, nothing else', async () => {
    expect(await record('Wedding of Sarah and Elijah, Bombay, 1954. Her brother Moses sang.')).toMatchObject({ outcome: 'enrichment', created: 1, itemIds: ['item-1'] });
    expect(m.upserts[0]).toEqual([expect.objectContaining({
      existing_item_id: 'item-1', archive_batch_id: BATCH, submitted_by: 'u-1', source: 'archive_upload', status: 'queued_ai',
      new_text: 'Wedding of Sarah and Elijah, Bombay, 1954. Her brother Moses sang.',
      normalized_text_hash: normalizedTextHash('Wedding of Sarah and Elijah, Bombay, 1954. Her brother Moses sang.'),
    })]);
  });

  it('stage 3 — from an expert’s standard upload: straight to pending_review', async () => {
    await record('A different account.', 'standard');
    expect(m.upserts[0][0]).toMatchObject({ source: 'standard', status: 'pending_review', archive_batch_id: null });
  });

  it('a file that is not in the archive is no duplicate', async () => {
    expect(await record('Anything', 'archive_upload', [H('c')])).toMatchObject({ outcome: 'not_duplicate' });
  });
});

// ── the upload routes ──────────────────────────────────────────────────────
describe('the archive upload', () => {
  const file = (name: string) => { const path = `uploads/2026/12/x-${name}`; return { path, ...issueGrant(path), fileName: name, mimeType: 'image/jpeg', byteSize: 10 }; };
  const post = (body: Row) => archiveItem(new NextRequest('https://a.example/api/items/archive-upload', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.7.0.${Math.floor(Math.random() * 250)}` },
    body: JSON.stringify({ name: 'w', hasText: true, batchId: BATCH, periodUnknown: true, creditRequired: false, consentVersion: 'v', files: [file('w.jpg')], ...body }),
  }));

  it('every file already here, with new text: no record, one enrichment — and the answer names no record', async () => {
    m.uploader = { profile: { ...person('pending'), full_name: null }, access: 'window' };
    m.createItem.mockRejectedValueOnce(new AllFilesDuplicate(['w.jpg'], [H('a')]));
    const response = await post({ description: 'Her brother Moses sang.' });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.data).toEqual({ duplicate: 'enrichment' });
    expect(JSON.stringify(body)).not.toContain('item-1');
    expect(m.upserts[0][0]).toMatchObject({ status: 'queued_ai', submitted_by: 'pending-1' });
  });

  it('the same text: answered identical, nothing stored', async () => {
    m.uploader = { profile: { ...person('volunteer'), full_name: null }, access: 'expert' };
    m.createItem.mockRejectedValueOnce(new AllFilesDuplicate(['w.jpg'], [H('a')]));
    expect((await (await post({ description: 'Wedding of Sarah and Elijah.\nBombay, 1954.' })).json()).data).toEqual({ duplicate: 'identical' });
    expect(m.upserts).toEqual([]);
  });

  it('an administrator’s test mode still bypasses the whole thing', async () => {
    m.uploader = { profile: { ...person('admin'), full_name: null }, access: 'expert' };
    m.createItem.mockResolvedValueOnce({ id: 'new', title: 'w' });
    await post({ description: 'x', allowDuplicates: true });
    expect(m.createItem.mock.calls[0][0]).toMatchObject({ skipDuplicateFiles: false });
  });

  it('the text-only route (files the pre-check found): no upload, the stages, no record named', async () => {
    const send = (body: Row) => archiveText(new NextRequest('https://a.example/api/items/archive-upload/enrichment', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.6.0.1' }, body: JSON.stringify(body),
    }));
    expect((await send({ batchId: BATCH, description: 'x', checksums: [H('a')] })).status).toBe(403);
    m.uploader = { profile: { ...person('pending'), full_name: null }, access: 'window' };
    const res = await send({ batchId: BATCH, description: 'A new memory.', checksums: [H('a')] });
    expect((await res.json()).data).toEqual({ duplicate: 'enrichment' });
    expect((await send({ batchId: BATCH, description: 'A new memory.', checksums: [H('c')] })).status).toBe(409);
  });
});

describe('the standard upload', () => {
  const post = (description: string) => {
    const path = 'uploads/2026/12/x-s.jpg';
    return standardItem(new NextRequest('https://a.example/api/items', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.5.0.${Math.floor(Math.random() * 250)}` },
      body: JSON.stringify({ title: 'Wedding', consentVersion: 'v', contributorDescription: description,
        files: [{ path, ...issueGrant(path), fileName: 's.jpg', mimeType: 'image/jpeg', byteSize: 10, analysis: null }] }),
    }));
  };

  it('an expert’s duplicate with new text: no record, a pending_review enrichment, and the record named for them', async () => {
    m.who = person('volunteer');
    m.createItem.mockRejectedValueOnce(new AllFilesDuplicate(['s.jpg'], [H('a')]));
    const body = await (await post('A different account of the day.')).json();
    expect(body.data).toEqual({ duplicate: { outcome: 'enrichment', itemIds: ['item-1'] } });
    expect(m.createItem.mock.calls[0][0]).toMatchObject({ skipDuplicateFiles: true });
    expect(m.upserts[0][0]).toMatchObject({ source: 'standard', status: 'pending_review', submitted_by: 'volunteer-1' });
  });

  it('anonymous and pending contributors keep their flow: duplicates are not filtered for them', async () => {
    for (const who of [null, person('pending')]) {
      m.who = who; m.createItem.mockReset(); m.createItem.mockRejectedValueOnce(new Error('stop here'));
      await post('x');
      expect(m.createItem.mock.calls[0][0]).toMatchObject({ skipDuplicateFiles: false });
    }
    expect(m.upserts).toEqual([]);
  });
});

// ── the background check ───────────────────────────────────────────────────
describe('the background check of a queued duplicate text', () => {
  const admin = createAdminSupabase();
  beforeEach(() => {
    m.enrichments = [{ id: ENR, existing_item_id: 'item-1', new_text: 'Her brother Moses sang.', status: 'queued_ai' }];
  });
  const finalUpdate = () => m.updates.filter((u) => u.table === 'duplicate_enrichments' && !('ai_claimed_at' in u.values)).at(-1)?.values;

  it('nothing new → auto_dismissed; no expert ever sees it', async () => {
    m.compare.mockResolvedValueOnce({ hasNewInfo: false, whatsNew: [], mergedDraft: '' });
    expect(await checkEnrichment(admin, `enr:${ENR}`)).toBe('dismissed');
    expect(finalUpdate()).toEqual({ status: 'auto_dismissed', ai_has_new_info: false, ai_whats_new: [], ai_merged_draft: null });
    expect(m.compare.mock.calls[0][0]).toEqual({ title: 'Wedding, Bombay', existing: 'Wedding of Sarah and Elijah.\r\nBombay, 1954.', incoming: 'Her brother Moses sang.' });
  });

  it('something new → pending_review with what’s new and the merged draft', async () => {
    m.compare.mockResolvedValueOnce({ hasNewInfo: true, whatsNew: ['Her brother Moses sang'], mergedDraft: 'Wedding … Her brother Moses sang.' });
    expect(await checkEnrichment(admin, `enr:${ENR}`)).toBe('for_review');
    expect(finalUpdate()).toEqual({ status: 'pending_review', ai_has_new_info: true, ai_whats_new: ['Her brother Moses sang'], ai_merged_draft: 'Wedding … Her brother Moses sang.' });
  });

  it('the spend cap releases the claim for tomorrow; a claim lost to another run does nothing', async () => {
    m.compare.mockRejectedValueOnce(new SpendCapReached(50, 50));
    expect(await checkEnrichment(admin, `enr:${ENR}`)).toBe('cap_reached');
    expect(m.updates.at(-1)!.values).toEqual({ ai_claimed_at: null });
    m.claimOk = false;
    expect(await checkEnrichment(admin, `enr:${ENR}`)).toBe('claimed_elsewhere');
    expect(m.compare).toHaveBeenCalledTimes(1);
  });
});

// ── the experts' routes ────────────────────────────────────────────────────
describe('/api/duplicates/[id]/*', () => {
  const req = (body?: unknown) => new NextRequest(`https://a.example/api/duplicates/${ENR}/x`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.4.0.${Math.floor(Math.random() * 250)}` },
    body: JSON.stringify(body ?? {}),
  });
  const ctx = { params: Promise.resolve({ id: ENR }) };
  const routes = {
    scan: () => scanMerge(req(), ctx),
    web: () => webEnrich(req({ draft: 'my draft' }), ctx),
    approve: () => approve(req({ text: 'Merged text.' }), ctx),
    reject: () => reject(req(), ctx),
  };
  beforeEach(() => {
    m.session.enrichment = {
      id: ENR, status: 'pending_review', source: 'archive_upload', new_text: 'Her brother Moses sang.',
      existing: { id: 'item-1', title: 'Wedding', status: 'pending', description: null, contributor_description: 'Wedding of Sarah.', uploaded_by: 'x', reviewed_by: null, deleted_at: null, item_files: [] },
    };
  });

  it.each(Object.keys(routes) as (keyof typeof routes)[])('%s: 401 signed out, 403 for a pending account', async (name) => {
    expect((await routes[name]()).status).toBe(401);
    m.who = person('pending');
    expect((await routes[name]()).status).toBe(403);
    expect(m.compare).not.toHaveBeenCalled();
    expect(m.session.updates).toEqual([]);
  });

  it('scan & merge (expert): one comparison, saved on the enrichment, the record untouched', async () => {
    m.who = person('volunteer');
    m.compare.mockResolvedValueOnce({ hasNewInfo: true, whatsNew: ['Moses sang'], mergedDraft: 'Merged.' });
    const res = await routes.scan();
    expect((await res.json()).data).toEqual({ hasNewInfo: true, whatsNew: ['Moses sang'], mergedDraft: 'Merged.' });
    expect(m.session.updates.map((u) => u.table)).toEqual(['duplicate_enrichments']);
  });

  it('web enrich (admin): both texts and the draft go together; sources come back', async () => {
    m.who = person('admin');
    m.web.mockResolvedValueOnce({ enrichedDraft: 'From the testimonies … Historical context …', sources: [{ title: 'Knesset Eliyahoo', url: 'https://example.org/k' }] });
    const res = await routes.web();
    expect((await res.json()).data.sources).toHaveLength(1);
    expect(m.web.mock.calls[0][0]).toEqual({ title: 'Wedding', existing: 'Wedding of Sarah.', incoming: 'Her brother Moses sang.', draft: 'my draft' });
  });

  it('both AI routes stop at the daily spend cap with 429 cap_reached', async () => {
    m.who = person('volunteer');
    m.compare.mockRejectedValueOnce(new SpendCapReached(50, 50));
    m.web.mockRejectedValueOnce(new SpendCapReached(50, 50));
    for (const res of [await routes.scan(), await routes.web()]) {
      expect(res.status).toBe(429);
      expect((await res.json()).error).toMatchObject({ code: 'cap_reached', message: t('dup.err.capReached') });
    }
  });

  it('approve: the expert’s text becomes the description, audited, and the enrichment is merged', async () => {
    m.who = person('volunteer');
    expect((await routes.approve()).status).toBe(200);
    expect(m.session.updates).toEqual([
      { table: 'items', values: { description: 'Merged text.' } },
      { table: 'duplicate_enrichments', values: expect.objectContaining({ status: 'merged', reviewed_by: 'volunteer-1' }) },
    ]);
    expect(m.session.events[0]).toMatchObject({ item_id: 'item-1', action: 'edited', changes: { merged_duplicate_enrichment: ENR } });
  });

  it('approve on a published record the expert may not edit: 403, nothing written', async () => {
    m.who = person('volunteer');
    (m.session.enrichment!.existing as Row).status = 'accepted';
    expect((await routes.approve()).status).toBe(403);
    expect(m.session.updates).toEqual([]);
    m.who = person('admin');
    expect((await routes.approve()).status).toBe(200);
  });

  it('reject: the enrichment only; 404 once it is closed', async () => {
    m.who = person('volunteer');
    expect((await routes.reject()).status).toBe(200);
    expect(m.session.updates).toEqual([{ table: 'duplicate_enrichments', values: expect.objectContaining({ status: 'rejected' }) }]);
    m.session.closed = true;
    expect((await routes.reject()).status).toBe(404);
  });
});
