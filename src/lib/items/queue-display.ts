import type { AiAnalysis, ReviewQueueItem } from '@/lib/types';

/**
 * The reading's self-rating as a whole percentage, for experts sorting the
 * queue (ADR-012: never shown publicly). Only a finished reading has one worth
 * showing; 0 is what the labelled simulator writes, not a rating.
 */
export function confidencePercent(analysis: Pick<AiAnalysis, 'status' | 'confidence'> | null | undefined): number | null {
  if (!analysis || analysis.status !== 'succeeded') return null;
  const value = Number(analysis.confidence);
  if (analysis.confidence == null || !Number.isFinite(value) || value <= 0) return null;
  return Math.round(Math.min(value, 1) * 100);
}

/** What the record is about, in a line or two: the reading's summary, else the contributor's own words. */
export function queueSnippet(item: Pick<ReviewQueueItem, 'analysis' | 'contributor_description'>): string | null {
  const summary = item.analysis?.summary?.trim();
  if (summary) return summary;
  return item.contributor_description?.trim() || null;
}

/**
 * Where the record came from, each value once: the source a person typed, the
 * collector, the contributor, the archive batch and its folder. Repeats are
 * dropped case-insensitively, so a batch named after its folder shows once.
 */
export function sourceParts(
  item: Pick<ReviewQueueItem, 'source' | 'collector_name' | 'contributor_name' | 'archive_batch_name' | 'internal_folder_path'>,
): string[] {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const raw of [item.source, item.collector_name, item.contributor_name, item.archive_batch_name, item.internal_folder_path]) {
    const value = raw?.trim();
    if (!value) continue;
    const key = value.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    parts.push(value);
  }
  return parts;
}
