// @vitest-environment node
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  backoffMs, imageFor, itemText, needsImage, parseArgs, planFor, progressLine, shownAnalysis, statusesFor,
  type AnalysisRow, type FileRow, type ItemRow,
} from '../../scripts/backfill-relevance-lib';

/** The one-time relevance backfill: its flags, which row it scores, what it sends, how it prints. */

const file = (over: Partial<FileRow> = {}): FileRow => ({ id: 'f1', is_primary: true, position: 0, mime_type: 'image/jpeg', storage_path: 'uploads/a.jpg', preview_path: null, thumbnail_path: null, byte_size: 1000, ...over });
const reading = (over: Partial<AnalysisRow> = {}): AnalysisRow => ({ id: 'a1', file_id: 'f1', created_at: '2026-12-01T10:00:00Z', status: 'succeeded', provider: 'gemini', summary: null, ocr_text: null, transcript: null, ai_relevance_score: null, ...over });
const item = (over: Partial<ItemRow> = {}): ItemRow => ({
  id: 'i1', title: 'Ketubah', description: null, contributor_description: null, source: null, provenance: null,
  keywords: [], contributor_keywords: [], item_files: [file()], ai_analyses: [reading()], ...over,
});

describe('parseArgs', () => {
  it('defaults: the review queue, for real, no limit, ~1.2 s apart', () => {
    expect(parseArgs([])).toEqual({ status: 'pending', dryRun: false, limit: null, delayMs: 1200 });
  });
  it('reads every flag', () => {
    expect(parseArgs(['--status=all', '--dry-run', '--limit=5', '--delay-ms=1500'])).toEqual({ status: 'all', dryRun: true, limit: 5, delayMs: 1500 });
  });
  it('refuses anything it does not understand, instead of guessing', () => {
    expect(() => parseArgs(['--status=approved'])).toThrow(/--status/);
    expect(() => parseArgs(['--limit=0'])).toThrow(/--limit/);
    expect(() => parseArgs(['--limit=abc'])).toThrow(/--limit/);
    expect(() => parseArgs(['--delay-ms=-1'])).toThrow(/--delay-ms/);
    expect(() => parseArgs(['--apply'])).toThrow(/Unknown option/);
  });
  it('maps the modes to item statuses', () => {
    expect(statusesFor('pending')).toEqual(['pending']);
    expect(statusesFor('all')).toEqual(['pending', 'accepted']);
  });
});

describe('which reading it scores', () => {
  it('the one the screens show: the newest of the primary file, else the newest', () => {
    const older = reading({ id: 'old', created_at: '2026-11-01T00:00:00Z' });
    const otherFile = reading({ id: 'other', file_id: 'f2', created_at: '2026-12-20T00:00:00Z' });
    expect(shownAnalysis(item({ item_files: [file(), file({ id: 'f2', is_primary: false, position: 1 })], ai_analyses: [older, reading(), otherFile] }))!.id).toBe('a1');
    expect(shownAnalysis(item({ item_files: [], ai_analyses: [older, otherFile] }))!.id).toBe('other');
  });
  it('plans: score only a finished real reading without a score; leave everything else alone', () => {
    expect(planFor(item()).plan).toBe('needs');
    expect(planFor(item({ ai_analyses: [reading({ ai_relevance_score: 88 })] })).plan).toBe('scored');
    expect(planFor(item({ ai_analyses: [reading({ ai_relevance_score: 0 })] })).plan).toBe('scored'); // 0 is a score
    expect(planFor(item({ ai_analyses: [] })).plan).toBe('no_reading');
    expect(planFor(item({ ai_analyses: [reading({ status: 'queued' })] })).plan).toBe('unfinished');
    expect(planFor(item({ ai_analyses: [reading({ status: 'pending' })] })).plan).toBe('unfinished');
    expect(planFor(item({ ai_analyses: [reading({ status: 'failed' })] })).plan).toBe('failed');
    expect(planFor(item({ ai_analyses: [reading({ provider: 'mock' })] })).plan).toBe('simulated');
  });
});

