import { openRelevanceSeal } from '@/lib/ai/relevance-seal';
import { ThumbnailClaimBody } from '@/lib/files/thumbnails';
import { grantedThumbnail } from '@/lib/files/thumbnails-server';
import { ownDuplicateRefusalBody } from '@/lib/files/own-duplicates';
import { ensureKeywords } from '@/lib/vocabulary/mutations';
import { getCurrentProfile, getCurrentVolunteer } from '@/lib/supabase/server';
import { NextRequest, NextResponse, after } from 'next/server';
import { z } from 'zod';
import { COMMUNITY_ORDER } from '@/lib/communities';
import { getMessages } from '@/lib/i18n';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { verifyGrant } from '@/lib/files/grant';
import { receiptFor } from '@/lib/items/receipt';
import { sendMail } from '@/lib/mail';
import { newSubmissionMail, receiptMail } from '@/lib/mail/templates';
import { uploadRecipients } from '@/lib/mail/recipients';
import { readWatchers } from '@/lib/mail/watchers';
import { siteUrl } from '@/lib/site';
import { clientKey, rateLimit } from '@/lib/rate-limit';
import { FIELD_KEYS, isValidValue } from '@/lib/fields/registry';
import { SUGGESTION_THRESHOLD } from '@/lib/fields/suggestions';
import { createItem, OwnDuplicateRefused } from '@/lib/items/mutations';
import { AllFilesDuplicate } from '@/lib/upload/duplicates';
import { recordDuplicateText } from '@/lib/duplicates/record';
import { readInBackground } from '@/lib/items/background-reading';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { CATEGORIES, COMMUNITIES } from '@/lib/types';

const Analysis = z.object({
  provider: z.string(),
  model: z.string(),
  summary: z.string(),
  keywords: z.array(z.string()),
  language: z.string().nullable(),
  confidence: z.number().min(0).max(1),
  ocrText: z.string().nullable(),
  transcript: z.string().nullable(),
  // Unverified context. Kept only in `raw`; nothing below writes it to a column.
  background: z.string().max(4000).nullable().optional(),
  backgroundSources: z.array(z.object({ title: z.string().max(200), url: z.string().url().max(2000) })).max(6).optional(),
  suggestedCategory: z.enum(CATEGORIES as [string, ...string[]]).nullable().optional(),
  suggestedCommunity: z.enum(COMMUNITIES as [string, ...string[]]).nullable(),
  offTopic: z.boolean().optional(),
  offTopicReason: z.string().max(400).nullable().optional(),
  suggestedPeriod: z.string().max(120).nullable(),
  suggestedOrigin: z.string().max(200).nullable(),
  reasoning: z.string().max(2000).nullable(),
  evidence: z
    .record(
      z.string(),
      z.object({ basis: z.enum(['read', 'inferred', 'guess']), note: z.string().max(400).nullable() }),
    )
    .nullable()
    .optional(),
  /**
   * The gated tree fields, as they came back from /api/analyze.
   *
   * The gate has already run server-side. This re-checks the threshold anyway,
   * because between there and here the values pass through a browser: the
   * analyse response is handed to the client and posted back, so a crafted
   * request could otherwise plant a 0.2 guess in a volunteer's queue wearing
   * the archive's own colours. Same reason the enum is the registry's key list.
   */
  fields: z
    .array(
      z.object({
        key: z.enum(FIELD_KEYS as [string, ...string[]]),
        value: z.string().trim().min(1).max(2000),
        confidence: z.number().min(SUGGESTION_THRESHOLD).max(1),
        basis: z.enum(['read', 'inferred', 'guess']),
        note: z.string().max(400).nullable(),
      }),
    )
    .max(FIELD_KEYS.length)
    .optional(),
  raw: z.unknown(),
});

