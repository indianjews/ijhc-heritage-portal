import 'server-only';
import { createArchiveBatch } from '@/lib/batches/mutations';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { driveApiKey, driveLister } from './client';
import type { ImportSettings } from './settings';
import { parseDriveFolderUrl } from './url';
import { DriveAccessError, planDriveImport, walkDriveFolder, type ImportPlan } from './walk';

/**
 * Steps 1 and 2 of a Drive import: inspect a folder, then queue it.
 * Callers (the routes) have already checked the person is an expert or an
 * administrator; the writes here are the service role's, like the archive
 * upload's batch creation.
 */

export class DriveNotConfigured extends Error { constructor() { super('GOOGLE_DRIVE_API_KEY is not set'); } }
export class InvalidDriveLink extends Error { constructor() { super('Not a Google Drive folder link'); } }

/** Walks the folder the link names and plans the import. Never fetches the link itself. */
export async function inspectDriveFolder(link: string, fetchImpl: typeof fetch = fetch): Promise<ImportPlan & { folderId: string }> {
  const apiKey = driveApiKey();
  if (!apiKey) throw new DriveNotConfigured();
  const folderId = parseDriveFolderUrl(link);
  if (!folderId) throw new InvalidDriveLink();
  const plan = planDriveImport(await walkDriveFolder(folderId, driveLister(apiKey, fetchImpl)));
  return { ...plan, folderId };
}

/** The rows the worker will import: one per Drive file, grouped by item. */
export function queueRows(batchId: string, plan: ImportPlan) {
  return plan.items.flatMap((item) => [
    ...item.media.map((file, position) => ({
      batch_id: batchId, item_key: item.key, item_name: item.name, role: 'media', position,
      drive_file_id: file.id, folder_path: file.folderPath, file_name: file.name, mime_type: file.type,
      size_bytes: file.sizeBytes, md5_checksum: file.md5,
    })),
    ...(item.text ? [{
      batch_id: batchId, item_key: item.key, item_name: item.name, role: 'text', position: 0,
      drive_file_id: item.text.id, folder_path: item.text.folderPath, file_name: item.text.name, mime_type: 'text/plain',
      size_bytes: item.text.sizeBytes, md5_checksum: item.text.md5,
    }] : []),
  ]);
}

/**
 * Creates the batch (source 'google_drive', its skipped list and settings) and
 * queues every importable file as `pending`. Returns at once: the worker does
 * the copying, so the expert can close the page.
 */
export async function startDriveImport(plan: ImportPlan, settings: ImportSettings, createdBy: string, attributedUserId: string | null = null): Promise<{ batchId: string; queued: number }> {
  const batch = await createArchiveBatch({ name: plan.rootName.slice(0, 200) || 'Google Drive', createdBy, source: 'google_drive', attributedUserId });
  const admin = createAdminSupabase();
  const { error: batchError } = await admin.from('archive_batches')
    .update({ skipped_files: plan.skipped, import_settings: settings })
    .eq('id', batch.id);
  if (batchError) throw batchError;
  const rows = queueRows(batch.id, plan);
  for (let at = 0; at < rows.length; at += 500) {
    const { error } = await admin.from('gdrive_import_items').insert(rows.slice(at, at + 500));
    if (error) throw error;
  }
  return { batchId: batch.id, queued: rows.length };
}

export { DriveAccessError };
