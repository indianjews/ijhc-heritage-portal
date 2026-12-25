/**
 * One-time backfill: the AI relevance score (migration 0057) for records read
 * before it existed. Manual only; nothing else calls it.
 *
 *   npx tsx scripts/backfill-relevance.ts --dry-run
 *   npx tsx scripts/backfill-relevance.ts --limit=5
 *   npx tsx scripts/backfill-relevance.ts              # the review queue
 *   npx tsx scripts/backfill-relevance.ts --status=all # the queue and approved records
 *
 * What it does, and does not:
 * - Scores only the reading the /review screens show (shownAnalysis), only when
 *   it finished, by the real model, with no score yet. The update is guarded by
 *   `ai_relevance_score is null`, so running it twice changes nothing.
 * - Writes the five `ai_relevance_*` columns and nothing else: never `items`,
 *   never the summary, tags or any other column, never a new reading row.
 * - One small Gemini call per record: the same rubric (RELEVANCE_RUBRIC), the
 *   same schema fragment and normaliser (normalizeRelevance: clamp, decision
 *   from the score, community or None) and the same model (GEMINI_MODEL) as the
 *   reading itself; through meteredClient, so the daily spend cap applies and
 *   stops the run when reached. A record with almost no text also sends a small
 *   picture of itself (poster or preview) from Storage.
 * - Transient 429/5xx errors are retried (2 s, 4 s, 8 s); any other failure is
 *   logged with the record's id and the run goes on.
 * - `--dry-run` reads and counts only: no model call, no write, no key needed.
 *
 * Environment: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 * GEMINI_API_KEY (from the shell, or .env.local, which never overrides it).
 */
import Module from 'node:module';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import {
  backoffMs, imageFor, itemText, MAX_IMAGE_BYTES, needsImage, parseArgs, planFor, progressLine, statusesFor,
  type ItemRow, type Plan,
} from './backfill-relevance-lib';

/*
 * `server-only` is Next's build-time guard against shipping server code to a
 * browser; it is not an installed package, so plain Node cannot load the
 * modules that carry it (spend.ts, admin.ts). This process is a server, so the
 * marker resolves to an empty module here — and here only.
 */
const resolve = (Module as unknown as { _resolveFilename: (request: string, ...rest: unknown[]) => string })._resolveFilename;
(Module as unknown as { _resolveFilename: typeof resolve })._resolveFilename = function (request: string, ...rest: unknown[]) {
  return request === 'server-only' ? path.join(__dirname, 'server-only-shim.cjs') : resolve.call(this, request, ...rest);
};