const Body = z.object({
  /** "Upload it anyway": the person chose to send files they already have in their own records. */
  allowOwnDuplicates: z.boolean().optional(),
  contributorLanguage: z.enum(['en','he','hi','mr','ml']).nullable().optional(),
  collectorName: z.string().trim().max(200).nullable().optional(),
  collectorCreditRequired: z.boolean().default(false),
  suggestedKeywords: z.array(z.string().trim().min(1).max(80)).default([]),
  title: z.string().trim().min(1).max(200),
  source: z.string().trim().max(200).nullable().optional(),
  /** Written by the client from what /api/links/ingest returned, never typed. */
  sourceUrl: z.string().url().max(2000).nullable().optional(),
  /**
   * Unverified and deliberately so. It grants nothing, nothing is ever
   * retrieved by typing it, and it exists only so a volunteer can come back
   * with a question.
   */
  contributorEmail: z.string().trim().email().max(160).nullable().optional(),
  contributorFullName: z.string().trim().min(2).max(120).nullable().optional(),
  /**
   * Which wording the contributor was shown. Required: a submission that
   * cannot say what its sender agreed to is a submission nobody can answer a
   * question about later.
   */
  consentVersion: z.string().trim().min(1).max(40),
  contributorDescription: z.string().trim().max(4000).nullable().optional(),
  contributorKeywords: z.array(z.string().trim().min(1).max(80)).optional(),
  /** "How accurate was the AI's reading?" 1-5, optional (Michal, 24.09). */
  aiRating: z.number().int().min(1).max(5).nullable().optional(),
  /**
   * The catalogue fields as the contributor left the pre-review — the machine's
   * findings they kept, the ones they corrected, and any they added.
   *
   * `community` and its five siblings are allowed here, and that is safe
   * because of where they land rather than because of what is checked: a
   * contributor's value becomes a row in `item_fields` marked `contributor`,
   * which a volunteer reads and may adopt. It never reaches `items`, so it
   * never decides what the portal files the record under. See writeFields.
   */
  contributorFields: z
    .array(z.object({ key: z.enum(FIELD_KEYS as [string, ...string[]]), value: z.string().trim().min(1).max(2000), source: z.literal('contributor').optional(), note: z.string().max(400).nullable().optional() }))
    .max(FIELD_KEYS.length)
    .refine((fields) => fields.every((f) => isValidValue(f.key, f.value)), {
      message: 'A value is not one that field takes.',
    })
    .optional(),
  /**
   * What the reading needs when it happens after the item is saved (0032):
   * the contributor's own account and the language they want it in. The same
   * two things /api/analyze is given.
   */
  known: z.string().max(2000).optional(),
  communityHint: z.enum(COMMUNITY_ORDER).optional(),
  language: z.string().max(40).optional(),
  files: z
    .array(
      z.object({
        path: z.string().min(1).max(400),
        /** Proof the path was minted for this caller. See src/lib/files/grant.ts. */
        grant: z.string().min(1).max(200),
        expiresAt: z.number(),
        fileName: z.string().min(1).max(255),
        mimeType: z.string().min(1).max(120),
        byteSize: z.number().int().positive(),
        width: z.number().int().positive().nullable().optional(),
        height: z.number().int().positive().nullable().optional(),
        durationMs: z.number().int().positive().nullable().optional(),
        previewPath: z.string().max(500).nullable().optional(),
        /** A browser-made poster of a video or PDF (0056); checked by grant, then read back. */
        thumbnail: ThumbnailClaimBody.optional(),
        /** The live reading's relevance score (0057), sealed by /api/analyze for this path; opaque to the browser. */
        relevanceSeal: z.string().max(2000).nullable().optional(),
        analysis: Analysis.nullable(),
        analysisError: z.string().max(500).nullable().optional(),
        /** Sent on before the reading finished; read in the background (0032). */
        analysisPending: z.boolean().optional(),
        /** The contributor's correction of what the machine read. See 0030. */
        contributorText: z.object({
          summary: z.string().max(4000), background: z.string().max(12000).nullable(),
          keywords: z.array(z.string().max(200)),
          backgroundSources: z.array(z.object({ title: z.string().max(400), url: z.string().url().max(2000) })).max(6),
        }).optional(),
        corrected: z
          .object({
            ocrText: z.string().trim().max(20000).nullable(),
            transcript: z.string().trim().max(100000).nullable(),
          })
          .nullable()
          .optional(),
      }),
    )
    .min(1)
    .max(25),
});

