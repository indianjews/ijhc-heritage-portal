// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EMPTY_RELEVANCE, RELEVANCE_RUBRIC, bandOf, isRelevanceKey, matchesRelevance, normalizeRelevance, relevanceColumns, relevanceOf,
} from '@/lib/ai/relevance';

/**
 * The AI relevance score (0057): the rules, the sealed round trip on /upload,
 * and the one Gemini reading that carries it — no extra call.
 */

const generateContent = vi.fn();
vi.mock('@google/genai', async () => {
  const actual = await vi.importActual<typeof import('@google/genai')>('@google/genai');
  return { ...actual, GoogleGenAI: class { models = { generateContent }; files = { upload: vi.fn(), get: vi.fn(), delete: vi.fn() }; } };
});
vi.stubEnv('GEMINI_API_KEY', 'test-key');
vi.stubEnv('GEMINI_WEB_SEARCH', 'false');
vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key-for-seals');

const { createGeminiProvider, resetSearchPause } = await import('@/lib/ai/gemini');
const { buildInstructions } = await import('@/lib/ai/prompt');
const { openRelevanceSeal, sealRelevance } = await import('@/lib/ai/relevance-seal');

const quiet = () => {};

describe('normalising what the model sent', () => {
  it('a good object passes; the decision is always the score’s band', () => {
    expect(normalizeRelevance({ score: 92, decision: 'ACCEPT', community: 'Cochin', reason: 'Cochin synagogue ketubah', reason_he: 'כתובה מקוצ׳ין' }, quiet))
      .toEqual({ score: 92, decision: 'ACCEPT', community: 'Cochin', reason: 'Cochin synagogue ketubah', reasonHe: 'כתובה מקוצ׳ין' });
    // The model disagreeing with its own number is corrected, and logged.
    const warn = vi.fn();
    expect(normalizeRelevance({ score: 30, decision: 'ACCEPT', community: 'General' }, warn)!.decision).toBe('REJECT');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('disagreed'));
    expect([bandOf(100), bandOf(70), bandOf(69), bandOf(40), bandOf(39), bandOf(0)]).toEqual(['ACCEPT', 'ACCEPT', 'REVIEW', 'REVIEW', 'REJECT', 'REJECT']);
  });

  it('clamps and rounds the score; an unknown community is None; reasons trimmed and cut', () => {
    expect(normalizeRelevance({ score: 140.6, community: 'Bnei Menashe' }, quiet)).toMatchObject({ score: 100, decision: 'ACCEPT', community: 'None' });
    expect(normalizeRelevance({ score: -12 }, quiet)).toMatchObject({ score: 0, decision: 'REJECT', community: 'None', reason: null });
    expect(normalizeRelevance({ score: '54.4', community: 'Baghdadi' }, quiet)).toMatchObject({ score: 54, decision: 'REVIEW', community: 'Baghdadi' });
    const long = normalizeRelevance({ score: 80, reason: `  ${'word '.repeat(60)}  ` }, quiet)!;
    expect(long.reason!.length).toBeLessThanOrEqual(120);
    expect(long.reason!.endsWith('…')).toBe(true);
  });

  it('missing or malformed: null, with a warning — never an error', () => {
    for (const bad of [undefined, null, 'ACCEPT', 42, [], { decision: 'ACCEPT' }, { score: 'high' }, { score: NaN }]) {
      const warn = vi.fn();
      expect(normalizeRelevance(bad, warn)).toBeNull();
      expect(warn).toHaveBeenCalled();
    }
  });

  it('columns, read-back, the filter, and the keys that must never leave reviewer routes', () => {
    const r = normalizeRelevance({ score: 61, community: 'Bene Israel', reason: 'Indian-Jewish exhibition', reason_he: 'תערוכה' }, quiet)!;
    expect(relevanceColumns(r)).toEqual({ ai_relevance_score: 61, ai_relevance_decision: 'REVIEW', ai_relevance_community: 'Bene Israel', ai_relevance_reason: 'Indian-Jewish exhibition', ai_relevance_reason_he: 'תערוכה' });
    expect(relevanceOf(relevanceColumns(r))).toEqual(r);
    expect(relevanceOf({ ai_relevance_score: null })).toBeNull();
    expect(relevanceOf(undefined)).toBeNull();
    expect(Object.values(EMPTY_RELEVANCE).every((v) => v === null)).toBe(true);
    expect([matchesRelevance(r, ''), matchesRelevance(r, 'review'), matchesRelevance(r, 'accept'), matchesRelevance(null, 'none'), matchesRelevance(null, 'reject')])
      .toEqual([true, true, false, true, false]);
    expect(['ai_relevance_score', 'relevance', 'relevanceSeal'].every(isRelevanceKey)).toBe(true);
  });
});

