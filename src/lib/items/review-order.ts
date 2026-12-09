import type { AiAnalysis } from '@/lib/types';

type Waiting = {
  id: string;
  created_at: string;
  analysis: Pick<AiAnalysis, 'status'> | null;
  /** The latest reading of every other file. One unread page is an unread item (Inon, 21.10.2026). */
  otherReadings?: (AiAnalysis['status'] | null)[];
};

type ReadingState = 'ready' | 'failed' | 'pending' | 'queued' | 'missing';

function stateOf(status: AiAnalysis['status'] | null | undefined): ReadingState {
  return status === 'succeeded' ? 'ready' : status === 'failed' ? 'failed' : status === 'pending' ? 'pending' : status === 'queued' ? 'queued' : 'missing';
}

/** The catalogue key that names a reading state in the queue. */
export function readingLabelKey(state: ReadingState): 'queue.ready' | 'queue.failed' | 'queue.pending' | 'queue.queued' | 'queue.missing' {
  return `queue.${state}` as const;
}

/** The worst reading among the item's files: failed, then still reading, then none, then ready. */
export function readingState(item: Pick<Waiting, 'analysis' | 'otherReadings'>): ReadingState {
  const states = [stateOf(item.analysis?.status), ...(item.otherReadings ?? []).map(stateOf)];
  for (const worst of ['failed', 'pending', 'queued', 'missing'] as const) if (states.includes(worst)) return worst;
  return 'ready';
}

/**
 * Still waiting for the background reading: some page is `queued` and none
 * has failed. Such an item is kept out of the review queue until its reading
 * finishes, so a 2,000-scan archive upload does not bury the queue overnight.
 * A failed page, or no reading at all (a video), always shows: nothing is
 * left invisible. A page being read right now (`pending`) does not hide an
 * item on its own — an abandoned claim must not hide it forever.
 */
export function awaitingBackgroundReading(item: Pick<Waiting, 'analysis' | 'otherReadings'>): boolean {
  const states = [stateOf(item.analysis?.status), ...(item.otherReadings ?? []).map(stateOf)];
  return states.includes('queued') && !states.includes('failed');
}

export function reviewOrder<T extends Waiting>(items: T[]): T[] {
  return [...items].sort((a, b) =>
    Number(readingState(a) !== 'ready') - Number(readingState(b) !== 'ready') ||
    a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
}

export function waitingDays(createdAt: string, now = Date.now()): number {
  const elapsed = now - Date.parse(createdAt);
  return Number.isFinite(elapsed) ? Math.max(0, Math.floor(elapsed / 86_400_000)) : 0;
}

export function needsCategory(status: string, category: string | null | undefined): boolean {
  return status === 'accepted' && !category;
}
