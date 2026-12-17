/**
 * Is the 10-minute queue actually arriving? Pure.
 *
 * The workflow runs every 10 minutes, and GitHub runs scheduled jobs late or
 * skips one now and then; 30 minutes without an external run is too long by
 * any of those. The nightly Vercel fallback does not count: it reads a few
 * files a night, which is what made a stopped workflow look like a stuck queue.
 */
export type QueueRunCaller = 'vercel-cron' | 'external';

export const STALE_AFTER_MS = 30 * 60_000;

export type QueueHealth = 'ok' | 'stale' | 'never';

export function queueHealth(lastExternalAt: string | null | undefined, now: Date = new Date()): QueueHealth {
  if (!lastExternalAt) return 'never';
  return now.getTime() - Date.parse(lastExternalAt) > STALE_AFTER_MS ? 'stale' : 'ok';
}

/** What of a run's answer is kept: counts and reasons, never anything secret. */
export function runSummary(result: Record<string, unknown>): Record<string, unknown> {
  const keep = ['skipped', 'stopReason', 'attempted', 'allowance', 'remainingPending', 'remainingEnrichments', 'elapsedMs', 'failed'];
  return Object.fromEntries(keep.filter((key) => result[key] !== undefined).map((key) => [key, result[key]]));
}
