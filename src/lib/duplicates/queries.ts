import 'server-only';
import { createServerSupabase } from '@/lib/supabase/server';
import { readPages } from '@/lib/items/queries';
import { isMigrationMissing } from '@/lib/batches/errors';
import type { ItemFile, ItemStatus } from '@/lib/types';
import type { BackgroundSource } from '@/lib/ai/background';
import { liveFilePairs, type FilePair, type PairRecord, type StoredPair } from '@/lib/duplicates/file-pairs';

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

/* ── Identical files (24.12.2026): item_duplicates pairs, with or without text ── */

export type FilePairRecord = PairRecord & {
  uploaded_by: string | null;
  reviewed_by: string | null;
  item_files: ItemFile[];
};

const PAIR_ITEM_COLUMNS = 'id, title, status, created_at, deleted_at, description, contributor_description, uploaded_by, reviewed_by, item_files(*)';

/**
 * Every open identical-file pair whose two records are live (see
 * src/lib/duplicates/file-pairs.ts), as the expert: RLS lets only content
 * experts and administrators read item_duplicates, and returns nothing to
 * anyone else. The /review cards ask only about the records they show.
 */
export async function listFilePairs(options: { itemIds?: string[] } = {}): Promise<FilePair<FilePairRecord>[]> {
  const db = await createServerSupabase();
  const pairs: StoredPair[] = [];
  if (options.itemIds) {
    // The cards' badge is a hint: if the lookup fails, the queue shows without it.
    try {
      const ids = [...new Set(options.itemIds)];
      for (let i = 0; i < ids.length; i += 100) {
        const chunk = ids.slice(i, i + 100).join(',');
        const { data, error } = await db.from('item_duplicates').select('id, item_id, other_item_id, reason')
          .is('resolved_at', null).eq('reason', 'same_content').or(`item_id.in.(${chunk}),other_item_id.in.(${chunk})`);
        if (error) return [];
        pairs.push(...((data ?? []) as StoredPair[]));
      }
    } catch {
      return [];
    }
  } else {
    try {
      pairs.push(...(await readPages((from, to) => db.from('item_duplicates').select('id, item_id, other_item_id, reason')
        .is('resolved_at', null).eq('reason', 'same_content').order('created_at', { ascending: true }).order('id').range(from, to))) as StoredPair[]);
    } catch {
      return [];
    }
  }
  if (!pairs.length) return [];
  const unique = [...new Map(pairs.map((pair) => [pair.id, pair])).values()];
  const recordIds = [...new Set(unique.flatMap((pair) => [pair.item_id, pair.other_item_id]))];
  const records: FilePairRecord[] = [];
  for (let i = 0; i < recordIds.length; i += 100) {
    const { data, error } = await db.from('items').select(PAIR_ITEM_COLUMNS).in('id', recordIds.slice(i, i + 100));
    if (error) throw error;
    records.push(...((data ?? []) as unknown as FilePairRecord[]));
  }
  return liveFilePairs(unique, records);
}
