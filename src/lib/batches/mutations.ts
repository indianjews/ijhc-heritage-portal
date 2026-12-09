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

export async function createArchiveBatch(input: { name: string; createdBy: string; source?: 'browser' | 'google_drive' }): Promise<{ id: string; name: string }> {
  const { data, error } = await createAdminSupabase()
    .from('archive_batches')
    .insert({ name: input.name, created_by: input.createdBy, source: input.source ?? 'browser' })
    .select('id, name')
    .single();
  if (error) throw error;
  return data as { id: string; name: string };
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
