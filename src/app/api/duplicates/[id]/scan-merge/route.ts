import { NextRequest } from 'next/server';
import { getMessages } from '@/lib/i18n';
import { fail, ok, unexpected } from '@/lib/api';
import { compareTexts } from '@/lib/ai/duplicate-merge';
import { isSpendCapReached } from '@/lib/ai/spend';
import { isMigrationMissing } from '@/lib/batches/errors';
import { expertFor } from '@/lib/duplicates/guard';
import { getEnrichment } from '@/lib/duplicates/queries';
import { saveComparison } from '@/lib/duplicates/mutations';
import { clientKey, rateLimit } from '@/lib/rate-limit';

/**
 * "Scan & merge with AI": one metered Gemini call comparing the record's
 * text with the new one. Experts and administrators only. Stops with the
 * daily USD cap (429 cap_reached). Saves the answer on the enrichment;
 * nothing touches the record.
 */
export const maxDuration = 120;

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { t } = await getMessages();
  try {
    const who = await expertFor(params, t);
    if ('refusal' in who) return who.refusal;
    const limit = rateLimit(`dup-ai:${who.expert.id}:${clientKey(request)}`, { limit: 30, windowMs: 10 * 60_000 });
    if (!limit.allowed) return fail(429, 'rate_limited', t('err.tooManySubmissions', { seconds: limit.retryAfterSeconds }));

    const enrichment = await getEnrichment(who.id);
    if (!enrichment?.existing) return fail(404, 'not_found', t('dup.err.notFound'));
    const result = await compareTexts({
      title: enrichment.existing.title,
      existing: enrichment.existing.description ?? enrichment.existing.contributor_description ?? '',
      incoming: enrichment.new_text,
    }, request.signal);
    if (!(await saveComparison(who.id, result))) return fail(409, 'closed', t('dup.err.closed'));
    return ok(result);
  } catch (error) {
    if (isSpendCapReached(error)) return fail(429, 'cap_reached', t('dup.err.capReached'));
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('dup.migration'));
    return unexpected(error, '/api/duplicates/[id]/scan-merge');
  }
}
