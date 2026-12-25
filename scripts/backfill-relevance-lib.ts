/**
 * The pure half of scripts/backfill-relevance.ts: flags, which reading row to
 * score, what text to send, when to fall back to an image, and how to print.
 * No database, no network — so it is unit-tested (tests/unit/backfill-relevance.test.ts).
 */
import type { Relevance } from '../src/lib/ai/relevance';

export interface BackfillOptions {
  /** `pending`: the review queue (default). `all`: the queue and approved records. */
  status: 'pending' | 'all';
  dryRun: boolean;
  /** At most this many Gemini calls; null = no limit. */
  limit: number | null;
  /** Pause between calls, to stay well inside the model's rate limits. */
  delayMs: number;
}

export const DEFAULT_DELAY_MS = 1200;

/** `--status=pending|all --dry-run --limit=N --delay-ms=N`; anything else is an error, never a guess. */
export function parseArgs(argv: string[]): BackfillOptions {
  const options: BackfillOptions = { status: 'pending', dryRun: false, limit: null, delayMs: DEFAULT_DELAY_MS };
  for (const arg of argv) {
    if (arg === '--dry-run') { options.dryRun = true; continue; }
    const [flag, value] = arg.split('=', 2);
    if (flag === '--status') {
      if (value !== 'pending' && value !== 'all') throw new Error(`--status must be "pending" or "all", not "${value ?? ''}"`);
      options.status = value;
    } else if (flag === '--limit') {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1) throw new Error(`--limit must be a whole number of at least 1, not "${value ?? ''}"`);
      options.limit = n;
    } else if (flag === '--delay-ms') {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 0 || n > 60_000) throw new Error(`--delay-ms must be a whole number from 0 to 60000, not "${value ?? ''}"`);
      options.delayMs = n;
    } else {
      throw new Error(`Unknown option "${arg}". Use --status=pending|all, --dry-run, --limit=N, --delay-ms=N.`);
    }
  }
  return options;
}

/** Item statuses each mode covers. Rejected and shadow-gallery records are never scored; binned ones are left out by the query. */
export function statusesFor(status: BackfillOptions['status']): string[] {
  return status === 'all' ? ['pending', 'accepted'] : ['pending'];
}

export interface FileRow { id: string; is_primary: boolean; position: number | null; mime_type: string; storage_path: string; preview_path: string | null; thumbnail_path?: string | null; byte_size: number | null }
export interface AnalysisRow {
  id: string; file_id: string | null; created_at: string; status: string; provider: string;
  summary: string | null; ocr_text: string | null; transcript: string | null; ai_relevance_score: number | null;
}
export interface ItemRow {
  id: string; title: string; description: string | null; contributor_description: string | null;
  source: string | null; provenance: string | null; keywords: string[] | null; contributor_keywords: string[] | null;
  item_files: FileRow[] | null; ai_analyses: AnalysisRow[] | null;
}

/** The record's primary file: the screens' own order (queries.ts orderedFiles). */
export function primaryFile(files: FileRow[] | null): FileRow | null {
  if (!files?.length) return null;
  return [...files].sort((a, b) => (a.is_primary !== b.is_primary ? (a.is_primary ? -1 : 1) : (a.position ?? 0) - (b.position ?? 0)))[0];
}

/**
 * The reading the /review screens show for this record — the newest of its
 * primary file, else the newest overall (queries.ts analysisFor) — so the
 * score lands exactly where reviewers will see it.
 */
