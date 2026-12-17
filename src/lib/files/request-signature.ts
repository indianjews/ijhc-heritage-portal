/**
 * Asks /api/uploads/sign for an upload token, waiting out its rate limit.
 *
 * A 429 is not a failure of the file: the server says, in Retry-After, how
 * long until it will sign again. So the screen waits that long (telling the
 * person why, through `onWait`) and asks again, instead of failing this file
 * and every file after it — which is what made an archive upload stop every
 * 12 files (17.12.2026). Client-safe; no other behaviour changes.
 */
export interface SignatureOptions {
  /** Called with the seconds about to be waited, and with 0 once it carries on. */
  onWait?: (seconds: number) => void;
  /** How many 429s to wait out before giving up with the server's message. */
  maxWaits?: number;
  /** Test seam. */
  sleep?: (ms: number) => Promise<void>;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Seconds to wait from a Retry-After header: whole seconds, 1–70, 15 when missing. */
export function retryAfterSeconds(header: string | null): number {
  const n = Number(header);
  return Number.isFinite(n) && n > 0 ? Math.min(70, Math.ceil(n)) : 15;
}

export async function requestUploadSignature(body: unknown, options: SignatureOptions = {}) {
  const { onWait, maxWaits = 6, sleep = pause } = options;
  for (let waited = 0; ; waited += 1) {
    const response = await fetch('/api/uploads/sign', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    if (response.status === 429 && waited < maxWaits) {
      const seconds = retryAfterSeconds(response.headers.get('Retry-After'));
      onWait?.(seconds);
      await sleep(seconds * 1000);
      onWait?.(0);
      continue;
    }
    return response.json().catch(() => null);
  }
}
