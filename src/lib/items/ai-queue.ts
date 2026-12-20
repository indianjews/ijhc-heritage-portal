import 'server-only';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { youtubeVideoId } from '@/lib/links/youtube';
import { readInBackground } from './background-reading';
import { isVideo } from './bulk-upload';
import {
  DEFAULT_SOFT_LIMIT_MS,
  RUN_DEADLINE_MS,
  decideRun,
  pacificDayStart,
  queueSettings,
  readingLanguage,
  type QueueSettings,
} from './ai-queue-policy';
import { planQueue, type PlannedBatch, type QueuedCandidate } from './ai-queue-plan';
import { readPages } from './queries';
import { israelHour } from '@/lib/upload/batch-schedule';
import { markBatchesProcessed } from '@/lib/batches/mutations';
import { isMigrationMissing } from '@/lib/batches/errors';
import { checkSpendCap } from '@/lib/ai/spend';
import {
  ENRICHMENT_PREFIX, checkEnrichment, countEnrichmentChecksToday, countQueuedEnrichments, queuedEnrichmentCandidates,
} from '@/lib/duplicates/background';

/**
 * The quiet-hours reading of queued analyses (bulk upload, 0041).
 *
 * The reading itself is `readInBackground`, unchanged: same provider, same
 * 70% gate, same writes — `ai_analyses` and `ai` rows in `item_fields`, never
 * `items` (rule 1). This file only decides *whether* to read, *which* row
 * next, and what context the reading gets: the expert's notes, and the fact
 * that a video or YouTube recording is on the record but is not sent.
 *
 * ── claiming a row ──────────────────────────────────────────────────────────
 *
 * A conditional update, `queued -> pending where status = 'queued'`, is the
 * lease: two overlapping runs cannot both win it. The claim stamps
 * `last_retry_at`, which `readInBackground` then requires on its completing
 * update — so a reading that loses a race writes nothing. A run that dies
 * mid-read leaves the row `pending`; two hours later the ordinary retry
 * (0035) treats it as abandoned and reads it again.
 */

type Admin = ReturnType<typeof createAdminSupabase>;

/** Live readings recently: any row created in the window that is not waiting in the queue. */
async function countRecentLive(admin: Admin, since: Date): Promise<number> {
  const { count, error } = await admin.from('ai_analyses')
    .select('id', { count: 'exact', head: true })
    .gte('created_at', since.toISOString())
    .neq('status', 'queued');
  if (error) throw error;
  return count ?? 0;
}

/** Content experts and administrators: their uploads are not counted against AI_DAILY_BUDGET. */
async function expertIds(admin: Admin): Promise<Set<string>> {
  const { data, error } = await admin.from('profiles').select('id').in('role', ['volunteer', 'admin']);
  if (error) throw error;
  return new Set((data ?? []).map((row) => String((row as { id: string }).id)));
}

/**
 * Model calls today on records that count against AI_DAILY_BUDGET, counted
 * high: every non-queued row created today, plus every row whose retry or
 * queued read started today, less the same two counts for records uploaded
 * by experts (15.12.2026). A row created and retried today counts twice,
 * which errs towards leaving more for people, never less.
 */
async function countUsedToday(admin: Admin, dayStart: Date, experts: Set<string>): Promise<number> {
  const since = dayStart.toISOString();
  const all = await Promise.all([
    admin.from('ai_analyses').select('id', { count: 'exact', head: true }).gte('created_at', since).neq('status', 'queued'),
    admin.from('ai_analyses').select('id', { count: 'exact', head: true }).gte('last_retry_at', since),
  ]);
  const ids = [...experts];
  const theirs = ids.length ? await Promise.all([
    admin.from('ai_analyses').select('id, items!inner(uploaded_by)', { count: 'exact', head: true })
      .gte('created_at', since).neq('status', 'queued').in('items.uploaded_by', ids),
    admin.from('ai_analyses').select('id, items!inner(uploaded_by)', { count: 'exact', head: true })
      .gte('last_retry_at', since).in('items.uploaded_by', ids),
  ]) : [];
  for (const result of [...all, ...theirs]) if (result.error) throw result.error;
  const sum = (results: { count: number | null }[]) => results.reduce((n, r) => n + (r.count ?? 0), 0);
  // Duplicate-text checks (0046) are model calls too.
  const checks = await countEnrichmentChecksToday(admin, since, experts);
  return Math.max(0, sum(all) - sum(theirs)) + checks;
}

