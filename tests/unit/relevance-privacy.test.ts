// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The relevance score (0057) is for reviewers only. It lives on ai_analyses
 * (experts and administrators by RLS), leaves /api/analyze only sealed, is
 * accepted by /api/items only through that seal, and no public or
 * contributor code path reads or returns it.
 */

const m = vi.hoisted(() => ({ analysis: null as unknown, create: vi.fn() }));
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);

vi.mock('@/lib/supabase/admin', () => ({
  createAdminSupabase: () => ({
    storage: { from: () => ({
      download: async () => ({ data: new Blob([JPEG], { type: 'image/jpeg' }), error: null }),
      createSignedUrl: async () => ({ data: { signedUrl: 'https://storage.example/x' }, error: null }),
    }) },
  }),
}));
vi.mock('@/lib/ai', () => ({ getAIProvider: () => ({ isSimulated: false, analyze: async () => m.analysis }) }));
vi.mock('@/lib/ai/live-gate', () => ({ liveReadingGate: async () => null }));
vi.mock('@/lib/vocabulary/load', () => ({ loadVocabulary: async () => [] }));
vi.mock('@/lib/rate-limit', () => ({ clientKey: () => 'test', rateLimit: () => ({ allowed: true }) }));
vi.mock('@/lib/i18n', () => ({ getMessages: async () => ({ t: (key: string) => key, language: { code: 'en' } }) }));
vi.mock('@/lib/problems/record', () => ({ recordProblem: vi.fn() }));
vi.mock('next/server', async (original) => ({ ...await original<typeof import('next/server')>(), after: vi.fn() }));
// /api/items, with createItem caught so what reaches it can be read.
vi.mock('@/lib/items/mutations', () => ({ createItem: m.create, OwnDuplicateRefused: class extends Error {} }));
vi.mock('@/lib/supabase/server', () => ({ getCurrentVolunteer: async () => null, getCurrentProfile: async () => null }));
vi.mock('@/lib/files/grant', async (original) => ({ ...await original<typeof import('@/lib/files/grant')>(), verifyGrant: () => true }));
vi.mock('@/lib/items/receipt', () => ({ receiptFor: () => 'receipt' }));
vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key-for-seals');

const analyze = await import('@/app/api/analyze/route');
const items = await import('@/app/api/items/route');
const { openRelevanceSeal, sealRelevance } = await import('@/lib/ai/relevance-seal');
const { resolveShare } = await import('@/lib/sharing/engine');

const relevance = { score: 91, decision: 'ACCEPT', community: 'Cochin', reason: 'Paradesi synagogue ketubah', reasonHe: 'כתובה מבית הכנסת פרדסי' } as const;
const reading = { provider: 'gemini', model: 'g', summary: 'A ketubah.', keywords: [], newTerms: [], language: 'he', confidence: 0.9, fields: [], ocrText: null, transcript: null,
  background: null, backgroundSources: [], suggestedCategory: null, suggestedCommunity: null, offTopic: false, offTopicReason: null, suggestedPeriod: null,
  suggestedOrigin: null, reasoning: null, evidence: null, relevance, raw: { summary: 'A ketubah.' } };
const PATH = 'uploads/2026/12/k.jpg';

beforeEach(() => { m.analysis = reading; m.create.mockReset().mockResolvedValue({ id: 'new', title: 'T' }); });

describe('/api/analyze → the contributor’s browser', () => {
  it('sends no score, community or reason — only an opaque seal for this file', async () => {
    const response = await analyze.POST(new NextRequest('https://a.example/api/analyze', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: PATH, grant: 'g', expiresAt: Date.now() + 60_000 }),
    }));
    const text = await response.text();
    expect(response.status).toBe(200);
    const body = JSON.parse(text);
    // Searched with the seal taken out: it is random ciphertext and may contain "91" by chance (a flake fixed in PR #53).
    const clear = JSON.stringify({ ...body, data: { ...body.data, relevanceSeal: '<seal>' } });
    for (const secret of ['"relevance"', 'ai_relevance', '91', 'Paradesi', 'פרדסי', 'ACCEPT']) expect(clear).not.toContain(secret);
    expect(body.data.analysis.summary).toBe('A ketubah.');
    expect(openRelevanceSeal(body.data.relevanceSeal, PATH)).toEqual(relevance);
  });

  it('a reading without a score sends no seal', async () => {
    m.analysis = { ...reading, relevance: null };
    const body = await (await analyze.POST(new NextRequest('https://a.example/api/analyze', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: PATH, grant: 'g', expiresAt: Date.now() + 60_000 }),
    }))).json();
    expect(body.data.relevanceSeal).toBeNull();
  });
});

