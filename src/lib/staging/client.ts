/**
 * The browser's side of /api/staging/drafts/*: response shapes and small
 * fetch helpers. Client-safe (no secrets, no server modules).
 */
import type { SkippedFile } from '@/lib/gdrive/walk';
import type { DraftMetadata } from './schema';
import type { Effective, StagingFile, StagingFolder, StagingItem, TreeOperation } from './tree';

export type DraftStatus = 'draft' | 'publishing' | 'published' | 'failed';
export type DraftSource = 'browser' | 'google_drive';

export interface DraftSummary {
  id: string; title: string; source: DraftSource; status: DraftStatus; version: number;
  folders: number; items: number; copies: { ready: number; pending: number; failed: number };
  createdBy: { id: string | null; name: string | null }; updatedBy: { id: string | null; name: string | null };
  updatedAt: string; driveSkippedCount: number;
}

export interface DraftRecord {
  id: string; title: string; source: DraftSource; status: DraftStatus; version: number;
  metadata: DraftMetadata; drive_folder_id: string | null; drive_skipped: SkippedFile[];
  published_batch_id: string | null; attributed_user_id?: string | null; created_by: string | null; updated_by: string | null;
  created_at: string; updated_at: string;
}

export interface DraftPayload {
  draft: DraftRecord;
  folders: StagingFolder[];
  items: StagingItem[];
  files: StagingFile[];
  effective: Record<string, Effective>;
  /** The donor the draft is uploaded for (0052), with a name to show. */
  attribution?: { id: string; name: string | null; email: string } | null;
  vocabulary: { categories: string[]; terms: { id: string; term: string; variants: string[]; labels?: Partial<Record<string, string>> }[] };
}

export interface ConflictInfo {
  version: number; status: DraftStatus; updatedAt: string;
  updatedBy: { id: string | null; name: string | null };
}

export type ApiAnswer<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; code: string; message: string; current?: ConflictInfo; detail?: unknown; skipped?: SkippedFile[]; problems?: unknown };

/** One JSON call; never throws for an HTTP error, only for a broken network. */
export async function call<T>(url: string, init?: RequestInit): Promise<ApiAnswer<T>> {
  const response = await fetch(url, init && init.body !== undefined ? { ...init, headers: { 'Content-Type': 'application/json', ...init.headers } } : init);
  const body = await response.json().catch(() => null);
  if (body?.ok) return { ok: true, status: response.status, data: body.data as T };
  return {
    ok: false, status: response.status, code: body?.error?.code ?? 'unknown', message: body?.error?.message ?? '',
    current: body?.current, detail: body?.detail, skipped: body?.skipped, problems: body?.problems,
  };
}

export const draftUrl = (id: string) => `/api/staging/drafts/${id}`;
export const workbenchUrl = (id: string) => `/archive-upload/workbench/${id}`;
/** Every draft, for experts and administrators ("Draft uploads"). */
export const DRAFTS_PAGE = '/archive-upload/drafts';
/** A permitted uploader's own drafts, in My Space. */
export const MY_DRAFTS = '/my-space#my-drafts';

export function saveDraftRequest(id: string, body: { expectedVersion: number; title?: string; metadata?: DraftMetadata; attributedUserId?: string | null; operations: TreeOperation[] }) {
  return call<{ version: number }>(draftUrl(id), { method: 'PATCH', body: JSON.stringify(body) });
}

export function publishRequest(id: string, expectedVersion: number) {
  return call<{ status: DraftStatus; batchId: string | null; done: number; failed: number; remaining: number }>(
    `${draftUrl(id)}/publish`, { method: 'POST', body: JSON.stringify({ expectedVersion }) },
  );
}

/** Runs `tasks` with at most `limit` at once; resolves when all have settled. */
export async function withConcurrency<T>(items: T[], limit: number, task: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      await task(items[index], index);
    }
  });
  await Promise.all(workers);
}

/** Merges consecutive edits of the same node into one, so typing does not grow the save without end. */
export function coalesce(operations: TreeOperation[], next: TreeOperation): TreeOperation[] {
  const last = operations[operations.length - 1];
  if (last && (next.op === 'updateFolder' || next.op === 'updateItem') && last.op === next.op && last.id === next.id) {
    return [...operations.slice(0, -1), { ...last, ...next } as TreeOperation];
  }
  return [...operations, next];
}
