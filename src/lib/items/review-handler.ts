import { reviewGuard } from '@/lib/items/review-guard';
import { NextRequest, after } from 'next/server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { ACCESS_LEVELS } from '@/lib/access';
import { FIELD_KEYS, fieldDef, isValidValue } from '@/lib/fields/registry';
import { contributorEmailForItem } from '@/lib/contributors';
import { binItem, reviewItem } from '@/lib/items/mutations';
import { sendMail } from '@/lib/mail';
import { publicationNoticeMail, publishedMail } from '@/lib/mail/templates';
import { publicationRecipients } from '@/lib/mail/recipients';
import { readWatchers } from '@/lib/mail/watchers';
import { siteUrl } from '@/lib/site';
import { getCurrentVolunteer } from '@/lib/supabase/server';
import { translateItemText, translateRecord, verifyRecord } from '@/lib/translate';
import { ensureKeywords, setItemFamilies } from '@/lib/vocabulary/mutations';
import { CATEGORIES, COMMUNITIES } from '@/lib/types';

import { getMessages } from '@/lib/i18n';
import { needsCategory } from '@/lib/items/review-order';
import { getItemDetail } from '@/lib/items/queries';

const STATUSES = ['pending', 'accepted', 'rejected', 'shadow_gallery'] as const;

const Body = z.object({
  // Legacy candidateIds are intentionally ignored: selected keywords are authoritative.
  status: z.enum(STATUSES),
  title: z.string().trim().min(1).max(200),
  category: z.enum(CATEGORIES as [string, ...string[]]).nullable().optional(),
  description: z.string().trim().max(4000).nullable(),
  community: z.enum(COMMUNITIES as [string, ...string[]]).nullable(),
  provenance: z.string().trim().max(2000).nullable(),
  keywords: z.array(z.string().trim().min(1).max(80)),
  language: z.string().trim().max(60).nullable(),
  period: z.string().trim().max(120).nullable(),
  originPlace: z.string().trim().max(200).nullable(),
  access: z.enum(ACCESS_LEVELS as [string, ...string[]]),
  familyIds: z.array(z.string().uuid()).max(12).optional(),
  /** The text written in the item (0059). Absent: unchanged; null or blank: cleared. */
  itemText: z.string().max(60000).nullable().optional(),
  itemTextLang: z.string().trim().max(40).nullable().optional(),
  /**
   * The record's tree fields, complete. Absent keys are removed, which is how a
   * reviewer says "the item does not carry this" — see reviewItem.
   */
  fields: z
    .array(z.object({ key: z.enum(FIELD_KEYS as [string, ...string[]]), value: z.string().trim().min(1).max(2000) }))
    .max(FIELD_KEYS.length)
    .refine(
      (fields) => fields.every((f) => !fieldDef(f.key)?.column && isValidValue(f.key, f.value)),
      { message: 'A field is not one held as a row, or its value is not one that field takes.' },
    )
    .optional(),
});

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return reviewRecord(request, (await context.params).id);
}

/**
 * The single review decision, shared by single and bulk review. `aiFilled` is
 * set only by the bulk route, after it filled empty fields from the reading on
 * the server; a request body can never claim it.
 */
