import 'server-only';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { isMigrationMissing } from '@/lib/batches/errors';
import { compareTexts } from '@/lib/ai/duplicate-merge';
import { isSpendCapReached } from '@/lib/ai/spend';
import type { QueuedCandidate } from '@/lib/items/ai-queue-plan';

/**
 * The background check of duplicate texts from the archive upload (0046),
 * run by /api/cron/process-pending-ai beside the queued readings: the same
 * plan (batch pause and hours, the role budget, the per-run cap), the same
 * spend cap, one Gemini call per row.
 *
 *   hasNewInfo false → `auto_dismissed`: never reaches an expert
 *   hasNewInfo true  → `pending_review`, with what's new and a merged draft
 *
 * A row is claimed by stamping `ai_claimed_at` where it is still `queued_ai`
 * and unclaimed (or claimed over two hours ago, by a run that died).
 */

type Admin = ReturnType<typeof createAdminSupabase>;

/** Planner ids for enrichments carry this prefix; readings' ids are bare uuids. */
export const ENRICHMENT_PREFIX = 'enr:';
const STALE_CLAIM_MS = 2 * 60 * 60_000;

export async function queuedEnrichmentCandidates(admin: Admin, experts: Set<string>): Promise<QueuedCandidate[]> {
  const out: QueuedCandidate[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from('duplicate_enrichments')
      .select('id, created_at, archive_batch_id, submitted_by')
      .eq('status', 'queued_ai')
      .order('created_at', { ascending: true }).order('id', { ascending: true })
      .range(from, from + 999);
    if (error) {
      if (isMigrationMissing(error)) return out;
      throw error;
    }
    for (const row of (data ?? []) as { id: string; created_at: string; archive_batch_id: string | null; submitted_by: string | null }[]) {
      out.push({
        id: `${ENRICHMENT_PREFIX}${row.id}`,
        created_at: row.created_at,
        batchId: row.archive_batch_id,
        budgeted: !row.submitted_by || !experts.has(row.submitted_by),
      });
    }
    if ((data ?? []).length < 1000) return out;
  }
}

/** Checks started today on enrichments that count against AI_DAILY_BUDGET (not an expert's). */
export async function countEnrichmentChecksToday(admin: Admin, since: string, experts: Set<string>): Promise<number> {
  const all = await admin.from('duplicate_enrichments').select('id', { count: 'exact', head: true }).gte('ai_claimed_at', since);
  if (all.error) {
    if (isMigrationMissing(all.error)) return 0;
    throw all.error;
  }
  const ids = [...experts];
  if (!ids.length) return all.count ?? 0;
  const theirs = await admin.from('duplicate_enrichments').select('id', { count: 'exact', head: true })
    .gte('ai_claimed_at', since).in('submitted_by', ids);
  if (theirs.error) throw theirs.error;
  return Math.max(0, (all.count ?? 0) - (theirs.count ?? 0));
}

export async function countQueuedEnrichments(admin: Admin): Promise<number> {
  const { count, error } = await admin.from('duplicate_enrichments').select('id', { count: 'exact', head: true }).eq('status', 'queued_ai');
  if (error) return 0;
  return count ?? 0;
}

export type EnrichmentCheck = 'dismissed' | 'for_review' | 'claimed_elsewhere' | 'cap_reached' | 'failed';

/** `deadline`: when the run's function must be done (ms epoch); the model call is bounded by it. */
export async function checkEnrichment(admin: Admin, plannedId: string, now: Date = new Date(), deadline?: number): Promise<EnrichmentCheck> {
  const id = plannedId.slice(ENRICHMENT_PREFIX.length);
  const stale = new Date(now.getTime() - STALE_CLAIM_MS).toISOString();
  const { data: claimed, error: claimError } = await admin.from('duplicate_enrichments')
    .update({ ai_claimed_at: now.toISOString() })
    .eq('id', id).eq('status', 'queued_ai')
    .or(`ai_claimed_at.is.null,ai_claimed_at.lt.${stale}`)
    .select('id, new_text, existing_item_id');
  if (claimError) throw claimError;
  const row = (claimed ?? [])[0] as { id: string; new_text: string; existing_item_id: string } | undefined;
  if (!row) return 'claimed_elsewhere';

  const { data: item, error: itemError } = await admin.from('items')
    .select('title, description, contributor_description').eq('id', row.existing_item_id).maybeSingle();
  if (itemError) throw itemError;
  if (!item) return 'failed';

  try {
    const result = await compareTexts({
      title: String(item.title ?? ''),
      existing: String(item.description ?? item.contributor_description ?? ''),
      incoming: row.new_text,
    }, undefined, deadline);
    const { error } = await admin.from('duplicate_enrichments').update(result.hasNewInfo
      ? { status: 'pending_review', ai_has_new_info: true, ai_whats_new: result.whatsNew, ai_merged_draft: result.mergedDraft }
      : { status: 'auto_dismissed', ai_has_new_info: false, ai_whats_new: [], ai_merged_draft: null })
      .eq('id', row.id).eq('status', 'queued_ai');
    if (error) throw error;
    return result.hasNewInfo ? 'for_review' : 'dismissed';
  } catch (error) {
    if (isSpendCapReached(error)) {
      // Not this row's fault: release it for the first run after midnight.
      await admin.from('duplicate_enrichments').update({ ai_claimed_at: null }).eq('id', row.id).eq('status', 'queued_ai');
      return 'cap_reached';
    }
    // Left claimed: the next run after two hours tries again.
    console.error('[duplicates] background check failed', row.id, (error as Error)?.message ?? error);
    return 'failed';
  }
}
