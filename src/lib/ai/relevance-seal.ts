import 'server-only';
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { serviceRoleKey } from '@/lib/env';
import { normalizeRelevance, type Relevance } from '@/lib/ai/relevance';

/**
 * The live reading's relevance, sealed for the round trip (0057).
 *
 * On /upload the reading is made by /api/analyze and travels through the
 * contributor's browser to /api/items, which saves it. The relevance score is
 * for reviewers only, so it must neither be readable in that browser nor
 * forgeable on its way back. It therefore leaves /api/analyze only as this
 * seal: AES-256-GCM under a key derived from the service-role key, bound to
 * the file's storage path. The browser carries an opaque string; /api/items
 * opens it, checks the path, and stores the score. Anything tampered with,
 * expired or for another file opens to nothing — the item is saved without one.
 */

const TTL_MS = 24 * 60 * 60 * 1000;
const key = () => createHmac('sha256', serviceRoleKey()).update('relevance-seal/v1').digest();

export function sealRelevance(path: string, relevance: Relevance, now = Date.now()): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify({ p: path, e: now + TTL_MS, r: relevance }), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

export function openRelevanceSeal(seal: unknown, path: string, now = Date.now()): Relevance | null {
  if (typeof seal !== 'string' || seal.length < 40 || seal.length > 2000) return null;
  try {
    const raw = Buffer.from(seal, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const opened = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')) as { p?: unknown; e?: unknown; r?: unknown };
    if (opened.p !== path || typeof opened.e !== 'number' || opened.e < now) return null;
    // Normalised again: the seal is ours, but the rules are the rules. (The sealed
    // object uses `reasonHe`; the normaliser reads the model's `reason_he`.)
    const sealed = (opened.r ?? {}) as Partial<Relevance>;
    return normalizeRelevance({ score: sealed.score, community: sealed.community, reason: sealed.reason, reason_he: sealed.reasonHe }, () => {});
  } catch {
    return null;
  }
}
