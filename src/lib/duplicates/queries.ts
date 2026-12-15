import 'server-only';
import { createServerSupabase } from '@/lib/supabase/server';
import { readPages } from '@/lib/items/queries';
import { isMigrationMissing } from '@/lib/batches/errors';
import type { ItemFile, ItemStatus } from '@/lib/types';
import type { BackgroundSource } from '@/lib/ai/background';

/**
 * Reads for /review/duplicates (0046), as the expert: RLS (is_volunteer())
 * returns nothing to anyone else, whatever a page asked for.
 */

export interface EnrichmentForReview {
  id: string;
  status: 'queued_ai' | 'pending_review' | 'auto_dismissed' | 'merged' | 'rejected';
  source: 'standard' | 'archive_upload';
  new_text: string;
  ai_has_new_info: boolean | null;
  ai_whats_new: string[] | null;
  ai_merged_draft: string | null;
  ai_web_enriched_draft: string | null;
  ai_web_sources: BackgroundSource[] | null;
  created_at: string;
  existing: {
    id: string;
    title: string;
    status: ItemStatus;
    description: string | null;
    contributor_description: string | null;
    uploaded_by: string | null;
    reviewed_by: string | null;
    deleted_at: string | null;
    item_files: ItemFile[];
  };
}

const COLUMNS = 'id, status, source, new_text, ai_has_new_info, ai_whats_new, ai_merged_draft, ai_web_enriched_draft, ai_web_sources, created_at, '
  + 'existing:items!existing_item_id(id, title, status, description, contributor_description, uploaded_by, reviewed_by, deleted_at, item_files(*))';

/** Waiting for an expert, oldest first. Null before 0046 is applied. */
export async function listEnrichmentsForReview(): Promise<EnrichmentForReview[] | null> {
  const db = await createServerSupabase();
  try {
    const rows = await readPages((from, to) => db.from('duplicate_enrichments').select(COLUMNS)
      .eq('status', 'pending_review').order('created_at', { ascending: true }).order('id').range(from, to));
    return (rows as unknown as EnrichmentForReview[]).filter((row) => row.existing && !row.existing.deleted_at);
  } catch (error) {
    if (isMigrationMissing(error)) return null;
    throw error;
  }
}

export async function getEnrichment(id: string): Promise<EnrichmentForReview | null> {
  const db = await createServerSupabase();
  const { data, error } = await db.from('duplicate_enrichments').select(COLUMNS).eq('id', id).maybeSingle();
  if (error) throw error;
  return (data as unknown as EnrichmentForReview | null) ?? null;
}

async function countWhere(status: 'pending_review' | 'queued_ai'): Promise<number> {
  const db = await createServerSupabase();
  const { count, error } = await db.from('duplicate_enrichments').select('id', { count: 'exact', head: true }).eq('status', status);
  if (error) return 0;
  return count ?? 0;
}

/** For the Archive menu's badge and the /review banner. 0 for anyone RLS refuses, and before 0046. */
export const countPendingEnrichments = () => countWhere('pending_review');
export const countQueuedEnrichmentsForReview = () => countWhere('queued_ai');
