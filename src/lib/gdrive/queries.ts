import 'server-only';
import { createServerSupabase } from '@/lib/supabase/server';
import { readPages } from '@/lib/items/queries';
import type { SkippedFile } from './walk';

/** Reads for the Drive import, on the expert's own session: RLS (is_volunteer(), 0044/0050) decides. */

export interface DriveReportRow { path: string; fileName: string; reasonKey: string }

/** Files left out at inspection, then files that failed to import. Null when the batch is not visible. */
export async function readDriveReport(batchId: string): Promise<{ name: string; rows: DriveReportRow[] } | null> {
  const db = await createServerSupabase();
  const { data: batch, error } = await db.from('archive_batches').select('id, name, skipped_files').eq('id', batchId).maybeSingle();
  if (error) throw error;
  if (!batch) return null;
  const failed = await readPages((from, to) => db.from('gdrive_import_items')
    .select('folder_path, file_name, error_reason').eq('batch_id', batchId).eq('status', 'failed')
    .order('folder_path').order('file_name').range(from, to));
  return {
    name: batch.name as string,
    rows: [
      ...((batch.skipped_files ?? []) as SkippedFile[]).map((s) => ({ path: s.path, fileName: s.fileName, reasonKey: s.reasonKey })),
      ...failed.map((f) => ({ path: f.folder_path as string, fileName: f.file_name as string, reasonKey: (f.error_reason as string) || 'drive_temporary' })),
    ],
  };
}
