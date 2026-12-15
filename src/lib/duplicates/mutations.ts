import 'server-only';
import { createServerSupabase } from '@/lib/supabase/server';
import { canEditRecord } from '@/lib/items/edit-permission';
import type { CompareResult, WebEnrichResult } from '@/lib/ai/duplicate-merge';
import type { Profile } from '@/lib/types';
import { getEnrichment } from './queries';

/**
 * Writes for /review/duplicates (0046), all as the expert: RLS
 * (duplicate_enrichments_expert_*, and the items policies for a published
 * record) decides as well as the route.
 */

const OPEN = ['queued_ai', 'pending_review'];

export async function saveComparison(id: string, result: CompareResult): Promise<boolean> {
  const { data, error } = await (await createServerSupabase()).from('duplicate_enrichments')
    .update({
      status: 'pending_review', ai_has_new_info: result.hasNewInfo, ai_whats_new: result.whatsNew,
      ai_merged_draft: result.mergedDraft || null,
    })
    .eq('id', id).in('status', OPEN).select('id');
  if (error) throw error;
  return Boolean(data?.length);
}

export async function saveWebEnrichment(id: string, result: WebEnrichResult): Promise<boolean> {
  const { data, error } = await (await createServerSupabase()).from('duplicate_enrichments')
    .update({ status: 'pending_review', ai_web_enriched_draft: result.enrichedDraft, ai_web_sources: result.sources })
    .eq('id', id).in('status', OPEN).select('id');
  if (error) throw error;
  return Boolean(data?.length);
}

export type ApproveResult = { ok: true } | { ok: false; code: 'not_found' | 'forbidden' | 'closed' };

/**
 * The expert's merged text becomes the record's description. A human
 * decision, so it may land on `items` (rule 1). On a published record only
 * someone who may edit it (canEditRecord: an administrator, or the expert who
 * uploaded or approved it) can — checked here and again by RLS (0036).
 */
export async function approveEnrichment(id: string, text: string, actor: Profile): Promise<ApproveResult> {
  const enrichment = await getEnrichment(id);
  if (!enrichment?.existing) return { ok: false, code: 'not_found' };
  if (!OPEN.includes(enrichment.status)) return { ok: false, code: 'closed' };
  if (!canEditRecord(actor, enrichment.existing)) return { ok: false, code: 'forbidden' };

  const db = await createServerSupabase();
  const { data: updated, error } = await db.from('items').update({ description: text })
    .eq('id', enrichment.existing.id).is('deleted_at', null).select('id');
  if (error) throw error;
  if (!updated?.length) return { ok: false, code: 'forbidden' };

  const { error: auditError } = await db.from('item_events').insert({
    item_id: enrichment.existing.id, actor_id: actor.id, action: 'edited',
    changes: { description: text, merged_duplicate_enrichment: id },
  });
  if (auditError) console.error('[duplicates] merge audit failed', auditError);

  const { error: closeError } = await db.from('duplicate_enrichments')
    .update({ status: 'merged', reviewed_by: actor.id, reviewed_at: new Date().toISOString() })
    .eq('id', id).in('status', OPEN);
  if (closeError) throw closeError;
  return { ok: true };
}

export async function rejectEnrichment(id: string, actor: Profile): Promise<boolean> {
  const { data, error } = await (await createServerSupabase()).from('duplicate_enrichments')
    .update({ status: 'rejected', reviewed_by: actor.id, reviewed_at: new Date().toISOString() })
    .eq('id', id).in('status', OPEN).select('id');
  if (error) throw error;
  return Boolean(data?.length);
}
