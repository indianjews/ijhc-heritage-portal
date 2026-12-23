import 'server-only';
import { buildStoragePath } from '@/lib/files/paths';
import { MAX_FILE_BYTES } from '@/lib/files/validate';
import { createItem } from '@/lib/items/mutations';
import { deriveTitle, isVideo } from '@/lib/items/bulk-upload';
import { recordDuplicateText } from '@/lib/duplicates/record';
import { describeThrown, problemCode } from '@/lib/problems/code';
import { recordProblem } from '@/lib/problems/record';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { sanitizeFolderPath } from '@/lib/upload/batch-schedule';
import { MAX_SIDECAR_CHARS, sidecarText } from '@/lib/upload/archive-pairing';
import { AllFilesDuplicate } from '@/lib/upload/duplicates';
import { driveApiKey, driveDownload } from './client';
import type { ImportSettings } from './settings';
import { FileTooLarge, streamToStorage } from './storage';
import { MAX_SIDECAR_BYTES } from './walk';
import { isMigrationMissing } from '@/lib/batches/errors';

/**
 * Step 3 of a Drive import: /api/cron/process-gdrive-import, called by a
 * Supabase pg_cron job. One archive item (a group of rows with the same
 * item_key) at a time:
 *
 *   claim the group's pending rows (a lease, so overlapping runs never take
 *   the same item) → stream each page from Drive into Storage → read the .txt
 *   → createItem, exactly as /api/items/archive-upload does: status pending,
 *   images and PDFs `queued` for the background AI reading, videos not read,
 *   duplicates left out on their stored bytes.
 *
 * Failures:
 *   403 / 404 from Drive   the file was unshared or deleted: that file fails
 *                          for good (gdrive.reason.drive_unavailable), the
 *                          rest of the item is still imported.
 *   too large              fails for good (too_large).
 *   anything else          (5xx, network, Storage) the whole item goes back to
 *                          `pending`, up to MAX_IMPORT_ATTEMPTS, then fails
 *                          (drive_temporary). Copies already made are removed.
 * Each failure leaves its detail in `problems`; the row keeps a reason key only.
 */

export const MAX_IMPORT_ATTEMPTS = 3;
export const IMPORT_SOFT_LIMIT_MS = 220_000;
/** A claim older than this was abandoned by a run that died: the rows are taken again. */
export const IMPORT_LEASE_MS = 15 * 60_000;
export const IMPORT_ITEMS_PER_RUN = 25;

type Row = {
  id: string; batch_id: string; item_key: string; item_name: string; role: 'media' | 'text'; position: number;
  drive_file_id: string; folder_path: string; file_name: string; mime_type: string; size_bytes: number | null; attempts: number;
};

class PermanentFileError extends Error {
  constructor(readonly reason: 'drive_unavailable' | 'too_large') { super(reason); }
}
class TransientFileError extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}

export interface ImportRunResult {
  items: number;
  created: number;
  duplicates: number;
  failedFiles: number;
  retried: number;
  remaining: number;
  stopReason: 'done' | 'time_budget_reached' | 'per_run_limit' | 'not_configured';
  elapsedMs: number;
  /** Staging drafts (0051): Drive files snapshotted into staging/ this run. */
  staging: { copied: number; failed: number; retried: number; remaining: number };
}

async function download(apiKey: string, row: Row, fetchImpl: typeof fetch): Promise<Response> {
  let response: Response;
  try {
    response = await driveDownload(apiKey, row.drive_file_id, fetchImpl, AbortSignal.timeout(120_000));
  } catch (error) {
    throw new TransientFileError(`Drive download failed: ${describeThrown(error).message}`);
  }
  if (response.status === 403 || response.status === 404 || response.status === 401) throw new PermanentFileError('drive_unavailable');
  if (!response.ok || !response.body) throw new TransientFileError(`Google Drive answered ${response.status}`, response.status);
  const length = Number(response.headers.get('content-length'));
  if (Number.isFinite(length) && length > 0 && length > MAX_FILE_BYTES) throw new PermanentFileError('too_large');
  return response;
}

async function readText(response: Response): Promise<string> {
  const reader = response.body!.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_SIDECAR_BYTES) { await reader.cancel(); throw new PermanentFileError('too_large'); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.byteLength; }
  return sidecarText(new TextDecoder('utf-8').decode(bytes)).slice(0, MAX_SIDECAR_CHARS);
}

