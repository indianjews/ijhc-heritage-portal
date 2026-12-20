import 'server-only';
import { createServerSupabase } from '@/lib/supabase/server';
import { readPages } from '@/lib/items/queries';
import { REVIEW_QUEUE_STATUSES } from '@/lib/items/status';
import type { ArchiveBatch, ItemStatus } from '@/lib/types';
import { batchItemState, latestOf, readingOutcome, type BatchItemState } from './progress';
import type { ReadingStatus } from '@/lib/ai/reading-status';

/**
 * Reads for /review/upload-status, through the expert's own session: RLS
 * (is_volunteer(), 0044) returns no batch, no item and no folder path to
 * anyone else, whatever the page above asked for.
 */

export interface BatchItemRow {
  id: string;
  title: string;
  status: ItemStatus;
  folderPath: string | null;
  state: BatchItemState;
  error: string | null;
  /** Why the AI has no reading, in plain words (classifyReading); null when there is nothing to explain. */
  reading: ReadingStatus | null;
  /** "Retry AI" is offered: a failure another try may fix, that the database would requeue. */
  retryable: boolean;
}

export interface BatchProgress {
  batch: ArchiveBatch;
  uploader: string | null;
  total: number;
  done: number;
  waiting: number;
  failed: number;
  /** Failed items "Retry AI" can actually requeue (video-only failures left out). */
  retryable: number;
  /**
   * The batch's latest activity: created, processed by the queue, an item
   * added, a reading created or claimed. Decides whether a finished batch
   * still belongs in the main list (partitionBatches).
   */
  lastActivityAt: string | null;
  items: BatchItemRow[];
}

export interface UploadStatus {
  batches: BatchProgress[];
  /** Items waiting for a reading that belong to no batch (the experts' bulk upload). */
  unbatchedWaiting: number;
  totals: { waiting: number; done: number; failed: number };
}

export { isMigrationMissing } from './errors';

export async function readUploadStatus(): Promise<UploadStatus> {
  const db = await createServerSupabase();

  const [batches, items, unbatched] = await Promise.all([
    readPages((from, to) => db.from('archive_batches').select('*')
      .order('created_at', { ascending: false }).order('id').range(from, to)),
    readPages((from, to) => db.from('items')
      .select('id, title, status, archive_batch_id, created_at, ai_analyses(id, file_id, status, error, created_at, last_retry_at), item_files(id, mime_type)')
      .not('archive_batch_id', 'is', null)
      .is('deleted_at', null)
      .order('created_at', { ascending: true }).order('id').range(from, to)),
    db.from('items').select('id, ai_analyses!inner(id)', { count: 'exact', head: true })
      .is('archive_batch_id', null)
      .is('deleted_at', null)
      .in('status', REVIEW_QUEUE_STATUSES)
      .eq('ai_analyses.status', 'queued'),
  ]);
  if (unbatched.error) throw unbatched.error;

  const ids = items.map((item) => item.id as string);
  const paths = new Map<string, string>();
  for (let at = 0; at < ids.length; at += 100) {
    const { data, error } = await db.from('item_archive_paths').select('item_id, folder_path').in('item_id', ids.slice(at, at + 100));
    if (error) throw error;
    for (const row of data ?? []) paths.set(row.item_id as string, row.folder_path as string);
  }

  const creators = [...new Set(batches.map((b) => b.created_by as string | null).filter((id): id is string => Boolean(id)))];
  const names = new Map<string, string>();
  if (creators.length) {
    const { data, error } = await db.from('profiles').select('id, full_name, email').in('id', creators);
    if (error) throw error;
    for (const p of data ?? []) names.set(p.id as string, (p.full_name as string | null) || (p.email as string));
  }

  const byBatch = new Map<string, BatchItemRow[]>();
  const activity = new Map<string, (string | null)[]>();
  for (const item of items) {
    const analyses = (item.ai_analyses ?? []) as { id: string; file_id: string | null; status: string; error: string | null; created_at: string }[];
    const files = (item.item_files ?? []) as { id: string; mime_type: string | null }[];
    const { state, error } = batchItemState(analyses);
    const row: BatchItemRow = {
      id: item.id as string, title: item.title as string, status: item.status as ItemStatus,
      folderPath: paths.get(item.id as string) ?? null, state, error,
      ...readingOutcome({ status: item.status as string }, analyses, files),
    };
    const stamps = activity.get(item.archive_batch_id as string) ?? [];
    stamps.push(item.created_at as string | null, ...(item.ai_analyses ?? []).flatMap((a: { created_at?: string | null; last_retry_at?: string | null }) => [a.created_at ?? null, a.last_retry_at ?? null]));
    activity.set(item.archive_batch_id as string, stamps);
    const list = byBatch.get(item.archive_batch_id as string) ?? [];
    list.push(row);
    byBatch.set(item.archive_batch_id as string, list);
  }

  const progress = (batches as ArchiveBatch[]).map((batch) => {
    const rows = byBatch.get(batch.id) ?? [];
    return {
      batch,
      uploader: batch.created_by ? names.get(batch.created_by) ?? null : null,
      total: rows.length,
      done: rows.filter((r) => r.state === 'done').length,
      waiting: rows.filter((r) => r.state === 'waiting').length,
      failed: rows.filter((r) => r.state === 'failed').length,
      retryable: rows.filter((r) => r.retryable).length,
      lastActivityAt: latestOf([batch.created_at, batch.last_processed_at, ...(activity.get(batch.id) ?? [])]),
      items: rows,
    };
  });

  const unbatchedWaiting = unbatched.count ?? 0;
  return {
    batches: progress,
    unbatchedWaiting,
    totals: {
      waiting: progress.reduce((n, b) => n + b.waiting, 0) + unbatchedWaiting,
      done: progress.reduce((n, b) => n + b.done, 0),
      failed: progress.reduce((n, b) => n + b.failed, 0),
    },
  };
}

/**
 * The items of one batch that "Retry AI" may requeue: the same rule as the
 * status page (readingOutcome), so the batch button never sends back a reading
 * that the AI refused for good (a recitation, a safety block, a video).
 */
export async function readRetryableItems(batchId: string): Promise<string[]> {
  const db = await createServerSupabase();
  const items = await readPages((from, to) => db.from('items')
    .select('id, status, ai_analyses(id, file_id, status, error, created_at), item_files(id, mime_type)')
    .eq('archive_batch_id', batchId)
    .is('deleted_at', null)
    .order('created_at', { ascending: true }).order('id').range(from, to));
  return items
    .filter((item) => readingOutcome(
      { status: item.status as string },
      (item.ai_analyses ?? []) as { id: string; file_id: string | null; status: string; error: string | null; created_at: string }[],
      (item.item_files ?? []) as { id: string; mime_type: string | null }[],
    ).retryable)
    .map((item) => item.id as string);
}
