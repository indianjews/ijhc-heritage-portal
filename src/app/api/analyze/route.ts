import { sealRelevance } from '@/lib/ai/relevance-seal';
import { NextRequest, after } from 'next/server';
import { liveReadingGate } from '@/lib/ai/live-gate';
import { describeThrown, problemCode } from '@/lib/problems/code';
import { recordProblem } from '@/lib/problems/record';
import { z } from 'zod';
import { COMMUNITY_ORDER } from '@/lib/communities';
import { getAIProvider } from '@/lib/ai';
import { getMessages } from '@/lib/i18n';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { resolveMimeType } from '@/lib/files/detect';
import { readImageDimensions } from '@/lib/files/dimensions';
import { validateFile } from '@/lib/files/validate';
import { verifyGrant } from '@/lib/files/grant';
import { clientKey, rateLimit } from '@/lib/rate-limit';
import { makeRendition, needsRendition, renditionPath } from '@/lib/files/rendition';
import { mediaFacetFrom } from '@/lib/fields/suggestions';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { loadVocabulary } from '@/lib/vocabulary/load';

const Body = z.object({
  path: z.string().min(1).max(400),
  /** Proof from /api/uploads/sign or /api/links/ingest that this path is the caller's. */
  grant: z.string().min(1).max(200),
  expiresAt: z.number(),
  /**
   * Optional now. The contribution screen asks for a title but does not insist
   * on one, and an untitled file is still worth reading — the model is told
   * plainly that there is no title rather than being handed an empty string as
   * though it were one.
   */
  title: z.string().max(200).optional(),
  /**
   * What the contributor says they know. Given to the model as fact rather
   * than as a hint — they are holding the object and it is not.
   */
  known: z.string().max(2000).optional(),
  communityHint: z.enum(COMMUNITY_ORDER).optional(),
  /** Which language the reading should come back in. */
  language: z.string().max(40).optional(),
});

export const maxDuration = 300;

/**
 * Runs the AI pass over an already-uploaded file and returns suggestions for
 * the contributor to look at. Nothing is persisted here — the record is only
 * created when the contributor submits.
 *
 * Technical metadata in the response is measured from the bytes, never
 * produced by the model.
 */
/**
 * Whether the model refused for want of allowance rather than for a fault.
 *
 * Read off the error rather than guessed: a 429 from `generativelanguage`
 * carries `RESOURCE_EXHAUSTED` and the quota that was hit, and a contributor
 * deserves the difference between "broken" and "full".
 */
function outOfAllowance(error: unknown): boolean {
  const status = (error as { status?: number })?.status;
  const message = String((error as { message?: string })?.message ?? '');
  return status === 429 || /RESOURCE_EXHAUSTED|exceeded your current quota/i.test(message);
}

/**
 * What the model may spend, counted from the moment the request arrives.
 *
 * `maxDuration` is sixty seconds and it is enforced by killing the function.
 * A killed function does not answer with JSON: it answers with Vercel's own
 * "An error occurred…" page, and the upload screen reported that as
 * "Unexpected token 'A' … is not valid JSON" (Tirza, 22.09.2026). The model
 * stops at fifty, which leaves the rest of the handler room to answer properly.
 *
 * Raised on 24.09.2026 to 105 against 120. Measured live that day: with the
 * search allowance spent, Google took about twenty-five seconds to say so,
 * and the ordinary reading — now carrying the general description — did not
 * fit in the twenty that were left. The upload failed three times in a row
 * while the same file read in twenty-one seconds when search answered.
 *
 * And on 25.09.2026 the limit went altogether (Inon): the reading may take as
 * long as the platform allows a function, five minutes, less fifteen seconds
 * to answer in. What the contributor waits for is decided on the upload
 * screen instead - after fifty seconds they are asked whether to keep waiting
 * or to send the item on and let it be read in the background.
 */