/** Anyone may submit. Everything lands as pending, no exceptions. */
/**
 * Five minutes, for the one case that needs it: an item sent on before its
 * reading finished, read after the response has gone (0032). Everything else
 * this route does takes a second.
 */
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  const { t } = await getMessages();

  try {
    // Anonymous contribution is a product requirement; unlimited anonymous row
    // creation is not. Ten submissions in ten minutes is far more than a person
    // makes and far less than a script wants.
    const limit = rateLimit(`submit:${clientKey(request)}`, { limit: 10, windowMs: 10 * 60_000 });
    if (!limit.allowed) {
      return fail(429, 'rate_limited', t('err.tooManySubmissions', { seconds: limit.retryAfterSeconds }));
    }

    const parsed = Body.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);

    const body = parsed.data;
    if (body.collectorCreditRequired && !body.collectorName) return fail(400, 'invalid_request', t('public.collectorRequired')); 

    /*
     * Every file must be one this caller was given.
     *
     * Without it a submission could name another record's storage path, and if
     * a volunteer published that submission, the other record's file became
     * public with it.
     */
    const ungranted = body.files.find((file) => !verifyGrant(file.path, file.expiresAt, file.grant));
    if (ungranted) {
      return fail(403, 'forbidden', t('err.oneUploadNotOurs'));
    }
    const uploader = await getCurrentVolunteer();
    /*
     * Who the record belongs to (24.12.2026): any signed-in account, not only
     * experts — a contributor's upload is theirs (My Space, and the
     * own-duplicate check). Existing ownerless records are left as they are.
     * Expert-only behaviour below still keys on `uploader`.
     */
    const owner = uploader ?? await getCurrentProfile().catch(() => null);
    /*
     * A content expert's or an administrator's upload of a file the archive
     * already holds (21.12.2026, 0046): no second record. The three stages —
     * no text, the same text, new text kept for /review/duplicates. Anonymous
     * and pending contributors keep their flow: they never query the archive
     * (decision of PR #6), and a duplicate of theirs is flagged for experts
     * on the record as before.
     */
    const createStandardItem = async () => {
      const chosenKeywords = [...(body.contributorKeywords ?? []), ...body.suggestedKeywords];
      const expertKeywords = uploader ? await ensureKeywords(chosenKeywords) : null;
      return createItem({
        uploadedBy: owner?.id ?? null,
        ownDuplicateOwner: owner ? { id: owner.id, role: owner.role } : null,
        allowOwnDuplicates: body.allowOwnDuplicates === true,
        contributorLanguage: body.contributorLanguage ?? null,
        collectorName: body.collectorName || null,
        collectorCreditRequired: body.collectorCreditRequired,
        suggestedKeywords: uploader ? [] : body.suggestedKeywords,
        title: body.title,
        source: body.source?.trim() || null,
        sourceUrl: body.sourceUrl?.trim() || null,
        contributorEmail: body.contributorEmail?.trim() || null,
        contributorFullName: body.contributorFullName?.trim() || null,
        consentVersion: body.consentVersion,
        contributorDescription: body.contributorDescription?.trim() || null,
        contributorKeywords: expertKeywords ?? body.contributorKeywords ?? [],
        aiRating: body.aiRating ?? null,
        contributorFields: body.contributorFields ?? null,
        files: body.files.map((file) => ({
          storagePath: file.path,
          fileName: file.fileName,
          mimeType: file.mimeType,
          byteSize: file.byteSize,
          width: file.width ?? null,
          height: file.height ?? null,
          durationMs: file.durationMs ?? null,
          previewPath: file.previewPath ?? null,
          thumbnailPath: grantedThumbnail(file.thumbnail),
          // Only a seal /api/analyze made for this very file opens; anything else is no score.
          relevance: file.analysis ? openRelevanceSeal(file.relevanceSeal, file.path) : null,
          analysis: file.analysis as never,
          analysisError: file.analysisError ?? null,
          analysisPending: !file.analysis && file.analysisPending === true,
          // A correction only means something beside a reading. Without one there
          // is nothing to correct, and the text belongs in the description.
          contributorText: file.analysis ? file.contributorText : undefined,
          corrected: file.analysis
            ? { ocrText: file.corrected?.ocrText || null, transcript: file.corrected?.transcript || null }
            : null,
        })),
        // Experts only (see above); everyone else's upload is created as before.
        skipDuplicateFiles: Boolean(uploader),
      });
    };

    let item;
    try {
      item = await createStandardItem();
    } catch (error) {
      // Every file is already one of the uploader's own live records: nothing created, the copies removed.
      if (error instanceof OwnDuplicateRefused) return NextResponse.json(ownDuplicateRefusalBody(t('owndup.err.refused'), error.matches), { status: 409 });
      if (!(error instanceof AllFilesDuplicate) || !uploader) throw error;
      const duplicate = await recordDuplicateText({
        checksums: error.checksums, text: body.contributorDescription, source: 'standard', submittedBy: uploader.id,
      });
      if (duplicate.outcome === 'not_duplicate') throw error;
      return ok({ duplicate: { outcome: duplicate.outcome, itemIds: duplicate.itemIds } });
    }


    // The contributor's way back to this submission. Handed over on screen,
    // and sent to the address they gave as well, so closing the tab does not
    // lose it. The mail goes after the response: a slow mail server must not
    // hold up the screen that says the item arrived.
    /*
     * Files sent on before their reading finished (Inon, 25.09.2026). The item
     * is already in a Content Expert's queue; the reading follows it there.
     */
    const pendingPaths = new Set(body.files.filter((f) => !f.analysis && f.analysisPending).map((f) => f.path));
    if (pendingPaths.size) {
      const startedAt = Date.now();
      after(async () => {
        const { data: rows } = await createAdminSupabase()
          .from('item_files')
          .select('id, storage_path, file_name')
          .eq('item_id', item.id);
        const files = (rows ?? [])
          .filter((r) => pendingPaths.has(r.storage_path as string))
          .map((r) => ({ fileId: r.id as string, storagePath: r.storage_path as string, fileName: r.file_name as string }));
        await readInBackground(
          { itemId: item.id, title: item.title, known: body.known, communityHint: body.communityHint, language: body.language, files },
          startedAt,
        );
      });
    }

    const receipt = receiptFor(item.id);
    const to = body.contributorEmail?.trim();
    if (to) {
      const mail = receiptMail(to, item.title, `${siteUrl()}/receipt/${item.id}?t=${receipt}`);
      after(async () => {
        if (await sendMail(mail)) console.info('[mail] receipt sent', item.id);
      });
    }

    // And the moderators who asked to hear about new submissions, each in a
    // message of their own (see lib/mail/recipients.ts for who and why).
    after(async () => {
      try {
        const recipients = uploadRecipients(await readWatchers(), to ?? null);
        const reviewUrl = `${siteUrl()}/review/${item.id}`;
        const { count, error: duplicateError } = await createAdminSupabase().from('item_duplicates')
          .select('id', { count: 'exact', head: true }).is('resolved_at', null)
          .or(`item_id.eq.${item.id},other_item_id.eq.${item.id}`);
        if (duplicateError) throw duplicateError;
        const sent = await Promise.all(recipients.map((address) => sendMail(newSubmissionMail(address, item.title, reviewUrl, Boolean(count)))));
        if (recipients.length) console.info('[mail] new submission notices', item.id, `${sent.filter(Boolean).length}/${recipients.length}`);
      } catch (error) {
        console.error('[mail] new submission notices', item.id, error);
      }
    });
    return ok({ id: item.id, receipt }, { status: 201 });
  } catch (error) {
    return unexpected(error, '/api/items');
  }
}