export async function reviewRecord(request: NextRequest, id: string, options: { aiFilled?: string[] } = {}) {
  try {
    // Checked here as well as in RLS, so an unauthenticated caller gets a clear
    // 401 instead of a confusing empty result. It asks for an *approved*
    // volunteer: since 0008 a requested account has a profile row and no
    // rights, and "has a profile" would have let it through this door.
    const approver = await getCurrentVolunteer();
    if (!approver) {
      return fail(401, 'unauthenticated', 'Sign in as an approved volunteer to review submissions.');
    }

    const denied = await reviewGuard(id);
    if (denied) return denied;
    const parsed = Body.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);

    const body = parsed.data;
    if (needsCategory(body.status, body.category)) {
      const { t } = await getMessages();
      return fail(400, 'category_required', t('wb.categoryRequired'));
    }
    const result = await reviewItem({
      itemId: id,
      status: body.status,
      title: body.title,
      category: (body.category ?? null) as never,
      description: body.description,
      community: body.community as never,
      provenance: body.provenance,
      // Only the expert's explicit selection can create vocabulary terms.
      keywords: await ensureKeywords(body.keywords),
      language: body.language,
      period: body.period,
      originPlace: body.originPlace,
      access: body.access as never,
      fields: body.fields ?? [],
      ...(body.itemText !== undefined ? { itemText: { text: body.itemText?.trim() || null, lang: body.itemText?.trim() ? body.itemTextLang ?? null : null } } : {}),
      aiFilled: options.aiFilled,
    });

    if (!result.ok) {
      const status = result.code === 'not_found' ? 404 : result.code === 'forbidden' ? 403 : 409;
      const { t } = await getMessages();
      return fail(status, result.code, result.code === 'forbidden' ? t('review3.readOnly') : result.message);
    }

    // After the decision, so a rejected transition does not rewrite the
    // families of a record it did not change.
    if (body.familyIds) await setItemFamilies(id, body.familyIds);

    /*
     * Published means published in every language.
     *
     * `after` runs this once the volunteer already has their response, so the
     * review does not wait on a translator that takes between two and fifty
     * seconds — and, more to the point, a review can never fail because Google
     * is busy. The archive's own material and a volunteer's decision are not
     * held hostage to a third party.
     *
     * Only on acceptance. Translating a rejected record spends five calls on
     * something nobody will read, and a record still pending is text a
     * volunteer is in the middle of changing.
     *
     * Everything it misses — a record published before this existed, a
     * correction made later, a language that was refusing at the time — is
     * picked up by the nightly sweep in /api/cron/translate.
     */
    if (body.status === 'accepted') {
      after(async () => {
        try {
          await translateRecord(id);
          // The text written in the item (0059), into every language but its own — English included.
          await translateItemText(id).catch((error) => console.error('[review] item text not translated', error));

          /*
           * And then check that it worked.
           *
           * Making the translations and assuming they were made is the fault
           * this project keeps finding: a batch that lost Malayalam to the
           * script check, a language refused for quota, a 503 on the way out —
           * each leaves a record that reads as published in five languages and
           * is not. The check costs a select and no model call.
           *
           * One retry, because the common causes are transient and the second
           * attempt is the difference between a record that is complete now and
           * one that is complete tomorrow night. If it is still short, the
           * sweep has it, and the line below is what says so out loud instead
           * of the archive quietly believing itself finished.
           */
          const first = await verifyRecord(id);
          if (first.complete) return;

          console.warn('[review] incomplete after publication, retrying', first.missing);
          await translateRecord(id);

          const second = await verifyRecord(id);
          if (!second.complete) {
            console.error(
              '[review] still incomplete; the nightly sweep will finish it',
              second.missing,
            );
          }
        } catch (error) {
          console.error('[review] translating after publication', error);
        }
      });
    }

    /*
     * The contributor hears about it once: on the move into the published
     * archive, and only when anyone can open the link it carries. A record
     * edited after publication, or published as restricted, sends nothing.
     * The address is read now, on the Moderator's session, because `after`
     * runs once the request — and its cookies — are gone.
     */
    const published = body.status === 'accepted' && result.from !== 'accepted';
    const contributorEmail = published
      ? await contributorEmailForItem(id).catch((error) => {
          console.error('[mail] published notice: could not read the address', error);
          return null;
        })
      : null;

    if (published && result.item.access === 'public') {
      if (contributorEmail) {
        const mail = publishedMail(contributorEmail, result.item.title, `${siteUrl()}/portal/${id}`);
        after(async () => {
          if (await sendMail(mail)) console.info('[mail] published notice sent', id);
        });
      } else {
        console.info('[mail] published notice skipped: no address on record', id);
      }
    }

    /*
     * The moderators' side of the same event (22.09.2026): the knowledge
     * expert who published it, and every administrator who asked to hear about
     * publications. On every move into the published archive, restricted
     * records included, because "what did we publish" is a moderator's
     * question either way. Who, and why the contributor is left out of this
     * list, is in lib/mail/recipients.ts.
     */
    if (published) {
      const title = result.item.title;
      const by = approver.full_name?.trim() || approver.email;
      after(async () => {
        try {
          const recipients = publicationRecipients(
            approver.email,
            await readWatchers(),
            // Left out only when they are getting their own notice above.
            result.item.access === 'public' ? contributorEmail : null,
          );
          const url = `${siteUrl()}/portal/${id}`;
          const sent = await Promise.all(recipients.map((address) => sendMail(publicationNoticeMail(address, title, url, by))));
          if (recipients.length) console.info('[mail] publication notices', id, `${sent.filter(Boolean).length}/${recipients.length}`);
        } catch (error) {
          console.error('[mail] publication notices', id, error);
        }
      });
    }

    revalidatePath('/review');
    revalidatePath('/portal');
    revalidatePath(`/portal/${id}`);

    return ok({ id: result.item.id, status: result.item.status });
  } catch (error) {
    return unexpected(error, '/api/items/[id]/review');
  }
}