if (existsSync('.env.local')) config({ path: '.env.local', quiet: true });

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.');
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  // 0057 must be applied: without its columns there is nowhere to write.
  const probe = await db.from('ai_analyses').select('ai_relevance_score').limit(1);
  if (probe.error) throw new Error(`Migration 0057 does not look applied (${probe.error.message}). Apply it first (docs/RUNBOOK.md).`);

  // Every candidate record, oldest first, in pages; the plan is decided here, in the open.
  const files = 'id,is_primary,position,mime_type,storage_path,preview_path,thumbnail_path,byte_size';
  const readings = 'id,file_id,created_at,status,provider,summary,ocr_text,transcript,ai_relevance_score';
  const columns = (withPosters: boolean) => `id,title,description,contributor_description,source,provenance,keywords,contributor_keywords,item_files(${withPosters ? files : files.replace(',thumbnail_path', '')}),ai_analyses(${readings})`;
  let withPosters = true;
  const items: ItemRow[] = [];
  for (let from = 0; ; from += 200) {
    const page = () => db.from('items').select(columns(withPosters)).in('status', statusesFor(options.status)).is('deleted_at', null)
      .order('created_at').order('id').range(from, from + 199);
    let { data, error } = await page();
    // Before 0056 there is no poster column: read without it.
    if (error && withPosters && /thumbnail_path/.test(error.message)) { withPosters = false; ({ data, error } = await page()); }
    if (error) throw error;
    items.push(...((data ?? []) as unknown as ItemRow[]));
    if ((data?.length ?? 0) < 200) break;
  }

  const counts: Record<Plan, number> = { needs: 0, scored: 0, no_reading: 0, unfinished: 0, failed: 0, simulated: 0 };
  const work: { item: ItemRow; analysisId: string; text: string; image: boolean }[] = [];
  for (const item of items) {
    const { plan, analysis } = planFor(item);
    counts[plan] += 1;
    if (plan === 'needs') work.push({ item, analysisId: analysis!.id, text: itemText(item, analysis), image: needsImage(item, analysis) });
  }
  const todo = options.limit ? work.slice(0, options.limit) : work;

  console.info(`Records (${statusesFor(options.status).join(' + ')}, not binned): ${items.length}`);
  console.info(`  to score now ............................ ${counts.needs}${options.limit ? ` (this run: ${todo.length})` : ''}`);
  console.info(`    of which with little text (+ picture) . ${work.filter((w) => w.image).length}`);
  console.info(`  already scored (left as is) ............. ${counts.scored}`);
  console.info(`  no reading row at all (left alone) ...... ${counts.no_reading}`);
  console.info(`  reading queued / running (scored then) .. ${counts.unfinished}`);
  console.info(`  reading failed (scored on its retry) .... ${counts.failed}`);
  console.info(`  simulated reading (left alone) .......... ${counts.simulated}`);
  if (options.dryRun) { console.info('Dry run: no model call, nothing written.'); return; }
  if (!todo.length) { console.info('Nothing to do.'); return; }

  // Only now the model: the dry run needs no key and loads none of this.
  const { GoogleGenAI, Type } = await import('@google/genai');
  const { meteredClient, isSpendCapReached } = await import('../src/lib/ai/spend');
  const { GEMINI_MODEL, geminiApiKey } = await import('../src/lib/env');
  const { isTransientAiError } = await import('../src/lib/ai/model-errors');
  const { RELEVANCE_RUBRIC, normalizeRelevance, relevanceColumns, relevanceSchemaFragment } = await import('../src/lib/ai/relevance');
  const client = meteredClient(new GoogleGenAI({ apiKey: geminiApiKey() }));
  const systemInstruction = [
    'You are cataloguing for the Indian Jewish Heritage Center archive. Judge one thing only: the relevance below.',
    'Use only what is given: the record\'s stored text and, when attached, a small picture of it. Do not guess beyond it.',
    RELEVANCE_RUBRIC,
    'Answer with the JSON object { "relevance": { score, decision, community, reason, reason_he } } and nothing else.',
  ].join('\n\n');

  let succeeded = 0;
  let failed = 0;
  let skipped = 0;
  for (const [index, job] of todo.entries()) {
    const at = `[${index + 1}/${todo.length}] ${job.item.id}`;
    try {
      const parts: ({ text: string } | { inlineData: { data: string; mimeType: string } })[] = [
        { text: job.text || `Title: ${job.item.title}` },
      ];
      if (job.image) {
        const picture = imageFor(job.item.item_files);
        if (picture) {
          const { data: blob } = await db.storage.from('heritage').download(picture.path);
          if (blob && blob.size <= MAX_IMAGE_BYTES) {
            parts.push({ inlineData: { data: Buffer.from(await blob.arrayBuffer()).toString('base64'), mimeType: picture.mimeType } });
          }
        }
      }
      let relevance = null;
      for (let attempt = 0; ; attempt++) {
        try {
          const response = await client.models.generateContent({
            model: GEMINI_MODEL,
            contents: [{ role: 'user', parts }],
            config: {
              systemInstruction,
              responseMimeType: 'application/json',
              responseSchema: { type: Type.OBJECT, properties: { relevance: relevanceSchemaFragment(Type) }, required: ['relevance'] },
              temperature: 0.2,
            },
          });
          relevance = normalizeRelevance(JSON.parse(response.text ?? '{}').relevance, (message) => console.warn(`${at} ${message}`));
          break;
        } catch (error) {
          if (isSpendCapReached(error)) throw error;
          if (attempt >= 2 || !isTransientAiError(error)) throw error;
          console.warn(`${at} transient error, retrying in ${backoffMs(attempt) / 1000} s`);
          await sleep(backoffMs(attempt));
        }
      }
      if (!relevance) { failed++; console.error(`${at} ✗ no usable score in the answer`); continue; }
      // Never overwrites: only a row still without a score.
      const { data: written, error } = await db.from('ai_analyses').update(relevanceColumns(relevance))
        .eq('id', job.analysisId).is('ai_relevance_score', null).select('id');
      if (error) throw error;
      if (!written?.length) { skipped++; console.info(`${at} – scored meanwhile, left as is`); continue; }
      succeeded++;
      console.info(progressLine(index + 1, todo.length, job.item.id, relevance));
    } catch (error) {
      if (isSpendCapReached(error)) { console.error(`${at} ✗ ${(error as Error).message} Stopping; run again tomorrow.`); failed++; break; }
      failed++;
      console.error(`${at} ✗ ${(error as Error)?.message ?? error}`);
    }
    if (index < todo.length - 1) await sleep(options.delayMs);
  }

  console.info(`Done. processed ${succeeded + failed + skipped} · succeeded ${succeeded} · skipped ${skipped} · failed ${failed}`);
  if (failed) process.exitCode = 1;
}

void main().catch((error) => { console.error(`Backfill stopped: ${(error as Error)?.message ?? error}`); process.exitCode = 1; });
