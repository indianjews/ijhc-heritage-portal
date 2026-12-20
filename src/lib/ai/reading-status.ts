/**
 * Why the AI has no reading for an item, in words an expert can act on.
 * Pure and client-safe: no database, no model.
 *
 *   unavailable        the AI cannot read it, and trying again will not change
 *                      that (a video, a recitation or safety refusal, a file
 *                      it cannot open). The expert catalogues it by hand.
 *   retryable_failure  the reading failed for a reason another try may fix
 *                      (the service was busy, the network dropped). "Retry AI"
 *                      makes sense.
 *
 * The reason is told by a short tag the queue writes into `ai_analyses.error`
 * when it gives up (`[ai:recitation]`, see `failureText`). Older rows have no
 * tag, so their text is read for the same signs. Error codes and model
 * messages are never shown to experts: they stay in /manage/problems.
 */

export type ReadingKind = 'unavailable' | 'retryable_failure';

export const READING_REASONS = [
  'video_only',
  'recitation',
  'safety',
  'unsupported_or_unreadable',
  'temporary_error',
  'unknown_unavailable',
  'unknown_failure',
] as const;
export type ReadingReason = (typeof READING_REASONS)[number];

export interface ReadingStatus {
  kind: ReadingKind;
  reasonKey: ReadingReason;
}

const KIND: Record<ReadingReason, ReadingKind> = {
  video_only: 'unavailable',
  recitation: 'unavailable',
  safety: 'unavailable',
  unsupported_or_unreadable: 'unavailable',
  unknown_unavailable: 'unavailable',
  temporary_error: 'retryable_failure',
  // A failure from before reasons were recorded: nothing says it is permanent,
  // so the expert keeps the choice to try again.
  unknown_failure: 'retryable_failure',
};

export function kindOf(reason: ReadingReason): ReadingKind {
  return KIND[reason];
}

const TAG = /\[ai:([a-z_]+)\]/;

/** The text the queue stores on a failed reading: the problem code and the reason tag. */
export function failureText(code: string, reason: ReadingReason): string {
  return `The background reading failed (${code}) [ai:${reason}].`;
}

const SAFETY_FINISH = /finishReason (SAFETY|PROHIBITED_CONTENT|BLOCKLIST|SPII|IMAGE_SAFETY)\b/;
const BLOCKED = /blockReason (?!none\b)[A-Z_]+/;

/** The reason a stored error text gives, with or without a tag. */
export function reasonFromText(text: string | null | undefined): ReadingReason {
  const value = text ?? '';
  const tagged = TAG.exec(value)?.[1];
  if (tagged && (READING_REASONS as readonly string[]).includes(tagged)) return tagged as ReadingReason;
  if (/video files? (are|is) not read/i.test(value)) return 'video_only';
  if (/RECITATION/.test(value)) return 'recitation';
  if (SAFETY_FINISH.test(value) || BLOCKED.test(value) || /\bsafety (filter|block)/i.test(value)) return 'safety';
  if (/longer than one answer can hold|MAX_TOKENS|finishReason (LANGUAGE|OTHER)\b/.test(value)) return 'unknown_unavailable';
  if (/unsupported|mime ?type|INVALID_ARGUMENT|could not be (read|decoded|processed)|unable to process input|not a valid (image|pdf)/i.test(value)) {
    return 'unsupported_or_unreadable';
  }
  if (/temporary|RESOURCE_EXHAUSTED|UNAVAILABLE|DEADLINE_EXCEEDED|overloaded|try again later|timed? ?out|ran out of time|fetch failed|network|ECONN|\b(429|500|502|503|504)\b/i.test(value)) {
    return 'temporary_error';
  }
  return 'unknown_failure';
}

type ThrownLike = {
  code?: string;
  status?: number;
  name?: string;
  message?: string;
  details?: { finishReason?: string | null; blockReason?: string | null; blockedCategories?: string[] };
};

/**
 * The reason for a reading that is about to be marked failed, from the thrown
 * error itself. `transient` is the queue's own verdict (isTransientAiError),
 * passed in so this file stays free of the model code.
 */
export function reasonFromError(error: unknown, transient: boolean): ReadingReason {
  const e = (error ?? {}) as ThrownLike;
  if (e.code === 'empty_response' && e.details) {
    const finish = e.details.finishReason ?? '';
    if (finish === 'RECITATION') return 'recitation';
    if (e.details.blockReason || e.details.blockedCategories?.length || /^(SAFETY|PROHIBITED_CONTENT|BLOCKLIST|SPII|IMAGE_SAFETY)$/.test(finish)) return 'safety';
    if (finish === 'MAX_TOKENS' || finish === 'LANGUAGE' || finish === 'OTHER') return 'unknown_unavailable';
    return transient ? 'temporary_error' : 'unknown_failure';
  }
  if (transient) return 'temporary_error';
  if (Number(e.status) === 400) return 'unsupported_or_unreadable';
  return reasonFromText(e.message);
}

type Reading = { id?: string; status: string; error?: string | null; file_id?: string | null; created_at?: string };
type File = { id: string; mime_type: string | null };

const isVideo = (file: File) => (file.mime_type ?? '').startsWith('video/');

/**
 * The item's AI reading status, or null when there is nothing to explain (it
 * was read, or is still waiting to be). Looks at the newest reading of each
 * file. An item whose files are all videos is `unavailable` whatever its
 * readings say. With several failed files, a single retryable failure makes the
 * item retryable: another try can still fill it.
 */
export function classifyReading(input: { analyses: Reading[]; files: File[] }): ReadingStatus | null {
  const { analyses, files } = input;
  if (files.length > 0 && files.every(isVideo)) return { kind: 'unavailable', reasonKey: 'video_only' };

  const newest = new Map<string, Reading>();
  const unfiled: Reading[] = [];
  for (const reading of analyses) {
    if (!reading.file_id) { unfiled.push(reading); continue; }
    const seen = newest.get(reading.file_id);
    const later = !seen || (reading.created_at ?? '') > (seen.created_at ?? '')
      || ((reading.created_at ?? '') === (seen.created_at ?? '') && (reading.id ?? '') > (seen.id ?? ''));
    if (later) newest.set(reading.file_id, reading);
  }
  const videoIds = new Set(files.filter(isVideo).map((f) => f.id));
  const failed = [...newest.values(), ...unfiled].filter((r) => r.status === 'failed' && !(r.file_id && videoIds.has(r.file_id)));
  if (!failed.length) return null;

  const reasons = failed.map((r) => reasonFromText(r.error));
  const retry = reasons.find((r) => kindOf(r) === 'retryable_failure');
  const reasonKey = retry ?? reasons[0];
  return { kind: kindOf(reasonKey), reasonKey };
}