/**
 * Sends a record to the bin.
 *
 * Still DELETE, because that is what the caller means and the record does
 * disappear from every screen. What changed is that it is now recoverable: an
 * administrator can restore it from /manage/bin, and only an administrator can
 * destroy it. See migration 0018.
 */
export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const volunteer = await getCurrentVolunteer();
    if (!volunteer) {
      return fail(401, 'unauthenticated', 'Sign in to delete records.');
    }

    const { id } = await context.params;
    const denied = await reviewGuard(id);
    if (denied) return denied;

    // Optional, and worth having: the bin is read by whoever has to decide
    // whether a restore is warranted, and "duplicate of 4f2a" answers that
    // where a bare timestamp does not.
    let reason: string | null = null;
    try {
      const body = await request.json();
      if (typeof body?.reason === 'string') reason = body.reason.slice(0, 300);
    } catch {
      // No body is the ordinary case.
    }

    return await binStoredRecord(id, reason, volunteer.id);
  } catch (error) {
    return unexpected(error, '/api/items/[id]/review');
  }
}

/**
 * Move one record to the bin: the single DELETE above and the bulk action on
 * /review (POST /api/items/bulk-decide) both end here, so the gates are the
 * same — an approved expert, `reviewGuard`, RLS on the update — and the bin
 * records who and why (`deleted_by`, `deleted_reason`) the same way.
 */
export async function binStoredRecord(id: string, reason: string | null, actorId?: string) {
  try {
    const volunteerId = actorId ?? (await getCurrentVolunteer())?.id;
    if (!volunteerId) return fail(401, 'unauthenticated', 'Sign in to delete records.');
    if (!actorId) {
      const denied = await reviewGuard(id);
      if (denied) return denied;
    }
    const removed = await binItem(id, volunteerId, reason?.slice(0, 300) ?? null);
    if (!removed) return fail(404, 'not_found', 'That record no longer exists.');

    revalidatePath('/review');
    revalidatePath('/portal');
    return ok({ id });
  } catch (error) {
    return unexpected(error, '/api/items/[id]/review');
  }
}

/**
 * Reject straight from a /review queue card (24.12.2026).
 *
 * A card does not hold the whole record, so it never sends one: the server
 * reads the stored record and passes it to the same decision unchanged, with
 * only the status set to `rejected`. Nothing the reviewer has not seen can be
 * rewritten or dropped (a missing `fields` would clear the tree fields). Same
 * gates as the workbench: an approved expert, `reviewGuard`, RLS, and the
 * transition rules in `review_item`.
 */
export async function rejectStoredRecord(id: string) {
  try {
    const approver = await getCurrentVolunteer();
    if (!approver) return fail(401, 'unauthenticated', 'Sign in as an approved volunteer to review submissions.');
    const denied = await reviewGuard(id);
    if (denied) return denied;
    const { t } = await getMessages();
    const item = await getItemDetail(id);
    if (!item) return fail(404, 'not_found', t('review3.missing'));

    const result = await reviewItem({
      itemId: id,
      status: 'rejected',
      title: item.title,
      category: item.category,
      description: item.description,
      community: item.community,
      provenance: item.provenance,
      keywords: item.keywords,
      language: item.language,
      period: item.period,
      originPlace: item.origin_place,
      access: item.access,
      // The stored tree fields, as they are (the column-backed ones travel in their columns above).
      fields: item.fields.filter((f) => !fieldDef(f.field_key)?.column).map((f) => ({ key: f.field_key, value: f.value })),
    });
    if (!result.ok) {
      const status = result.code === 'not_found' ? 404 : result.code === 'forbidden' ? 403 : 409;
      return fail(status, result.code, result.code === 'forbidden' ? t('review3.readOnly') : result.message);
    }

    revalidatePath('/review');
    revalidatePath('/portal');
    revalidatePath(`/portal/${id}`);
    return ok({ id: result.item.id, status: result.item.status });
  } catch (error) {
    return unexpected(error, '/api/items/[id]/reject');
  }
}
