import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok, readJson, unexpected } from '@/lib/api';
import { getCurrentVolunteer } from '@/lib/supabase/server';
import { getMessages } from '@/lib/i18n';
import { getItemDetail, readReviewCandidates } from '@/lib/items/queries';
import { listItemFamilyIds } from '@/lib/vocabulary/queries';
import { readVocabulary } from '@/lib/vocabulary/load';
import { reviewRecord } from '@/lib/items/review-handler';
import { aiPreviewFor, fillFromAi, suggestedCategoryOf } from '@/lib/items/bulk-ai-fill';
import { approvalReview } from '@/lib/items/approval-body';
import { normaliseChosen } from '@/lib/vocabulary/thesaurus';

export const maxDuration = 300;

const Ids = z.array(z.string().uuid()).min(1).max(50).refine(ids => new Set(ids).size === ids.length);
const Batch = z.object({
  items: z.array(z.object({ id: z.string().uuid(), review: z.record(z.string(), z.unknown()) })).min(1).max(50),
  // Whether to fill empty fields from each record's own reading. Only whether:
  // the values are read here, fresh, never taken from the browser.
  adoptAiCategory: z.boolean().default(false),
  adoptAiOtherFields: z.boolean().default(false),
}).refine(body => new Set(body.items.map(item => item.id)).size === body.items.length);

/** The preview never takes the table or the dialog down: unreadable → no preview (the POST still decides). */
function previewOf(item: NonNullable<Awaited<ReturnType<typeof getItemDetail>>>, familyIds: string[], vocabulary: Awaited<ReturnType<typeof readVocabulary>>) {
  try {
    const fields = item.fields ?? [];
    return aiPreviewFor(
      approvalReview({ item: { ...item, fields }, familyIds }, { category: item.category ?? '', access: item.access, keywords: normaliseChosen(vocabulary, item.keywords ?? []) }),
      { analysis: item.analysis, fields }, vocabulary,
    );
  } catch (error) {
    console.error('[bulk-review] preview', item.id, error);
    return null;
  }
}

export async function GET(request: NextRequest) {
  const { t } = await getMessages();
  if (!await getCurrentVolunteer()) return fail(401, 'unauthenticated', t('review3.signIn'));
  const ids = Ids.safeParse(request.nextUrl.searchParams.getAll('id'));
  if (!ids.success) return fail(400, 'invalid_request', t('review3.batchLimit'));
  try {
    const items = [];
    const vocabulary = await readVocabulary();
    for (const id of ids.data) {
      const item = await getItemDetail(id);
      if (!item) continue;
      // No OCR, raw model responses, files or contributor contact details in
      // a 50-row review table. Only fields used by the existing approval body.
      const familyIds = await listItemFamilyIds(id);
      items.push({
        item: {
          id: item.id, title: item.title, description: item.description,
          category: item.category, community: item.community, provenance: item.provenance,
          language: item.language, period: item.period, origin_place: item.origin_place,
          access: item.access, keywords: item.keywords, contributor_keywords: item.contributor_keywords,
          // The item's own text (0059), when it has one: kept by either approval choice.
          item_text: item.item_text ?? null, item_text_lang: item.item_text_lang ?? null,
          fields: item.fields, analysis: item.analysis ? { keywords: item.analysis.keywords } : null,
          // A contributor asked for deletion (0052): shown, never approved in bulk.
          contributor_delete_requested: Boolean(item.contributor_delete_requested),
        },
        familyIds, candidates: await readReviewCandidates(id),
        // The category approval would adopt when none is chosen: null unless the
        // reading finished, is a real model's, and kept the record in the archive.
        suggestedCategory: suggestedCategoryOf(item.analysis),
        // What "Approve with AI suggestions" would add (the card's Approve dialog shows it first):
        // the same fill the POST runs, on the record as it stands. Null when nothing would change.
        aiPreview: previewOf(item, familyIds, vocabulary),
      });
    }
    return ok({ items, vocabulary });
  } catch (error) { return unexpected(error, '/api/items/bulk-review'); }
}

export async function POST(request: NextRequest) {
  const { t } = await getMessages();
  if (!await getCurrentVolunteer()) return fail(401, 'unauthenticated', t('review3.signIn'));
  const body = Batch.safeParse(await readJson(request));
  if (!body.success) return fail(400, 'invalid_request', t('review3.batchLimit'));
  const { adoptAiCategory, adoptAiOtherFields } = body.data;
  const results = [];
  // Read once, and only when tags may be filled: they must already exist.
  const vocabulary = adoptAiOtherFields ? await readVocabulary() : [];
  // Direct invocation, not an HTTP loopback: exact single-item validation,
  // session, mutation, notifications and revalidation. Each failure is isolated.
  for (const entry of body.data.items) {
    try {
      let review = entry.review;
      let aiFilled: string[] = [];
      // A fresh read of the record's own reading and catalogue fields, on the
      // expert's session. Missing (or not theirs): the handler answers for it.
      const current = await getItemDetail(entry.id);
      // Never approved in bulk once its contributor asked for deletion (0052): an expert opens it.
      if (current?.status === 'pending' && current.contributor_delete_requested) {
        results.push({ id: entry.id, status: 409, ok: false, error: { code: 'deletion_requested', message: t('del.bulkSkipped') } });
        continue;
      }
      if (current) {
        const filled = fillFromAi(review, { analysis: current.analysis, fields: current.fields }, vocabulary, { adoptAiCategory, adoptAiOtherFields });
        review = filled.review;
        aiFilled = filled.filled;
      }
      const response = await reviewRecord(new NextRequest(request.url, {
        method: 'POST', headers: request.headers,
        body: JSON.stringify({ ...review, status: 'accepted' }),
      }), entry.id, { aiFilled });
      results.push({ id: entry.id, status: response.status, ...await response.json(), ...(aiFilled.length ? { aiFilled } : {}) });
    } catch (error) {
      console.error('[bulk-review]', entry.id, error);
      results.push({ id: entry.id, status: 500, ok: false, error: { code: 'internal', message: t('review3.failed') } });
    }
  }
  return ok({ results });
}