/**
 * Today's readings that count against AI_DAILY_BUDGET (not an expert's
 * records), for the live reading's gate in /api/analyze.
 */
export async function countBudgetedUsageToday(now: Date = new Date()): Promise<number> {
  const admin = createAdminSupabase();
  return countUsedToday(admin, pacificDayStart(now), await expertIds(admin));
}

/** Queued readings on records still waiting for review. */
async function countQueued(admin: Admin): Promise<number> {
  const { count, error } = await admin.from('ai_analyses')
    .select('id, items!inner(id)', { count: 'exact', head: true })
    .eq('status', 'queued')
    .is('items.deleted_at', null)
    .in('items.status', ['pending', 'shadow_gallery']);
  if (error) throw error;
  return count ?? 0;
}

interface QueuedRow {
  id: string;
  item_id: string;
  file_id: string;
  items: {
    title: string; contributor_description: string | null; source_url: string | null;
    contributor_language: string | null; archive_batch_id?: string | null;
  };
  item_files: { storage_path: string; file_name: string; mime_type: string };
}

/**
 * Every queued reading on a record still waiting for review, as id, age and
 * batch only — 1000 rows a page. Before 0044 there is no batch column: every
 * reading is then "no batch", exactly the behaviour before batches existed.
 */
async function queuedCandidates(admin: Admin, experts: Set<string>): Promise<{ candidates: QueuedCandidate[]; batched: boolean }> {
  const load = (columns: string) => readPages((from, to) => admin.from('ai_analyses')
    .select(columns)
    .eq('status', 'queued')
    .is('items.deleted_at', null)
    .in('items.status', ['pending', 'shadow_gallery'])
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .range(from, to)) as unknown as Promise<{ id: string; created_at: string; items: { archive_batch_id?: string | null; uploaded_by?: string | null } }[]>;
  // Not an expert's record — or nobody's (an anonymous contributor): counted against the budget.
  const budgeted = (items: { uploaded_by?: string | null }) => !items.uploaded_by || !experts.has(items.uploaded_by);
  try {
    const rows = await load('id, created_at, items!inner(archive_batch_id, uploaded_by, status, deleted_at)');
    return { batched: true, candidates: rows.map((r) => ({ id: r.id, created_at: r.created_at, batchId: r.items.archive_batch_id ?? null, budgeted: budgeted(r.items) })) };
  } catch (error) {
    if (!isMigrationMissing(error)) throw error;
    const rows = await load('id, created_at, items!inner(uploaded_by, status, deleted_at)');
    return { batched: false, candidates: rows.map((r) => ({ id: r.id, created_at: r.created_at, batchId: null, budgeted: budgeted(r.items) })) };
  }
}

async function readBatches(admin: Admin, ids: string[]): Promise<PlannedBatch[]> {
  const out: PlannedBatch[] = [];
  for (let at = 0; at < ids.length; at += 100) {
    const { data, error } = await admin.from('archive_batches')
      .select('id, is_paused, active_from_hour, active_until_hour, last_processed_at')
      .in('id', ids.slice(at, at + 100));
    if (error) throw error;
    out.push(...((data ?? []) as PlannedBatch[]));
  }
  return out;
}

/** Full rows for the planned readings, in the plan's order. */
async function plannedRows(admin: Admin, ids: string[], batched: boolean): Promise<QueuedRow[]> {
  if (!ids.length) return [];
  const { data, error } = await admin.from('ai_analyses')
    .select(`id, item_id, file_id, items!inner(title, contributor_description, source_url, contributor_language${batched ? ', archive_batch_id' : ''}), item_files!inner(storage_path, file_name, mime_type)`)
    .in('id', ids);
  if (error) throw error;
  const byId = new Map(((data ?? []) as unknown as QueuedRow[]).map((row) => [row.id, row]));
  return ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
}

/** The folder each archive item came from (experts-only table, read here as the service role). */
async function folderPaths(admin: Admin, itemIds: string[]): Promise<Map<string, string>> {
  const paths = new Map<string, string>();
  if (!itemIds.length) return paths;
  const { data, error } = await admin.from('item_archive_paths').select('item_id, folder_path').in('item_id', [...new Set(itemIds)]);
  if (error) {
    if (isMigrationMissing(error)) return paths;
    throw error;
  }
  for (const row of data ?? []) paths.set(row.item_id as string, row.folder_path as string);
  return paths;
}

/**
 * A .txt can hold a whole transcription (100,000 characters). The reading
 * gets the first 20,000 — plenty to date and place a scan — and is told it
 * was cut. The stored text is never shortened.
 */