describe('/api/items ← the browser', () => {
  const send = (file: Record<string, unknown>) => items.POST(new NextRequest('https://a.example/api/items', {
    method: 'POST', body: JSON.stringify({ title: 'Ketubah', consentVersion: 'v', files: [{
      path: PATH, grant: 'g', expiresAt: 1, fileName: 'k.jpg', mimeType: 'image/jpeg', byteSize: 10,
      analysis: { ...reading, relevance: undefined, raw: { summary: 'x' } }, ...file,
    }] }),
  }));
  const passed = () => m.create.mock.calls[0][0].files[0].relevance;

  it('the score is taken from the seal made for this file, and only from it', async () => {
    expect((await send({ relevanceSeal: sealRelevance(PATH, relevance) })).status).toBe(201);
    expect(passed()).toEqual(relevance);
  });

  it('a seal for another file, a forged one, or a score sent in the clear: no score', async () => {
    await send({ relevanceSeal: sealRelevance('uploads/2026/12/other.jpg', relevance) });
    expect(passed()).toBeNull();
    m.create.mockClear();
    await send({ relevanceSeal: 'A'.repeat(80) });
    expect(passed()).toBeNull();
    m.create.mockClear();
    await send({ analysis: { ...reading, relevance: { score: 100, decision: 'ACCEPT', community: 'Cochin' } } });
    expect(passed()).toBeNull();
    expect(m.create.mock.calls[0][0].files[0].analysis).not.toHaveProperty('relevance');
  });
});

describe('no public or contributor path reads it', () => {
  const root = path.join(process.cwd(), 'src');
  const files: string[] = [];
  const walk = (dir: string) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) walk(f); else if (/\.tsx?$/.test(f)) files.push(f); } };
  walk(root);
  const rel = (f: string) => path.relative(process.cwd(), f).split(path.sep).join('/');

  it('only reviewer and server-side reading code mentions it', () => {
    const allowed = new Set([
      'src/lib/ai/relevance.ts', 'src/lib/ai/relevance-seal.ts', 'src/lib/ai/gemini.ts', 'src/lib/ai/prompt.ts', 'src/lib/ai/types.ts', 'src/lib/ai/mock.ts',
      'src/lib/types.ts', 'src/lib/items/queries.ts', 'src/lib/items/mutations.ts', 'src/lib/items/background-reading.ts',
      'src/app/api/analyze/route.ts', 'src/app/api/items/route.ts', 'src/components/upload-flow.tsx',
      'src/components/relevance-indicator.tsx', 'src/components/review-queue.tsx', 'src/components/review-workbench.tsx',
    ]);
    const mentions = files.filter((f) => /ai_relevance|RELEVANCE_COLUMNS|relevanceOf|RelevanceStrip|RelevanceAssessment|relevanceSeal|relevance-seal/.test(fs.readFileSync(f, 'utf8'))).map(rel);
    expect(mentions.filter((f) => !allowed.has(f))).toEqual([]);
    // And none of those is a public page, My Space, sharing, or the museum design.
    expect(mentions.filter((f) => /src\/(app\/(portal|my-space|share)|lib\/(sharing|my-space)|components\/(redesign|my-space|sharing))/.test(f))).toEqual([]);
  });

  it('upload-flow only carries the opaque seal: it never reads a score', () => {
    const source = fs.readFileSync(path.join(root, 'components/upload-flow.tsx'), 'utf8');
    expect(source).not.toMatch(/ai_relevance|relevanceOf|\.relevance\b/);
  });

  it('the only query that selects the columns is the reviewer queue; the public portal selects no readings at all', () => {
    const queries = fs.readFileSync(path.join(root, 'lib/items/queries.ts'), 'utf8');
    const uses = queries.split('\n').filter((line) => line.includes('RELEVANCE_COLUMNS'));
    expect(uses.length).toBe(3); // the import and the reviewer queue's two reads (with the 0059 translations, and without)
    expect(queries.slice(queries.indexOf('export async function listReviewQueue'), queries.indexOf('export async function listReviewQueue') + 1500)).toContain('RELEVANCE_COLUMNS');
  });

  it('a share link never carries a reading, even if one were loaded with its item', () => {
    const owner = { id: 'o', role: 'pending', sharing_blocked: false, unapproved_sharing_mode: 'off', unapproved_sharing_expires_at: null, full_name: 'O' };
    const item = { id: 'i', status: 'accepted', access: 'public', category: 'documents', deleted_at: null, uploaded_by: 'o', attributed_user_id: null,
      title: 'T', period: null, origin_place: null, keywords: [], contributor_keywords: [], created_at: '2026-12-01',
      files: [{ id: 'f', mime_type: 'image/jpeg', position: 0, preview_path: null, storage_path: 'uploads/x.jpg' }],
      ai_analyses: [{ ai_relevance_score: 91, ai_relevance_reason: 'Paradesi' }], ai_relevance_score: 91 };
    const share = resolveShare({ id: 'l', owner_id: 'o', title: 'x', mode: 'selection', tag_filters: [], tag_match_mode: 'any', revoked_at: null } as never, owner as never, [item as never], new Date('2026-12-24T12:00:00Z'));
    const json = JSON.stringify({ ...share, fileIndex: [...(share?.fileIndex ?? [])] });
    expect(json).toContain('"T"');
    expect(json).not.toMatch(/relevance|Paradesi|91/);
  });
});
