/**
 * When the quiet-hours queue may spend model calls, as pure rules.
 *
 * The free tier allows about twenty readings a day per model (CODEBASE-GUIDE
 * §2), and a contributor uploading a family photograph at 21:00 must never be
 * told the archive is out of readings because an expert queued forty items
 * that afternoon. So the queue only reads when two things are true:
 *
 *   nobody is using it   fewer than `busyThreshold` live readings in the last
 *                        twenty minutes (queued rows are not "live")
 *   there is room left   today's usage plus this run stays at or below
 *                        `dailyBudget - reserve`; the reserve is for people
 *
 * "Today" is the US Pacific day, because that is when Gemini's free-tier
 * quota resets (see scripts/quota.mjs). Counted from the archive's own rows,
 * as that script does: one call per ai_analyses row.
 */

export interface QueueSettings {
  /** Readings the archive assumes it may make per Pacific day. */
  dailyBudget: number;
  /** Of those, kept back for live contributors. */
  reserve: number;
  /** At most this many queued readings per run (0–20). */
  perRun: number;
  /**
   * Stop claiming new work this long after the run began (ms). The route has
   * 300 s; a reading started just before this still ends by its own 280 s
   * deadline (background-reading.ts). Optional so a hand-built settings object
   * gets the default.
   */
  softLimitMs?: number;
  /** This many live readings in the window means someone is using the archive. */
  busyThreshold: number;
  /** How far back "recent" looks. */
  recentWindowMs: number;
}

/**
 * When a background reading must be done, counted from the start of the
 * function that runs it: 280 s, against the platform's 300. The queue run
 * bounds every model call by it; background-reading.ts uses the same number.
 */
export const RUN_DEADLINE_MS = 280_000;

/** 220 s: leaves 80 s before Vercel's 300 s, and 60 s before every reading's own 280 s deadline. */
export const DEFAULT_SOFT_LIMIT_MS = 220_000;

function int(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (!raw?.trim()) return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

/** Settings from the environment; every variable is optional. Out-of-range values fall back. */
export function queueSettings(env: Record<string, string | undefined> = process.env): QueueSettings {
  return {
    dailyBudget: int(env.AI_DAILY_BUDGET, 20, 0, 10_000),
    reserve: int(env.AI_QUEUE_RESERVE, 8, 0, 10_000),
    // Up to 20 (15.12.2026: was 10). The soft time limit, not this number,
    // is what keeps a heavy run inside the function's five minutes.
    perRun: int(env.AI_QUEUE_PER_RUN, 4, 0, 20),
    busyThreshold: int(env.AI_QUEUE_BUSY_THRESHOLD, 2, 1, 1_000),
    recentWindowMs: 20 * 60_000,
    softLimitMs: int(env.AI_QUEUE_SOFT_LIMIT_MS, DEFAULT_SOFT_LIMIT_MS, 30_000, 260_000),
  };
}

export type QueueDecision =
  | { action: 'run'; allowance: number }
  | { action: 'skip'; reason: 'busy' | 'quota_reserve' | 'disabled' };

export function decideQueue(input: { recentLive: number; usedToday: number; settings: QueueSettings }): QueueDecision {
  const { recentLive, usedToday, settings } = input;
  if (settings.perRun === 0) return { action: 'skip', reason: 'disabled' };
  // People first: a reading in progress now is a contributor waiting for it.
  if (recentLive >= settings.busyThreshold) return { action: 'skip', reason: 'busy' };
  const room = settings.dailyBudget - settings.reserve - usedToday;
  if (room <= 0) return { action: 'skip', reason: 'quota_reserve' };
  return { action: 'run', allowance: Math.min(settings.perRun, room) };
}

/**
 * The run as a whole, with the role rule (15.12.2026):
 *
 *   * Readings on records uploaded by a content expert or an administrator
 *     (the bulk upload, and archive batches they created) are not counted
 *     against AI_DAILY_BUDGET and may take the whole per-run cap.
 *   * Readings on anyone else's records (an anonymous contributor's, a
 *     pending account's archive batch) may take only `budgetRoom`: the room
 *     `decideQueue` leaves above the reserve, as before.
 *
 * The per-run cap stays for every reading: it is the function's time limit,
 * not a quota. The busy check stays too: people waiting come first. The
 * spend cap (0045) is checked by the caller before this.
 */
export type RunDecision =
  | { action: 'run'; perRun: number; budgetRoom: number }
  | { action: 'skip'; reason: 'busy' | 'disabled' };

export function decideRun(input: { recentLive: number; usedToday: number; settings: QueueSettings }): RunDecision {
  const { settings } = input;
  if (settings.perRun === 0) return { action: 'skip', reason: 'disabled' };
  if (input.recentLive >= settings.busyThreshold) return { action: 'skip', reason: 'busy' };
  const budgeted = decideQueue(input);
  return { action: 'run', perRun: settings.perRun, budgetRoom: budgeted.action === 'run' ? budgeted.allowance : 0 };
}

/**
 * Midnight in Los Angeles at the start of the Pacific day containing `now`,
 * as a UTC instant. Midnight there is 07:00 or 08:00 UTC depending on DST;
 * both are tried against the clock rather than a DST table being assumed.
 */
export function pacificDayStart(now: Date): Date {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const [y, m, d] = [Number(parts.year), Number(parts.month), Number(parts.day)];
  for (const offsetHours of [7, 8]) {
    const candidate = new Date(Date.UTC(y, m - 1, d, offsetHours));
    const hour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hourCycle: 'h23' }).format(candidate);
    if (Number(hour) === 0 && candidate.getTime() <= now.getTime()) return candidate;
  }
  // Unreachable for real dates; the earlier of the two is the safe answer (counts more).
  return new Date(Date.UTC(y, m - 1, d, 7));
}

/** The archive's interface language codes, as the reading prompt names them. */
const READING_LANGUAGE: Record<string, string> = {
  en: 'English', he: 'Hebrew', hi: 'Hindi', mr: 'Marathi', ml: 'Malayalam',
};

export function readingLanguage(code: string | null | undefined): string | undefined {
  return code ? READING_LANGUAGE[code] : undefined;
}