export const MAX_CONTEXT_CHARS = 20_000;
export function contextText(text: string | null): string | undefined {
  if (!text?.trim()) return undefined;
  return text.length > MAX_CONTEXT_CHARS ? `${text.slice(0, MAX_CONTEXT_CHARS)} […]` : text;
}

/** Takes the row for this run, or returns null if another run already did. */
async function claim(admin: Admin, id: string): Promise<{ retry_count: number; last_retry_at: string } | null> {
  const { data, error } = await admin.from('ai_analyses')
    .update({ status: 'pending', last_retry_at: new Date().toISOString() })
    .eq('id', id)
    .eq('status', 'queued')
    .select('retry_count, last_retry_at');
  if (error) throw error;
  return (data?.[0] as { retry_count: number; last_retry_at: string } | undefined) ?? null;
}

/** The recordings on the record that the model is told about but not sent. */
async function attachedMedia(admin: Admin, itemId: string, sourceUrl: string | null) {
  const { data, error } = await admin.from('item_files')
    .select('file_name, mime_type')
    .eq('item_id', itemId)
    .order('position', { ascending: true })
    .range(0, 99);
  if (error) throw error;
  return {
    videos: (data ?? []).filter((f) => isVideo(String(f.mime_type))).map((f) => String(f.file_name)),
    youtubeUrl: sourceUrl && youtubeVideoId(sourceUrl) ? sourceUrl : null,
  };
}

export interface QueueRunResult {
  stopReason?: StopReason;
  /** How long the run spent before it stopped claiming (ms). */
  elapsedMs?: number;
  /** Duplicate texts checked this run (0046): dismissed as nothing new, or sent to review. */
  enrichments?: { dismissed: number; forReview: number; failed: number };
  remainingEnrichments?: number;
  skipped?: 'busy' | 'quota_reserve' | 'disabled' | 'cap_reached';
  /** Of the allowance, how many anonymous/pending readings AI_DAILY_BUDGET still had room for. */
  budgetRoom?: number;
  /** Today's estimated Gemini spend and the cap (0045), in USD. */
  spend?: { usd: number; capUsd: number };
  /** The Israel hour the batch windows were judged at. */
  israelHour?: number;
  batches?: { eligible: number; paused: number; outOfHours: number; read: number };
  attempted: number;
  allowance: number;
  recentLive: number;
  usedToday: number;
  remainingPending: number;
  settings: QueueSettings;
}

/**
 * Why a run stopped claiming work, when it stopped early or emptied the plan.
 *   time_budget_reached  the soft time limit passed (AI_QUEUE_SOFT_LIMIT_MS, 220 s)
 *   per_run_cap          AI_QUEUE_PER_RUN readings were started
 *   cap_reached          the daily USD cap was reached mid-run
 *   plan_done            nothing eligible was left in this run's plan
 * Nothing left behind is marked: it stays queued for the next run.
 */
export type StopReason = 'time_budget_reached' | 'per_run_cap' | 'cap_reached' | 'plan_done';