export async function processDriveImports(options: {
  fetchImpl?: typeof fetch;
  now?: () => number;
  softLimitMs?: number;
  perRun?: number;
} = {}): Promise<ImportRunResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const started = now();
  const softLimit = options.softLimitMs ?? IMPORT_SOFT_LIMIT_MS;
  const perRun = options.perRun ?? IMPORT_ITEMS_PER_RUN;
  const result: ImportRunResult = {
    items: 0, created: 0, duplicates: 0, failedFiles: 0, retried: 0, remaining: 0, stopReason: 'done', elapsedMs: 0,
    staging: { copied: 0, failed: 0, retried: 0, remaining: 0 },
  };
  const admin = createAdminSupabase();
  const finish = async (reason: ImportRunResult['stopReason']) => {
    const { count } = await admin.from('gdrive_import_items').select('id', { count: 'exact', head: true }).in('status', ['pending', 'processing']);
    // Before 0051 there is no staging table: the count simply stays 0.
    const staged = await admin.from('staging_files').select('id', { count: 'exact', head: true }).in('copy_status', ['pending', 'processing']);
    const stagingRemaining = staged.error ? 0 : staged.count ?? 0;
    return { ...result, remaining: count ?? 0, staging: { ...result.staging, remaining: stagingRemaining }, stopReason: reason, elapsedMs: now() - started };
  };

  const apiKey = driveApiKey();
  if (!apiKey) return finish('not_configured');

  // Rows a dead run left `processing` go back to the queue.
  await admin.from('gdrive_import_items').update({ status: 'pending', claimed_at: null })
    .eq('status', 'processing').lt('claimed_at', new Date(now() - IMPORT_LEASE_MS).toISOString());

  const settingsCache = new Map<string, { settings: ImportSettings; createdBy: string | null; attributedUserId: string | null }>();
  const tried = new Set<string>();

  for (;;) {
    if (now() - started >= softLimit) return finish('time_budget_reached');
    if (result.items >= perRun) return finish('per_run_limit');

    // The oldest pending item not yet tried in this run: an item sent back
    // after a temporary failure waits for the next run, so one run cannot
    // spend all its attempts within seconds.
    const { data: next, error: nextError } = await admin.from('gdrive_import_items')
      .select('batch_id, item_key').eq('status', 'pending').order('created_at').order('id').limit(500);
    if (nextError) throw nextError;
    const candidate = ((next ?? []) as { batch_id: string; item_key: string }[]).find((r) => !tried.has(`${r.batch_id}\n${r.item_key}`));
    if (!candidate) break;
    const { batch_id: batchId, item_key: itemKey } = candidate;
    tried.add(`${batchId}\n${itemKey}`);

    const claimedAt = new Date(now()).toISOString();
    const { data: claimed, error: claimError } = await admin.from('gdrive_import_items')
      .update({ status: 'processing', claimed_at: claimedAt, updated_at: claimedAt })
      .eq('batch_id', batchId).eq('item_key', itemKey).eq('status', 'pending')
      .select('id, batch_id, item_key, item_name, role, position, drive_file_id, folder_path, file_name, mime_type, size_bytes, attempts');
    if (claimError) throw claimError;
    const rows = (claimed ?? []) as Row[];
    if (!rows.length) continue; // another run took it
    result.items += 1;

    let batch = settingsCache.get(batchId);
    if (!batch) {
      // `*`: works before and after 0052 (attributed_user_id), so an import never stops on a missing column.
      const { data, error } = await admin.from('archive_batches').select('*').eq('id', batchId).maybeSingle();
      if (error) throw error;
      batch = {
        settings: (data?.import_settings ?? null) as ImportSettings, createdBy: (data?.created_by as string | null) ?? null,
        // Read when the item is made, so an attribution changed while the import runs still applies.
        attributedUserId: (data?.attributed_user_id as string | null) ?? null,
      };
      settingsCache.set(batchId, batch);
    }
    await importGroup(rows, batch, { admin, apiKey, fetchImpl, result, now });
  }

  // Then the staging drafts' Drive snapshots (0051), one file at a time, on the
  // same time and per-run budget, so no second pg_cron job is needed. Archive
  // imports go first and behave exactly as before.
  try {
    await admin.from('staging_files').update({ copy_status: 'pending' })
      .eq('copy_status', 'processing').lt('last_attempt_at', new Date(now() - IMPORT_LEASE_MS).toISOString());
    const stagingTried = new Set<string>();
    for (;;) {
      if (now() - started >= softLimit) return finish('time_budget_reached');
      if (result.items >= perRun) return finish('per_run_limit');
      const { data: next, error: nextError } = await admin.from('staging_files')
        .select('id, drive_file_id').eq('copy_status', 'pending').order('created_at').order('id').limit(500);
      if (nextError) throw nextError;
      const candidate = ((next ?? []) as { id: string; drive_file_id: string | null }[]).find((r) => r.drive_file_id && !stagingTried.has(r.id));
      if (!candidate) return finish('done');
      stagingTried.add(candidate.id);
      const { data: claimed, error: claimError } = await admin.from('staging_files')
        .update({ copy_status: 'processing', last_attempt_at: new Date(now()).toISOString() })
        .eq('id', candidate.id).eq('copy_status', 'pending')
        .select('id, draft_id, item_id, role, drive_file_id, storage_path, mime_type, original_file_name, original_folder_path, copy_attempts');
      if (claimError) throw claimError;
      const row = (claimed ?? [])[0] as StagingRow | undefined;
      if (!row) continue;
      result.items += 1;
      await copyStagingFile(row, { admin, apiKey, fetchImpl, result });
    }
  } catch (error) {
    if (isMigrationMissing(error)) return finish('done');
    throw error;
  }
}

