import { classifyReading, type ReadingStatus } from '@/lib/ai/reading-status';

/**
 * One archive item's place in the background reading, from its readings.
 * Pure and client-safe.
 *
 *   failed   any page's reading failed — final; the item is in /review
 *   waiting  otherwise, any page still queued or being read
 *   done     every reading finished, or there is none to do (a video)
 */
export type BatchItemState = 'waiting' | 'done' | 'failed';

export function batchItemState(analyses: { status: string; error?: string | null }[]): { state: BatchItemState; error: string | null } {
  const failed = analyses.find((a) => a.status === 'failed');
  if (failed) return { state: 'failed', error: failed.error ?? null };
  if (analyses.some((a) => a.status === 'queued' || a.status === 'pending')) return { state: 'waiting', error: null };
  return { state: 'done', error: null };
}

type RetryReading = { id?: string; status: string; file_id?: string | null; created_at?: string };

/**
 * Would "Retry AI" requeue anything for this item? The browser-side mirror of
 * requeue_failed_readings() (0049), so the button is only offered where the
 * route will not answer 409: a failed reading that is the newest of its file,
 * on a file that is not a video (the model never reads videos), on a record
 * still awaiting review. The route keeps its own check either way.
 */
export function retryableFailure(
  item: { status: string },
  analyses: RetryReading[],
  files: { id: string; mime_type: string | null }[],
): boolean {
  if (item.status !== 'pending' && item.status !== 'shadow_gallery') return false;
  const readable = new Set(files.filter((f) => !(f.mime_type ?? '').startsWith('video/')).map((f) => f.id));
  const newer = (a: RetryReading, b: RetryReading) =>
    (a.created_at ?? '') > (b.created_at ?? '') || ((a.created_at ?? '') === (b.created_at ?? '') && (a.id ?? '') > (b.id ?? ''));
  return analyses.some((a) => a.status === 'failed' && a.file_id != null && readable.has(a.file_id)
    && !analyses.some((other) => other !== a && other.file_id === a.file_id && newer(other, a)));
}

/**
 * The item's AI reading status for the screens, and whether "Retry AI" is
 * offered: only for a failure another try may fix (classifyReading) that
 * requeue_failed_readings() would actually requeue (retryableFailure).
 */
export function readingOutcome(
  item: { status: string },
  analyses: (RetryReading & { error?: string | null })[],
  files: { id: string; mime_type: string | null }[],
): { reading: ReadingStatus | null; retryable: boolean } {
  const reading = classifyReading({ analyses, files });
  return { reading, retryable: reading?.kind === 'retryable_failure' && retryableFailure(item, analyses, files) };
}

/** How long a finished batch stays in the main list of /review/upload-status: 3 days. */
export const RECENT_BATCH_MS = 72 * 60 * 60 * 1000;

/**
 * Splits the status page's batches in two. A batch with anything still waiting
 * for the AI stays in view whatever its age; so does one active in the last 72
 * hours. The rest are finished and older: they move to a collapsed section.
 * Only the page is organised this way; every item stays in /review, including
 * ones the AI could not read. A batch whose last activity cannot be read stays
 * in view rather than disappear.
 */
export function partitionBatches<T extends { waiting: number; lastActivityAt: string | null; importWaiting?: number }>(
  batches: T[],
  now: Date = new Date(),
): { activeOrRecent: T[]; olderCompleted: T[] } {
  const activeOrRecent: T[] = [];
  const olderCompleted: T[] = [];
  for (const batch of batches) {
    const last = Date.parse(batch.lastActivityAt ?? '');
    const old = Number.isFinite(last) && now.getTime() - last > RECENT_BATCH_MS;
    // Still reading, still copying from Drive, or recent: stays in view.
    (batch.waiting > 0 || (batch.importWaiting ?? 0) > 0 || !old ? activeOrRecent : olderCompleted).push(batch);
  }
  return { activeOrRecent, olderCompleted };
}

/** The latest of several timestamps (ISO strings), ignoring empty or unreadable ones. */
export function latestOf(values: (string | null | undefined)[]): string | null {
  let best: string | null = null;
  let bestAt = -Infinity;
  for (const value of values) {
    const at = Date.parse(value ?? '');
    if (Number.isFinite(at) && at > bestAt) { bestAt = at; best = value!; }
  }
  return best;
}
