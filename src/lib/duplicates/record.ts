import 'server-only';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { duplicateStage, normalizeText, normalizedTextHash } from '@/lib/text/normalize';
import { findArchivedMatches } from '@/lib/upload/duplicates';

/**
 * A known file arrived again, with whatever text came with it (0046).
 * Decides the stage for every record the files belong to and keeps the text
 * where it is new. No Storage write, no record, no AI call happens here:
 * at most one `duplicate_enrichments` row per record — `queued_ai` from the
 * archive upload (the background check reads it), `pending_review` from an
 * expert's standard upload (they review it themselves).
 *
 * Service role: a pending account's archive upload may record a text it can
 * never read back.
 */
export type DuplicateOutcome = 'not_duplicate' | 'no_text' | 'identical' | 'enrichment';

export interface DuplicateTextResult {
  outcome: DuplicateOutcome;
  /** The records the files belong to. Shown to experts only, never to a pending uploader. */
  itemIds: string[];
  /** Enrichment rows created. */
  created: number;
}

export async function recordDuplicateText(input: {
  checksums: string[];
  text: string | null | undefined;
  source: 'standard' | 'archive_upload';
  batchId?: string | null;
  submittedBy: string | null;
}): Promise<DuplicateTextResult> {
  const matches = await findArchivedMatches(input.checksums);
  const itemIds = [...new Set(matches.values())];
  if (!itemIds.length) return { outcome: 'not_duplicate', itemIds, created: 0 };
  const text = normalizeText(input.text);
  if (!text) return { outcome: 'no_text', itemIds, created: 0 };

  const admin = createAdminSupabase();
  const [items, known] = await Promise.all([
    admin.from('items').select('id, description, contributor_description').in('id', itemIds),
    admin.from('duplicate_enrichments').select('existing_item_id, normalized_text_hash').in('existing_item_id', itemIds),
  ]);
  if (items.error) throw items.error;
  if (known.error) throw known.error;
  const hash = normalizedTextHash(text);

  const rows = [];
  for (const item of (items.data ?? []) as { id: string; description: string | null; contributor_description: string | null }[]) {
    const stage = duplicateStage(text, {
      texts: [item.contributor_description, item.description],
      hashes: (known.data ?? []).filter((k) => k.existing_item_id === item.id).map((k) => String(k.normalized_text_hash)),
    });
    if (stage !== 'new_text') continue;
    rows.push({
      existing_item_id: item.id,
      archive_batch_id: input.batchId ?? null,
      submitted_by: input.submittedBy,
      source: input.source,
      // Kept as sent (only the hash is of the normalized form): an expert reads the contributor's own words.
      new_text: String(input.text).trim(),
      normalized_text_hash: hash,
      status: input.source === 'archive_upload' ? 'queued_ai' : 'pending_review',
    });
  }
  if (!rows.length) return { outcome: 'identical', itemIds, created: 0 };

  // Two uploads of the same text at once: the unique (record, hash) pair keeps one.
  const { data, error } = await admin.from('duplicate_enrichments')
    .upsert(rows, { onConflict: 'existing_item_id,normalized_text_hash', ignoreDuplicates: true })
    .select('id');
  if (error) throw error;
  const created = (data ?? []).length;
  return { outcome: created ? 'enrichment' : 'identical', itemIds, created };
}