type StagingRow = {
  id: string; draft_id: string; item_id: string; role: 'media' | 'text'; drive_file_id: string; storage_path: string | null;
  mime_type: string; original_file_name: string; original_folder_path: string; copy_attempts: number;
};

/**
 * One Drive file of a staging draft into staging/{draft}/… (a page), or into
 * its item's note when the note is still empty (a .txt; nothing is stored).
 * 403/404 and too large fail for good; anything else goes back to pending,
 * 3 attempts in all, once per run.
 */
async function copyStagingFile(
  row: StagingRow,
  ctx: { admin: ReturnType<typeof createAdminSupabase>; apiKey: string; fetchImpl: typeof fetch; result: ImportRunResult },
) {
  const { admin, apiKey, fetchImpl, result } = ctx;
  const asRow = { drive_file_id: row.drive_file_id } as Row;
  try {
    const response = await download(apiKey, asRow, fetchImpl);
    if (row.role === 'text') {
      const text = await readText(response);
      if (text) {
        await admin.from('staging_items').update({ note_text: text })
          .eq('id', row.item_id).or('note_text.is.null,note_text.eq.');
      }
    } else {
      await streamToStorage(row.storage_path!, response.body!, row.mime_type, fetchImpl, MAX_FILE_BYTES, true);
    }
    await admin.from('staging_files').update({ copy_status: 'ready', copy_error: null }).eq('id', row.id);
    result.staging.copied += 1;
  } catch (error) {
    const permanent = error instanceof PermanentFileError ? error.reason : error instanceof FileTooLarge ? 'too_large' : null;
    const attempts = row.copy_attempts + 1;
    const giveUp = permanent !== null || attempts >= MAX_IMPORT_ATTEMPTS;
    const described = describeThrown(error);
    await recordProblem({
      code: problemCode(), source: 'server', place: giveUp ? 'staging copy' : 'staging copy (will retry)', path: '/archive-upload',
      message: permanent ? `Drive file ${row.drive_file_id} could not be staged: ${permanent}` : described.message,
      detail: `${row.original_folder_path}/${row.original_file_name}`,
    });
    await admin.from('staging_files').update(giveUp
      ? { copy_status: 'failed', copy_attempts: permanent ? row.copy_attempts : attempts, copy_error: permanent ?? 'drive_temporary' }
      : { copy_status: 'pending', copy_attempts: attempts }).eq('id', row.id);
    if (giveUp) result.staging.failed += 1;
    else result.staging.retried += 1;
  }
}