const MODEL_DEADLINE_MS = 285_000;

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
    /*
     * The reader, before anything can be refused.
     *
     * A route handler has the cookie like any other server code — it simply
     * never asked for it, so every refusal from here arrived in English however
     * the contributor had set the archive. Being told, in a language you do not
     * read, that your file was rejected is being refused twice.
     */
  const { t } = await getMessages();

  try {
    /*
     * Two gates, and they close different doors.
     *
     * The limit caps what one caller can spend: every call here is a billed
     * model request plus, for a TIFF, a full decode. Without it an attacker
     * with one valid path could loop indefinitely on someone else's bill.
     *
     * The grant answers whose path it is. This handler reads storage with the
     * service-role client, so before it existed any object in the bucket —
     * including files on unpublished and rejected records — could be read back
     * with its OCR text by anyone who knew a path.
     */
    const limit = rateLimit(`analyse:${clientKey(request)}`, { limit: 20, windowMs: 60_000 });
    if (!limit.allowed) {
      return fail(429, 'rate_limited', t('err.tooManyReadings', { seconds: limit.retryAfterSeconds }));
    }

    const parsed = Body.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);

    if (!verifyGrant(parsed.data.path, parsed.data.expiresAt, parsed.data.grant)) {
      return fail(403, 'forbidden', t('err.uploadNotOurs'));
    }

    const admin = createAdminSupabase();
    const { data: blob, error } = await admin.storage.from('heritage').download(parsed.data.path);
    if (error || !blob) return fail(404, 'file_not_found', t('err.uploadNotFound'));

    const bytes = new Uint8Array(await blob.arrayBuffer());

    // The type the browser claimed is a claim; the first bytes are the fact.
    // This is the only point in the pipeline where the file's own content is
    // available, so it is where the type is settled — for validation, for the
    // dimension reader, and for what the contributor submits.
    const mimeType = resolveMimeType(bytes, blob.type || 'application/octet-stream');

    const rejection = validateFile({ mimeType, byteSize: bytes.byteLength });
    if (rejection) return fail(415, rejection.code, t(rejection.key, rejection.vars));

    const dimensions = readImageDimensions(bytes, mimeType);

    /*
     * A viewable copy, for the formats no browser renders.
     *
     * Made here because this is the one place in the pipeline that holds the
     * bytes, and made before the analysis so that a slow model does not delay
     * the contributor seeing their own scan. The master is untouched.
     *
     * `previewUrl` is signed and short-lived: the record does not exist yet, so
     * there is no file id to broker access through, and the contributor is the
     * only person who should see it before it is submitted.
     */
    let previewPath: string | null = null;
    let previewUrl: string | null = null;
    /** The master's size, when only the decoder could read it. */
    let decodedSize: { width: number; height: number } | null = null;

    if (needsRendition(mimeType)) {
      const rendition = await makeRendition(bytes);
      if (rendition) {
        if (rendition.sourceWidth && rendition.sourceHeight) {
          decodedSize = { width: rendition.sourceWidth, height: rendition.sourceHeight };
        }
        const target = renditionPath(parsed.data.path);
        const { error: renditionError } = await admin.storage
          .from('heritage')
          .upload(target, rendition.bytes, { contentType: rendition.mimeType, upsert: true });

        if (renditionError) {
          console.error('[analyze] rendition upload failed', renditionError);
        } else {
          previewPath = target;
          const { data: signed } = await admin.storage.from('heritage').createSignedUrl(target, 900);
          previewUrl = signed?.signedUrl ?? null;
        }
      }
    }

    /*
     * An address for the file itself, when no derivative was needed.
     *
     * The record does not exist yet, so there is no file id to broker access
     * through, and a captured web page has no local object URL the way a picked
     * file does. Without this the pre-review shows the reading of a lead image
     * and not the image. Short-lived and signed: the contributor is the only
     * person who should see it before it is submitted.
     */
    if (!previewUrl && mimeType.startsWith('image/')) {
      const { data: signed } = await admin.storage
        .from('heritage')
        .createSignedUrl(parsed.data.path, 900);
      previewUrl = signed?.signedUrl ?? null;
    }

    const provider = getAIProvider();

    /*
     * The day's limits, before the model is asked (15.12.2026): the hard USD
     * cap for everyone, and AI_DAILY_BUDGET for anyone who is not a content
     * expert or an administrator. Refused here, the contributor sees their own
     * file and a sentence saying why there is no reading, and can still send
     * the item; nothing is spent. The simulator spends nothing and is not held.
     */
    const gate = provider.isSimulated ? null : await liveReadingGate();
    if (gate) {
      return ok({
        analysis: null,
        simulated: false,
        aiStatus: gate,
        previewPath,
        previewUrl,
        error: gate === 'cap_reached' ? t('err.spendCap') : t('err.allowanceSpent'),
        metadata: { mimeType, byteSize: bytes.byteLength, ...(dimensions ?? decodedSize ?? {}) },
      });
    }

    /*
     * The archive's own subject list goes into the request.
     *
     * Read with the service-role client because the caller is an anonymous
     * contributor and `keywords` is public to read but this route holds no
     * session at all. It is the same list a volunteer sees, hung on the same
     * tree branches, so a term the model returns is a term the review screen
     * can offer without a translation step.
     *
     * A failure here is not worth losing the analysis over: an empty list means
     * the model falls back to free text, which is where it was before 0021.
     */
    const vocabulary = await loadVocabulary().catch((cause) => {
      console.error('[analyze] vocabulary unavailable, falling back to free text', cause);
      return [];
    });

    try {
      const analysis = await provider.analyze({
        bytes,
        mimeType,
        fileName: parsed.data.path.split('/').pop() ?? 'file',
        title: parsed.data.title ?? '',
        known: parsed.data.known,
        communityHint: parsed.data.communityHint,
        language: parsed.data.language,
        vocabulary,
        deadline: startedAt + MODEL_DEADLINE_MS,
        // The contributor chose to send the item on; the reading they left
        // runs again on the server with the item, so this one can stop.
        signal: request.signal,
      });

      /*
       * The media branch comes from the resolved MIME type, not from the model.
       *
       * It sits here rather than inside the provider because this is where the
       * file's own facts are established — the type was settled from the first
       * bytes a few lines above, beside the dimensions. Nothing measured is
       * ever asked of a model, and a value derived here cannot be wrong in the
       * way a 0.98 inference can.
       */
      const derived = mediaFacetFrom(mimeType);

      /*
       * The relevance score (0057) is for reviewers only, and this answer goes
       * to the contributor's browser. It leaves only as a sealed, path-bound
       * string the browser cannot read or alter, which /api/items opens.
       */
      // The reading's translations (0059) are for reviewers too, and a browser never supplies them: dropped here,
      // made for a live upload when a reviewer first opens it (auto-translation on /review/[id]).
      const { relevance, translations: _translations, ...reading } = analysis;
      void _translations;
      const relevanceSeal = relevance ? sealRelevance(parsed.data.path, relevance) : null;

      return ok({
        analysis: derived ? { ...reading, fields: [...reading.fields, derived] } : reading,
        relevanceSeal,
        simulated: provider.isSimulated,
        previewPath,
        previewUrl,
        metadata: { mimeType, byteSize: bytes.byteLength, ...(dimensions ?? decodedSize ?? {}) },
      });
    } catch (analysisError) {
      console.error('[analyze] provider failed', analysisError);
      /*
       * Handled, so `unexpected` never sees it — but this is the failure the
       * bug sheet hears about most (Tirza, 22.09), so it leaves a trace too
       * and the contributor gets the code to quote (0031).
       */
      const problem = problemCode();
      const described = describeThrown(analysisError);
      after(() =>
        recordProblem({ code: problem, source: 'server', place: '/api/analyze (reading)', message: described.message, detail: described.detail }),
      );
      return ok({
        analysis: null,
        simulated: provider.isSimulated,
        // The rendition was made before the model was asked, so a failed
        // analysis still leaves the contributor looking at their own scan.
        previewPath,
        previewUrl,
        /*
         * Two different sentences, because they are two different situations
         * and the contributor can act on one of them.
         *
         * "Did not respond" was what this said for everything, and on
         * 06.09.2026 it said it while the service was answering perfectly
         * well and saying *no*: the day's allowance was gone. Telling somebody
         * a thing is broken when it is merely full is the same fault this
         * archive keeps finding in itself — a system reporting a state it is
         * not in.
         */
        error: `${outOfAllowance(analysisError) ? t('err.allowanceSpent') : t('err.noResponse')} (${problem})`,
        metadata: { mimeType, byteSize: bytes.byteLength, ...(dimensions ?? decodedSize ?? {}) },
      });
    }
  } catch (error) {
    return unexpected(error, '/api/analyze');
  }
}