export function shownAnalysis(item: Pick<ItemRow, 'item_files' | 'ai_analyses'>): AnalysisRow | null {
  const sorted = [...(item.ai_analyses ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const file = primaryFile(item.item_files);
  return (file && sorted.find((a) => a.file_id === file.id)) || sorted[0] || null;
}

/**
 * What to do with a record:
 * - `needs`: its shown reading finished, by the real model, with no score — score it;
 * - `scored`: it has one already (never overwritten);
 * - `no_reading`: no reading row at all — left alone (inserting a "succeeded" row would claim it was read);
 * - `unfinished`: queued or being read — the reading itself will score it;
 * - `failed`: the reading failed — its retry will score it;
 * - `simulated`: the labelled simulator's reading (provider `mock`) — left alone.
 */
export type Plan = 'needs' | 'scored' | 'no_reading' | 'unfinished' | 'failed' | 'simulated';
export function planFor(item: Pick<ItemRow, 'item_files' | 'ai_analyses'>): { plan: Plan; analysis: AnalysisRow | null } {
  const analysis = shownAnalysis(item);
  if (!analysis) return { plan: 'no_reading', analysis };
  if (analysis.ai_relevance_score !== null && analysis.ai_relevance_score !== undefined) return { plan: 'scored', analysis };
  if (analysis.provider === 'mock') return { plan: 'simulated', analysis };
  if (analysis.status === 'failed') return { plan: 'failed', analysis };
  if (analysis.status !== 'succeeded') return { plan: 'unfinished', analysis };
  return { plan: 'needs', analysis };
}

const clip = (value: string | null | undefined, max: number) => {
  const text = value?.replace(/\s+/g, ' ').trim();
  return text ? (text.length > max ? `${text.slice(0, max)}…` : text) : null;
};

/**
 * The record's own words and its reading's, labelled, bounded (≈ 6,000
 * characters), for the relevance question only. Nothing here is invented:
 * every line is a stored value.
 */
export function itemText(item: ItemRow, analysis: AnalysisRow | null): string {
  const keywords = [...new Set([...(item.keywords ?? []), ...(item.contributor_keywords ?? [])])].join(', ');
  const lines: [string, string | null][] = [
    ['Title', clip(item.title, 300)],
    ['Description', clip(item.description, 1500)],
    ["Contributor's description", clip(item.contributor_description, 1500)],
    ['Source', clip(item.source, 300)],
    ['Provenance', clip(item.provenance, 300)],
    ['Keywords', clip(keywords, 400)],
    ['AI summary', clip(analysis?.summary, 1200)],
    ['Text read from the file (OCR)', clip(analysis?.ocr_text, 1500)],
    ['Transcript', clip(analysis?.transcript, 1500)],
  ];
  return lines.filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`).join('\n');
}

/** Under this many characters of words (beyond the title), the model looks at a picture too. */
export const MIN_TEXT = 60;
export function needsImage(item: ItemRow, analysis: AnalysisRow | null): boolean {
  return itemText({ ...item, title: '' }, analysis).length < MIN_TEXT;
}

/** Images sent inline are capped so a backfill never uploads a master scan. */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

/** A small picture of the record, from Storage: its poster, then its preview rendition, then the original if it is a small image. */
export function imageFor(files: FileRow[] | null): { path: string; mimeType: string } | null {
  const file = primaryFile(files);
  if (!file) return null;
  const typeOf = (path: string) => (/\.webp$/i.test(path) ? 'image/webp' : /\.png$/i.test(path) ? 'image/png' : 'image/jpeg');
  if (file.thumbnail_path) return { path: file.thumbnail_path, mimeType: typeOf(file.thumbnail_path) };
  if (file.preview_path) return { path: file.preview_path, mimeType: typeOf(file.preview_path) };
  if (file.mime_type.startsWith('image/') && (file.byte_size ?? Infinity) <= MAX_IMAGE_BYTES) return { path: file.storage_path, mimeType: file.mime_type };
  return null;
}

/** `[3/42] <id> → 88 ACCEPT (Cochin) — Paradesi synagogue ketubah` */
export function progressLine(index: number, total: number, id: string, relevance: Relevance): string {
  const community = relevance.community === 'None' ? '' : ` (${relevance.community})`;
  return `[${index}/${total}] ${id} → ${relevance.score} ${relevance.decision}${community}${relevance.reason ? ` — ${relevance.reason}` : ''}`;
}

/** 2 s, 4 s, 8 s: short, so a transient 429/5xx clears without stalling the batch. */
export const backoffMs = (attempt: number) => 2000 * 2 ** attempt;