export async function processQueuedReadings(options: { now?: () => number; settings?: QueueSettings } = {}): Promise<QueueRunResult> {
  const now = options.now ?? Date.now;
  const started = now();
  const settings = options.settings ?? queueSettings();
  const admin = createAdminSupabase();

  // The hard USD cap first (0045): nothing is read once today's spend reaches it.
  const spendNow = await checkSpendCap(new Date(started));
  const spend = { usd: spendNow.usd, capUsd: spendNow.capUsd };
  const experts = await expertIds(admin);
  const [recentLive, usedToday] = await Promise.all([
    countRecentLive(admin, new Date(started - settings.recentWindowMs)),
    countUsedToday(admin, pacificDayStart(new Date(started)), experts),
  ]);
  const base = { recentLive, usedToday, settings, spend };
  if (spendNow.capped) {
    return { ...base, skipped: 'cap_reached', attempted: 0, allowance: 0, remainingPending: await countQueued(admin) };
  }

  const decision = decideRun({ recentLive, usedToday, settings });
  if (decision.action === 'skip') {
    return { ...base, skipped: decision.reason, attempted: 0, allowance: 0, remainingPending: await countQueued(admin) };
  }

  const hour = israelHour(new Date(started));
  const { candidates: readings, batched } = await queuedCandidates(admin, experts);
  const candidates = [...readings, ...(batched ? await queuedEnrichmentCandidates(admin, experts) : [])];
  const batchIds = [...new Set(candidates.map((c) => c.batchId).filter((id): id is string => Boolean(id)))];
  const plan = planQueue(candidates, batched ? await readBatches(admin, batchIds) : [], hour, decision.perRun + 5, decision.budgetRoom);
  // Nothing an expert uploaded is waiting, and the budget has no room for the rest: as before 15.12.
  if (!plan.order.length && plan.heldForBudget > 0) {
    return { ...base, skipped: 'quota_reserve', attempted: 0, allowance: 0, budgetRoom: 0, remainingPending: await countQueued(admin) };
  }
  const rows = await plannedRows(admin, plan.order.filter((id) => !id.startsWith(ENRICHMENT_PREFIX)), batched);
  const rowById = new Map(rows.map((row) => [row.id, row]));
  const enrichments = { dismissed: 0, forReview: 0, failed: 0 };
  const paths = await folderPaths(admin, rows.filter((r) => r.items.archive_batch_id).map((r) => r.item_id));
  const touched = new Set<string>();

  let attempted = 0;
  let stopReason: StopReason = 'plan_done';
  const softLimitMs = settings.softLimitMs ?? DEFAULT_SOFT_LIMIT_MS;
  // When this function must have finished: every model call is bounded by it.
  const runDeadline = started + RUN_DEADLINE_MS;
  // A few extra rows were planned, in case some are claimed by an overlapping run.
  for (const plannedId of plan.order) {
    if (attempted >= decision.perRun) { stopReason = 'per_run_cap'; break; }
    // The soft time guard, checked before every claim — readings and duplicate checks alike.
    if (now() - started >= softLimitMs) { stopReason = 'time_budget_reached'; break; }
    // The cap may be reached mid-run, by this run or by people uploading now.
    if (attempted > 0 && (await checkSpendCap(new Date(now()))).capped) { stopReason = 'cap_reached'; break; }

    if (plannedId.startsWith(ENRICHMENT_PREFIX)) {
      const checked = await checkEnrichment(admin, plannedId, new Date(now()), runDeadline);
      if (checked === 'claimed_elsewhere') continue;
      if (checked === 'cap_reached') { stopReason = 'cap_reached'; break; }
      attempted += 1;
      const batchOf = plan.batchOf.get(plannedId);
      if (batchOf) touched.add(batchOf);
      if (checked === 'dismissed') enrichments.dismissed += 1;
      else if (checked === 'for_review') enrichments.forReview += 1;
      else enrichments.failed += 1;
      continue;
    }
    const row = rowById.get(plannedId);
    if (!row) continue;

    if (isVideo(row.item_files.mime_type)) {
      // Never queued by the bulk route; refused here too, so video bytes never reach the model.
      await admin.from('ai_analyses')
        .update({ status: 'failed', error: 'Video files are not read by the model. [ai:video_only]' })
        .eq('id', row.id).eq('status', 'queued');
      continue;
    }

    const lease = await claim(admin, row.id);
    if (!lease) continue;
    attempted += 1;
    const batchId = row.items.archive_batch_id ?? null;
    if (batchId) touched.add(batchId);

    await readInBackground({
      // A transient failure goes back to the queue, at most twice (3 attempts in all).
      autoRetry: true,
      itemId: row.item_id,
      title: row.items.title,
      known: contextText(row.items.contributor_description),
      // Archive items only: the folder, and that the note is the .txt beside the scan.
      archiveContext: batchId
        ? { folderPath: paths.get(row.item_id) ?? null, textFromSidecar: Boolean(row.items.contributor_description?.trim()) }
        : undefined,
      language: readingLanguage(row.items.contributor_language),
      attachedMedia: await attachedMedia(admin, row.item_id, row.items.source_url),
      files: [{
        fileId: row.file_id,
        storagePath: row.item_files.storage_path,
        fileName: row.item_files.file_name,
        analysisId: row.id,
        retryCount: lease.retry_count,
        lastRetryAt: lease.last_retry_at,
      }],
    }, started);
  }

  await markBatchesProcessed([...touched], new Date(now()));

  return {
    ...base, attempted, allowance: decision.perRun, budgetRoom: decision.budgetRoom, israelHour: hour,
    stopReason, elapsedMs: now() - started,
    batches: { eligible: plan.eligibleBatches, paused: plan.pausedBatches, outOfHours: plan.outOfHoursBatches, read: touched.size },
    remainingPending: await countQueued(admin),
    enrichments,
    remainingEnrichments: await countQueuedEnrichments(admin),
  };
}
