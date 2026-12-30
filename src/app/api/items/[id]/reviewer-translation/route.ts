import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok, unexpected } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import { reviewGuard } from '@/lib/items/review-guard';
import { getCurrentVolunteer } from '@/lib/supabase/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { loadTranslatable, translateRecordInto } from '@/lib/translate';
import { sourceHash } from '@/lib/translate/plan';

/**
 * A record in the reviewer's own language, without a button (PR #56).
 *
 * GET  ?lang=he — what is stored for that language (title, description,
 *      provenance, period, origin, the reading's text as `transcript`, the
 *      adopted `item_text`), each only while it still matches the text it was
 *      made from, and which fields are still missing. Never calls the model.
 * POST { lang } — make what is missing for THAT language only, in one call,
 *      cached in item_translations; a field already there costs nothing; text
 *      already in that language is left alone. Metered: past the daily cap it
 *      answers `cap: true` and the screen says so quietly.
 *
 * Experts and administrators only (route + RLS on item_translations: the
 * `transcript` rows are volunteer-only, 0024).
 */
export const maxDuration = 60;
const BUDGET_MS = 45_000;
const Lang = z.enum(['he', 'en']);

async function stored(itemId: string, lang: string) {
  const item = await loadTranslatable(itemId);
  if (!item) return null;
  const supabase = await createServerSupabase();
  const { data: rows, error } = await supabase.from('item_translations').select('field, value, source_hash').eq('item_id', itemId).eq('lang', lang);
  if (error) throw error;
  const values: Record<string, string> = {};
  const missing: string[] = [];
  const sources = item as unknown as Record<string, string | null | undefined>;
  for (const field of ['title', 'description', 'provenance', 'period', 'origin_place', 'transcript', 'item_text']) {
    const source = sources[field]?.toString().trim();
    if (!source) continue;
    const row = (rows ?? []).find((r) => r.field === field);
    if (row && row.source_hash === sourceHash(source)) values[field] = row.value as string;
    else missing.push(field);
  }
  return { lang, itemLanguage: item.language ?? null, values, missing };
}

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { t } = await getMessages();
  try {
    if (!(await getCurrentVolunteer())) return fail(401, 'unauthenticated', t('review3.signIn'));
    const lang = Lang.safeParse(request.nextUrl.searchParams.get('lang'));
    if (!lang.success) return fail(400, 'invalid_request', t('error.didNotGoThrough'));
    const { id } = await context.params;
    const answer = await stored(id, lang.data);
    return answer ? ok(answer) : fail(404, 'not_found', t('review3.missing'));
  } catch (error) {
    return unexpected(error, '/api/items/[id]/reviewer-translation');
  }
}

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { t } = await getMessages();
  try {
    if (!(await getCurrentVolunteer())) return fail(401, 'unauthenticated', t('review3.signIn'));
    const { id } = await context.params;
    const denied = await reviewGuard(id);
    if (denied) return denied;
    const body = await request.json().catch(() => null);
    const lang = Lang.safeParse(body?.lang);
    if (!lang.success) return fail(400, 'invalid_request', t('error.didNotGoThrough'));
    const rendered = await translateRecordInto(id, lang.data, { deadline: Date.now() + BUDGET_MS });
    if (!rendered) return fail(404, 'not_found', t('review3.missing'));
    const answer = await stored(id, lang.data);
    return ok({ ...answer, unavailable: Boolean(rendered.unavailable), cap: Boolean(rendered.cap), quota: Boolean(rendered.quota) });
  } catch (error) {
    return unexpected(error, '/api/items/[id]/reviewer-translation');
  }
}