async function importGroup(
  rows: Row[],
  batch: { settings: ImportSettings; createdBy: string | null; attributedUserId: string | null },
  ctx: { admin: ReturnType<typeof createAdminSupabase>; apiKey: string; fetchImpl: typeof fetch; result: ImportRunResult; now: () => number },
) {
  const { admin, apiKey, fetchImpl, result } = ctx;
  const stamp = () => new Date(ctx.now()).toISOString();
  const media = rows.filter((r) => r.role === 'media').sort((a, b) => a.position - b.position);
  const text = rows.find((r) => r.role === 'text') ?? null;
  const stored: { row: Row; path: string }[] = [];
  const failed = new Map<string, 'drive_unavailable' | 'too_large'>();
  let description: string | null = null;

  const fail = (row: Row, reason: string) =>
    admin.from('gdrive_import_items').update({ status: 'failed', error_reason: reason, claimed_at: null, updated_at: stamp() }).eq('id', row.id);

  try {
    for (const row of media) {
      try {
        const response = await download(apiKey, row, fetchImpl);
        const path = buildStoragePath(row.file_name);
        await streamToStorage(path, response.body!, row.mime_type, fetchImpl);
        stored.push({ row, path });
      } catch (error) {
        if (error instanceof PermanentFileError) failed.set(row.id, error.reason);
        else if (error instanceof FileTooLarge) failed.set(row.id, 'too_large');
        else throw error;
      }
    }
    if (text) {
      try {
        description = await readText(await download(apiKey, text, fetchImpl));
      } catch (error) {
        if (error instanceof PermanentFileError) failed.set(text.id, error.reason);
        else throw error;
      }
    }

    for (const row of rows) {
      const reason = failed.get(row.id);
      if (!reason) continue;
      await fail(row, reason);
      result.failedFiles += 1;
      await recordProblem({
        code: problemCode(), source: 'server', place: 'drive import', path: `/review/upload-status`,
        message: `Drive file ${row.drive_file_id} could not be imported: ${reason}`, detail: `${row.folder_path}/${row.file_name}`,
      });
    }
    if (!stored.length) {
      // No page came through: the item cannot be made. A .txt that did is kept as failed too.
      if (text && !failed.has(text.id)) { await fail(text, 'drive_unavailable'); result.failedFiles += 1; }
      return;
    }

    const first = stored[0].row;
    const s = batch.settings;
    try {
      const item = await createItem({
        uploadedBy: batch.createdBy,
        attributedUserId: batch.attributedUserId,
        contributorLanguage: s?.language ?? null,
        title: deriveTitle({ fileNames: [first.item_name] }),
        source: null,
        sourceUrl: null,
        contributorEmail: null,
        contributorFullName: null,
        consentVersion: s?.consentVersion ?? 'drive-import',
        contributorDescription: description,
        contributorKeywords: [],
        contributorFields: [],
        collectorName: s?.collectorName ?? null,
        collectorCreditRequired: s?.collectorCreditRequired ?? false,
        period: s?.period ?? null,
        archiveBatchId: first.batch_id,
        folderPath: sanitizeFolderPath(first.folder_path),
        skipDuplicateFiles: true,
        files: stored.map(({ row, path }) => ({
          storagePath: path, fileName: row.file_name, mimeType: row.mime_type, byteSize: row.size_bytes ?? 0,
          width: null, height: null, durationMs: null, previewPath: null, analysis: null, analysisError: null,
          analysisQueued: !isVideo(row.mime_type), noAnalysis: isVideo(row.mime_type),
        })),
      });
      const done = rows.filter((r) => !failed.has(r.id)).map((r) => r.id);
      await admin.from('gdrive_import_items').update({ status: 'imported', result: 'created', item_id: item.id, claimed_at: null, updated_at: stamp() }).in('id', done);
      result.created += 1;
    } catch (error) {
      if (!(error instanceof AllFilesDuplicate)) throw error;
      // Every page is already in the archive (createItem removed the copies):
      // its text goes through the three stages, as on /archive-upload.
      await recordDuplicateText({ checksums: error.checksums, text: description, source: 'archive_upload', batchId: first.batch_id, submittedBy: batch.createdBy })
        .catch((cause) => console.error('[drive-import] duplicate text not recorded', cause));
      const done = rows.filter((r) => !failed.has(r.id)).map((r) => r.id);
      await admin.from('gdrive_import_items').update({ status: 'imported', result: 'duplicate', claimed_at: null, updated_at: stamp() }).in('id', done);
      result.duplicates += 1;
    }
  } catch (error) {
    // Transient: nothing of this item is kept, and it is tried again (bounded).
    if (stored.length) await admin.storage.from('heritage').remove(stored.map((s) => s.path)).catch(() => undefined);
    const code = problemCode();
    const described = describeThrown(error);
    const attempts = Math.max(...rows.map((r) => r.attempts)) + 1;
    const giveUp = attempts >= MAX_IMPORT_ATTEMPTS;
    await recordProblem({
      code, source: 'server', place: giveUp ? 'drive import' : 'drive import (will retry)', path: '/review/upload-status',
      message: described.message, detail: described.detail,
    });
    const open = rows.filter((r) => !failed.has(r.id)).map((r) => r.id);
    await admin.from('gdrive_import_items').update(giveUp
      ? { status: 'failed', attempts, error_reason: 'drive_temporary', claimed_at: null, updated_at: stamp() }
      : { status: 'pending', attempts, claimed_at: null, updated_at: stamp() }).in('id', open);
    if (giveUp) result.failedFiles += open.length;
    else result.retried += 1;
  }
}