describe('the sealed round trip on /upload', () => {
  const r = normalizeRelevance({ score: 88, community: 'Cochin', reason: 'Paradesi synagogue', reason_he: 'בית הכנסת פרדסי' }, quiet)!;
  it('opens only for its own file, untampered and unexpired; it reads as nothing in the browser', () => {
    const seal = sealRelevance('uploads/2026/12/a.jpg', r);
    expect(seal).not.toContain('88');
    expect(Buffer.from(seal, 'base64url').toString('utf8')).not.toMatch(/Cochin|Paradesi|score/);
    expect(openRelevanceSeal(seal, 'uploads/2026/12/a.jpg')).toEqual(r);
    expect(openRelevanceSeal(seal, 'uploads/2026/12/other.jpg')).toBeNull();
    const bytes = Buffer.from(seal, 'base64url'); bytes[bytes.length - 1] ^= 1;
    expect(openRelevanceSeal(bytes.toString('base64url'), 'uploads/2026/12/a.jpg')).toBeNull();
    expect(openRelevanceSeal(seal, 'uploads/2026/12/a.jpg', Date.now() + 25 * 3600_000)).toBeNull();
    expect(openRelevanceSeal({ score: 100 }, 'uploads/2026/12/a.jpg')).toBeNull();
  });
});

describe('one reading, no extra call', () => {
  beforeEach(() => { generateContent.mockReset(); resetSearchPause(); });
  const analyse = () => createGeminiProvider().analyze({ bytes: new Uint8Array(10), mimeType: 'image/jpeg', fileName: 'k.jpg', title: '' });
  const answer = (relevance: unknown) => ({
    text: JSON.stringify({ summary: 'A ketubah.', keywords: [], fields: [], ...(relevance === undefined ? {} : { relevance }) }),
    candidates: [{ finishReason: 'STOP' }],
  });

  it('the same request carries the rubric and the schema; one call; the score is normalised and kept out of raw', async () => {
    generateContent.mockResolvedValue(answer({ score: 95, decision: 'REVIEW', community: 'Cochin', reason: 'Cochin ketubah', reason_he: 'כתובה מקוצ׳ין' }));
    const result = await analyse();
    expect(generateContent).toHaveBeenCalledTimes(1);
    const config = generateContent.mock.calls[0][0].config;
    expect(config.systemInstruction).toContain('Bene Menashe (Manipur and Mizoram');
    expect(config.systemInstruction).toContain('70–100 (ACCEPT)');
    expect(config.responseSchema.properties.relevance.properties.community.enum).toEqual(['Bene Israel', 'Cochin', 'Baghdadi', 'Bene Menashe', 'General', 'None']);
    expect(config.responseSchema.required).not.toContain('relevance');
    expect(result.relevance).toEqual({ score: 95, decision: 'ACCEPT', community: 'Cochin', reason: 'Cochin ketubah', reasonHe: 'כתובה מקוצ׳ין' });
    expect(JSON.stringify(result.raw)).not.toContain('relevance');
    expect(result.summary).toBe('A ketubah.');
  });

  it('no relevance or a broken one: the reading succeeds, the score is null', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const relevance of [undefined, 'high', { score: 'n/a' }]) {
      generateContent.mockResolvedValueOnce(answer(relevance));
      const result = await analyse();
      expect(result.relevance).toBeNull();
      expect(result.summary).toBe('A ketubah.');
    }
  });

  it('the rubric names the four communities and stays short', () => {
    expect(buildInstructions()).toContain(RELEVANCE_RUBRIC);
    for (const name of ['Bene Israel', 'Cochin', 'Baghdadi', 'Bene Menashe', 'Magen Hassidim', 'Knesset Eliyahu']) expect(RELEVANCE_RUBRIC).toContain(name);
    expect(RELEVANCE_RUBRIC.length).toBeLessThan(2000);
  });
});

describe('0057_item_relevance_score.sql', () => {
  const sql = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/0057_item_relevance_score.sql'), 'utf8').replace(/--.*$/gm, '');
  it('follows 0056; five columns on ai_analyses (never items), checks that tie the decision to its band', () => {
    const names = fs.readdirSync(path.join(process.cwd(), 'supabase/migrations')).sort();
    expect(names[names.indexOf('0057_item_relevance_score.sql') - 1]).toBe('0056_file_thumbnails.sql');
    expect(sql).toMatch(/alter table public\.ai_analyses/);
    expect(sql).not.toMatch(/alter table (public\.)?items\b/);
    for (const column of ['ai_relevance_score smallint', 'ai_relevance_decision text', 'ai_relevance_community text', 'ai_relevance_reason text', 'ai_relevance_reason_he text']) expect(sql).toContain(column);
    expect(sql).toMatch(/ai_relevance_score between 0 and 100/);
    expect(sql).toMatch(/when ai_relevance_score >= 70 then 'ACCEPT' when ai_relevance_score >= 40 then 'REVIEW' else 'REJECT'/);
    expect(sql).not.toMatch(/grant|policy|to anon/i);
    expect(sql.trim().startsWith('begin;') && sql.trim().endsWith('commit;')).toBe(true);
  });
  it('the runbook has its undo', () => {
    const row = fs.readFileSync(path.join(process.cwd(), 'docs/RUNBOOK.md'), 'utf8').split('\n').find((l) => l.startsWith('| 0057 |'))!;
    for (const part of ['ai_analyses_relevance_check', 'drop column if exists ai_relevance_score', 'ai_relevance_reason_he']) expect(row).toContain(part);
  });
});
