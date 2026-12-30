import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok, readJson } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import { binStoredRecord, rejectStoredRecord } from '@/lib/items/review-handler';
import { getCurrentVolunteer } from '@/lib/supabase/server';

export const maxDuration = 300;

/**
 * POST — reject, or move to the recycle bin, several records chosen on
 * /review, after the reviewer confirmed in a dialog naming them.
 *
 * Exactly the single-card decisions, once per record: each goes through
 * `rejectStoredRecord` (the stored record, status `rejected`, `review_item`'s
 * transition rules and audit) or `binStoredRecord` (`deleted_at`, `deleted_by`,
 * an optional shared reason), with every gate those apply — an approved expert,
 * `reviewGuard`, RLS. One record failing never stops the others; each answers
 * for itself, so the screen can say exactly what happened.
 */
const Body = z.object({
  action: z.enum(['reject', 'bin']),
  ids: z.array(z.string().uuid()).min(1).max(50).refine((ids) => new Set(ids).size === ids.length),
  /** The bin only: one optional reason for every record moved ("duplicates of the Levi scans"). */
  reason: z.string().trim().max(300).optional(),
}).strict();

export async function POST(request: NextRequest) {
  const { t } = await getMessages();
  if (!await getCurrentVolunteer()) return fail(401, 'unauthenticated', t('review3.signIn'));
  const parsed = Body.safeParse(await readJson(request));
  if (!parsed.success) return fail(400, 'invalid_request', t('review3.batchLimit'));
  const { action, ids, reason } = parsed.data;
  if (action === 'reject' && reason) return fail(400, 'invalid_request', t('review3.batchLimit'));

  const results = [];
  for (const id of ids) {
    const response = action === 'reject' ? await rejectStoredRecord(id) : await binStoredRecord(id, reason || null);
    const body = await response.json().catch(() => null);
    results.push(body?.ok
      ? { id, ok: true as const, status: response.status }
      : { id, ok: false as const, status: response.status, error: { code: body?.error?.code ?? 'internal', message: body?.error?.message ?? t('review3.failed') } });
  }
  return ok({ action, results, succeeded: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length });
}
