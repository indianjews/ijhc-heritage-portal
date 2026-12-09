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
