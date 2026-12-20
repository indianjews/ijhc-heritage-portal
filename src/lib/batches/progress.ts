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