describe('what it sends', () => {
  it('the stored words only, labelled and bounded', () => {
    const text = itemText(item({ description: 'A marriage contract', keywords: ['Wedding'], contributor_keywords: ['Wedding', 'Cochin'], source: 'Levi family' }), reading({ summary: 'Ketubah from Cochin', ocr_text: 'x'.repeat(5000) }));
    expect(text).toContain('Title: Ketubah');
    expect(text).toContain('Keywords: Wedding, Cochin');
    expect(text).toContain('AI summary: Ketubah from Cochin');
    expect(text.length).toBeLessThan(6000);
  });
  it('a picture when there are hardly any words: the poster, then the preview, then a small original', () => {
    expect(needsImage(item(), reading())).toBe(true);
    expect(needsImage(item({ description: 'A handwritten marriage contract on parchment from the Paradesi synagogue.' }), reading())).toBe(false);
    expect(imageFor([file({ thumbnail_path: 'thumbnails/a.webp', preview_path: 'previews/a.jpg' })])).toEqual({ path: 'thumbnails/a.webp', mimeType: 'image/webp' });
    expect(imageFor([file({ preview_path: 'previews/a.jpg' })])).toEqual({ path: 'previews/a.jpg', mimeType: 'image/jpeg' });
    expect(imageFor([file()])).toEqual({ path: 'uploads/a.jpg', mimeType: 'image/jpeg' });
    expect(imageFor([file({ byte_size: 50 * 1024 * 1024 })])).toBeNull(); // never a master scan
    expect(imageFor([file({ mime_type: 'video/mp4', storage_path: 'uploads/a.mp4' })])).toBeNull();
  });
});

describe('output', () => {
  it('one line per record, and short backoffs', () => {
    expect(progressLine(3, 42, 'abc', { score: 88, decision: 'ACCEPT', community: 'Cochin', reason: 'Paradesi synagogue ketubah', reasonHe: null })).toBe('[3/42] abc → 88 ACCEPT (Cochin) — Paradesi synagogue ketubah');
    expect(progressLine(1, 1, 'x', { score: 12, decision: 'REJECT', community: 'None', reason: null, reasonHe: null })).toBe('[1/1] x → 12 REJECT');
    expect([0, 1, 2].map(backoffMs)).toEqual([2000, 4000, 8000]);
  });
});

describe('the script stays inside its lane', () => {
  const source = fs.readFileSync('scripts/backfill-relevance.ts', 'utf8');
  it('reuses the rubric, normaliser, columns, model and the metered client; writes only ai_analyses, never over a score', () => {
    for (const reused of ['RELEVANCE_RUBRIC', 'normalizeRelevance', 'relevanceColumns', 'relevanceSchemaFragment', 'GEMINI_MODEL', 'meteredClient', 'isTransientAiError']) expect(source).toContain(reused);
    expect(source).toContain(".from('ai_analyses').update(relevanceColumns(relevance))");
    expect(source).toContain(".is('ai_relevance_score', null)");
    expect(source).not.toMatch(/from\('items'\)\.(update|insert|upsert)/);
    expect(source).not.toMatch(/from\('ai_analyses'\)\.(insert|upsert)/);
    expect(source).not.toMatch(/score >= 70|ACCEPT: 70/); // no second copy of the thresholds
  });
  it('the dry run returns before any model or write', () => {
    expect(source.indexOf("if (options.dryRun)")).toBeLessThan(source.indexOf("await import('@google/genai')"));
    expect(source.indexOf("if (options.dryRun)")).toBeLessThan(source.indexOf('.update('));
  });
});

describe('the manual GitHub Actions workflow', () => {
  const workflow = fs.readFileSync('.github/workflows/backfill-relevance.yml', 'utf8');
  const runBlocks = [...workflow.matchAll(/^ {8}run: \|\n((?: {10}.*\n|\n)+)/gm)].map((m) => m[1]);
  it('runs only by hand, with read-only permissions, and never two at once', () => {
    expect(workflow).toMatch(/^on:\n  workflow_dispatch:\n/m);
    expect(workflow).not.toMatch(/^\s+(push|pull_request|pull_request_target|schedule|workflow_run):/m);
    expect(workflow).toMatch(/^permissions:\n  contents: read\n/m);
    expect(workflow).toMatch(/concurrency:\n  group: backfill-relevance\n  cancel-in-progress: false/);
  });
  it('safe defaults: a dry run of the review queue, five records', () => {
    expect(workflow).toMatch(/dry_run:[\s\S]*?type: boolean\n\s+default: true/);
    expect(workflow).toMatch(/status:[\s\S]*?options: \[pending, all\]\n\s+default: pending/);
    expect(workflow).toMatch(/limit:[\s\S]*?default: '5'/);
    expect(workflow).toMatch(/delay_ms:[\s\S]*?default: '1200'/);
  });
  it('inputs and secrets reach the shell only through env:, never interpolated into a command', () => {
    expect(runBlocks.length).toBeGreaterThanOrEqual(4);
    for (const block of runBlocks) expect(block).not.toContain('${{');
    expect(workflow).toContain('SUPABASE_SERVICE_ROLE_KEY: ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}');
    expect(workflow).toContain('npx tsx scripts/backfill-relevance.ts "${args[@]}" 2>&1 | tee backfill-relevance.log');
  });
  it('keeps the log for 30 days, whatever happened', () => {
    expect(workflow).toMatch(/if: always\(\)\n\s+uses: actions\/upload-artifact@v4[\s\S]*?path: backfill-relevance.log[\s\S]*?retention-days: 30/);
  });
});
