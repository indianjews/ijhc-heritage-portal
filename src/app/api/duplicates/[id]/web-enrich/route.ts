import { NextRequest } from 'next/server';
import { z } from 'zod';
import { getMessages } from '@/lib/i18n';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { enrichFromWeb } from '@/lib/ai/duplicate-merge';
import { isSpendCapReached } from '@/lib/ai/spend';
import { isMigrationMissing } from '@/lib/batches/errors';
import { expertFor } from '@/lib/duplicates/guard';
import { getEnrichment } from '@/lib/duplicates/queries';
import { saveWebEnrichment } from '@/lib/duplicates/mutations';
import { clientKey, rateLimit } from '@/lib/rate-limit';

/**
 * "Merge & enrich from web (AI)": a manual, expert-only Gemini call with
 * Google Search grounding. Both texts (and the expert's current draft) go
 * together; the answer keeps testimony and external context apart, with the
 * sources Google actually fetched. Metered; stops with the daily USD cap.
 */
export const maxDuration = 120;

const Body = z.object({ draft: z.string().max(100_000).optional() }).strict();

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { t } = await getMessages();
  try {
    const who = await expertFor(params, t);
    if ('refusal' in who) return who.refusal;
    const limit = rateLimit(`dup-ai:${who.expert.id}:${clientKey(request)}`, { limit: 30, windowMs: 10 * 60_000 });
    if (!limit.allowed) return fail(429, 'rate_limited', t('err.tooManySubmissions', { seconds: limit.retryAfterSeconds }));
    const parsed = Body.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return invalid(parsed.error);

    const enrichment = await getEnrichment(who.id);
    if (!enrichment?.existing) return fail(404, 'not_found', t('dup.err.notFound'));
    const result = await enrichFromWeb({
      title: enrichment.existing.title,
      existing: enrichment.existing.description ?? enrichment.existing.contributor_description ?? '',
      incoming: enrichment.new_text,
      draft: parsed.data.draft,
    }, request.signal);
    if (!(await saveWebEnrichment(who.id, result))) return fail(409, 'closed', t('dup.err.closed'));
    return ok(result);
  } catch (error) {
    if (isSpendCapReached(error)) return fail(429, 'cap_reached', t('dup.err.capReached'));
    if ((error as { code?: string } | null)?.code === 'web_search_off') return fail(503, 'web_search_off', t('dup.err.searchOff'));
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('dup.migration'));
    return unexpected(error, '/api/duplicates/[id]/web-enrich');
  }
}
