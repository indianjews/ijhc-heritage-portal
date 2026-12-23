import 'server-only';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { createServerSupabase } from '@/lib/supabase/server';

/**
 * Writes to archive batches (0044).
 *
 * Creating one is the upload route's, as the service role: a pending account
 * with an archive-upload window may upload, and must not be able to read or
 * change batches, so it is given no grant at all. Changing one is the
 * expert's own session, so RLS (`archive_batches_expert_update`, is_volunteer())
 * and the column grants decide as well as the route.
 */

export async function createArchiveBatch(input: { name: string; createdBy: string; source?: 'browser' | 'google_drive'; attributedUserId?: string | null }): Promise<{ id: string; name: string }> {
  const { data, error } = await createAdminSupabase()
    .from('archive_batches')
    .insert({ name: input.name, created_by: input.createdBy, source: input.source ?? 'browser', ...(input.attributedUserId ? { attributed_user_id: input.attributedUserId } : {}) })
    .select('id, name')
    .single();
  if (error) throw error;
  return data as { id: string; name: string };
}

/**
 * The caller's own batch, with the account it is attributed to (0052), or null
 * when the batch is not theirs: items may only join their own batch, and they
 * take its attribution from here — never from the request body.
 */
export async function ownArchiveBatch(batchId: string, profileId: string): Promise<{ id: string; attributedUserId: string | null } | null> {
  const { data, error } = await createAdminSupabase()
    .from('archive_batches')
    .select('id, attributed_user_id')
    .eq('id', batchId)
    .eq('created_by', profileId)
    .maybeSingle();
  if (error) throw error;
  return data ? { id: data.id as string, attributedUserId: (data.attributed_user_id as string | null) ?? null } : null;
}

/** True when the batch exists and was created by this person: items may only join their own batch. */
export async function ownsArchiveBatch(batchId: string, profileId: string): Promise<boolean> {
  const { data, error } = await createAdminSupabase()
    .from('archive_batches')
    .select('id')
    .eq('id', batchId)
    .eq('created_by', profileId)
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export interface BatchChanges {
  name?: string;
  is_paused?: boolean;
  active_from_hour?: number | null;
  active_until_hour?: number | null;
}

/** An expert's change, as the expert. Returns false when RLS or a missing row left nothing to update. */
export async function updateArchiveBatch(id: string, changes: BatchChanges): Promise<boolean> {
  const { data, error } = await (await createServerSupabase())
    .from('archive_batches')
    .update(changes)
    .eq('id', id)
    .select('id');
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** Stamped by the cron on every batch a run read from. */
export async function markBatchesProcessed(ids: string[], at: Date = new Date()): Promise<void> {
  if (!ids.length) return;
  const { error } = await createAdminSupabase()
    .from('archive_batches')
    .update({ last_processed_at: at.toISOString() })
    .in('id', ids);
  if (error) throw error;
}

export interface CancelResult {
  /** Unpublished items deleted, with their files, readings and folder paths. */
  deleted: number;
  /** Published items kept, detached from the batch. */
  kept: number;
  /** Storage objects that could not be removed (logged; the records are gone either way). */
  storageLeft: number;
}

/**
 * Cancels an archive batch (0045), as the administrator: the database
 * function checks is_admin() itself, deletes the batch's unpublished items
 * and the batch, and returns the storage paths, which are removed here.
 * Records first, files second: a failure leaves an orphaned file, never a
 * record pointing at a file that is gone. Null when there is no such batch.
 */
export async function cancelArchiveBatch(id: string): Promise<CancelResult | null> {
  const { data, error } = await (await createServerSupabase()).rpc('cancel_archive_batch', { p_batch_id: id });
  if (error) throw error;
  if (!data) return null;
  const result = data as { deleted: number; kept: number; paths: string[] | null };
  const paths = [...new Set((result.paths ?? []).filter(Boolean))];
  let storageLeft = 0;
  const storage = createAdminSupabase().storage.from('heritage');
  for (let at = 0; at < paths.length; at += 100) {
    const chunk = paths.slice(at, at + 100);
    const { error: removeError } = await storage.remove(chunk);
    if (removeError) {
      storageLeft += chunk.length;
      console.error('[batches] storage objects not removed after cancel', removeError.message);
    }
  }
  return { deleted: Number(result.deleted ?? 0), kept: Number(result.kept ?? 0), storageLeft };
}

/**
 * Sends a batch's failed readings back to the queue (0049) — one item's, or
 * all of them — as the expert: the database function checks is_volunteer().
 * Returns how many readings were requeued.
 */
export async function requeueFailedReadings(batchId: string, itemId: string | null): Promise<number> {
  const { data, error } = await (await createServerSupabase()).rpc('requeue_failed_readings', { p_batch: batchId, p_item: itemId });
  if (error) throw error;
  return Number(data ?? 0);
}
