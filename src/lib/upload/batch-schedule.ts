/**
 * When an archive batch's queued readings may run, and how a run shares its
 * readings between batches. Pure and client-safe: the upload-status screen
 * shows the same answer the cron acts on.
 *
 * Hours are Israel time (Asia/Jerusalem), whole hours, inclusive at both
 * ends: 09–17 is 09:00–17:59. NULL/NULL, or from = until, means any hour.
 * from > until wraps midnight: 22–07 is 22:00–07:59.
 */

export interface BatchSchedule {
  is_paused: boolean;
  active_from_hour: number | null;
  active_until_hour: number | null;
}

/** The hour (0–23) in Israel at `now`. */
export function israelHour(now: Date = new Date()): number {
  const hour = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jerusalem', hour: 'numeric', hourCycle: 'h23' }).format(now);
  return Number(hour) % 24;
}

export function isAnyHour(from: number | null, until: number | null): boolean {
  return from === null || until === null || from === until;
}

export function hourInWindow(from: number | null, until: number | null, hour: number): boolean {
  if (isAnyHour(from, until)) return true;
  return from! < until! ? hour >= from! && hour <= until! : hour >= from! || hour <= until!;
}

/** May this batch's readings run at this Israel hour? */
export function batchEligible(batch: BatchSchedule, hour: number): boolean {
  return !batch.is_paused && hourInWindow(batch.active_from_hour, batch.active_until_hour, hour);
}

export type HoursErrorKey = 'batches.err.hoursBoth' | 'batches.err.hoursRange';

/** An expert's hours, before saving: both or neither, each a whole hour 0–23. */
export function validateHours(from: number | null, until: number | null): HoursErrorKey | null {
  if ((from === null) !== (until === null)) return 'batches.err.hoursBoth';
  for (const hour of [from, until]) {
    if (hour !== null && (!Number.isInteger(hour) || hour < 0 || hour > 23)) return 'batches.err.hoursRange';
  }
  return null;
}

/**
 * The cron's schedule (vercel.json, `30 23 * * *`), as the Israel hours it
 * lands on. Israel is UTC+2 in winter and UTC+3 in summer, so a 23:30 UTC run
 * is 01:30 or 02:30. Shown on the status screen so a window that never meets
 * a run is visible before anyone waits for it.
 */
export const QUEUE_CRON_UTC = { hour: 23, minute: 30 } as const;

export function cronIsraelHours(): number[] {
  return [2, 3].map((offset) => (QUEUE_CRON_UTC.hour + offset) % 24);
}

/** True when a batch with these hours can ever be reached by the current schedule. */
export function windowMeetsCron(from: number | null, until: number | null): boolean {
  return cronIsraelHours().some((hour) => hourInWindow(from, until, hour));
}

/**
 * Round-robin over lanes: one from each in turn, until `cap` are taken or
 * every lane is empty. Lanes are served in the order given — the caller puts
 * the batch served longest ago first — so a large batch cannot starve a small
 * one, and a run that is cut short still spreads what it did.
 */
export function roundRobin<T>(lanes: T[][], cap: number): T[] {
  const out: T[] = [];
  const cursors = lanes.map(() => 0);
  while (out.length < cap) {
    let took = false;
    for (let lane = 0; lane < lanes.length && out.length < cap; lane += 1) {
      if (cursors[lane] < lanes[lane].length) {
        out.push(lanes[lane][cursors[lane]]);
        cursors[lane] += 1;
        took = true;
      }
    }
    if (!took) break;
  }
  return out;
}

/**
 * Sanitises a folder path from the browser into the internal form stored on
 * the item: forward slashes, no empty, `.` or `..` segments, no drive letter,
 * no control characters, each segment at most 100 characters, at most 500 in
 * all. Returns null when nothing is left.
 */
export function sanitizeFolderPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const segments = raw
    .normalize('NFC')
    .replace(/\\/g, '/')
    .split('/')
    .map((segment) => segment.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100).trim())
    .filter((segment) => segment && segment !== '.' && segment !== '..' && !/^[A-Za-z]:$/.test(segment));
  let path = '';
  for (const segment of segments) {
    const next = path ? `${path}/${segment}` : segment;
    if (next.length > 500) break;
    path = next;
  }
  return path || null;
}

/** The folder part of a file's relative path ("box/1954/a.jpg" → "box/1954"), sanitised. */
export function folderOfRelativePath(relativePath: string | undefined): string | null {
  if (!relativePath) return null;
  const path = relativePath.replace(/\\/g, '/');
  const cut = path.lastIndexOf('/');
  return cut > 0 ? sanitizeFolderPath(path.slice(0, cut)) : null;
}

/** A batch's default name: the chosen folder's name, else a dated label in Israel time. */
export function defaultBatchName(relativePaths: (string | undefined)[], now: Date = new Date()): string {
  const root = relativePaths
    .map((p) => (p && /[\\/]/.test(p) ? sanitizeFolderPath(p.split(/[\\/]/)[0]) : null))
    .find(Boolean);
  if (root) return root;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map((p) => [p.type, p.value]));
  return `Archive upload ${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}
