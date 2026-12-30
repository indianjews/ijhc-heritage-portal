import 'server-only';
import { EMPTY_RELEVANCE, relevanceColumns } from '@/lib/ai/relevance';
import { isMigrationMissing } from '@/lib/batches/errors';
import { RUN_DEADLINE_MS } from './ai-queue-policy';
import { isSpendCapReached } from '@/lib/ai/spend';
import { QUEUE_AUTO_RETRIES, isTransientAiError } from '@/lib/ai/model-errors';
import { failureText, reasonFromError } from '@/lib/ai/reading-status';
import { getAIProvider } from '@/lib/ai';
import { resolveMimeType } from '@/lib/files/detect';
import { readImageDimensions } from '@/lib/files/dimensions';
import { makeRendition, needsRendition, renditionPath } from '@/lib/files/rendition';
import { fieldDef, isValidValue } from '@/lib/fields/registry';
import { mediaFacetFrom } from '@/lib/fields/suggestions';
import { describeThrown, problemCode } from '@/lib/problems/code';
import { recordProblem } from '@/lib/problems/record';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { loadVocabulary } from '@/lib/vocabulary/load';
import { recordCandidates } from '@/lib/vocabulary/mutations';

/**
 * Reading an item that was sent on before its reading finished (0032).
 *
 * Inon, 25.09.2026: when the machine takes longer than fifty seconds the
 * contributor may send the item straight to a Content Expert, skipping the
 * pre-review, and let the reading go on by itself. This is "by itself". It
 * runs on the server after the item is saved, reads each file the way
 * /api/analyze does, and finishes the `ai_analyses` row the item was saved
 * with as `pending`.
 *
 * The rules do not change because nobody is watching: the output goes to
 * `ai_analyses` and to `ai` rows in `item_fields`, never to `items` (rule 1);
 * the 70% gate has already run inside the provider; and a proposal a person
 * made first is never overwritten — the insert skips any field that already
 * has a row.
 */

export interface PendingFile {
  fileId: string;
  storagePath: string;
  fileName: string;
  analysisId?: string;
  retryCount?: number;
  lastRetryAt?: string;
}

export interface PendingReading {
  itemId: string;
  title: string;
  known?: string;
  communityHint?: string;
  language?: string;
  /** Recordings on the record that the model is not sent (bulk upload queue). */
  attachedMedia?: import('@/lib/ai/prompt').AttachedMedia;
  /** Archive upload: the folder path and whether `known` is the .txt (0044). */
  archiveContext?: import('@/lib/ai/prompt').ArchiveContext;
  /**
   * The quiet-hours queue only: after a transient failure (an empty answer
   * for no stated reason, 429, 5xx, the network, a timeout), put the reading
   * back in the queue for the next run instead of failing it — up to
   * QUEUE_AUTO_RETRIES times, counted in `retry_count`.
   */
  autoRetry?: boolean;
  files: PendingFile[];
}

/** Five minutes is the platform's limit for the route that calls this; keep a margin. */
export const BACKGROUND_BUDGET_MS = RUN_DEADLINE_MS;

export async function readInBackground(job: PendingReading, startedAt = Date.now()): Promise<void> {
  const admin = createAdminSupabase();
  const provider = getAIProvider();
  const vocabulary = await loadVocabulary().catch(() => []);
  const deadline = startedAt + BACKGROUND_BUDGET_MS;
  let firstCommunity: string | null = null;

  for (const file of job.files) {
    try {
      const { data: blob, error } = await admin.storage.from('heritage').download(file.storagePath);
      if (error || !blob) throw new Error(`The file was not found in storage: ${file.storagePath}`);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const mimeType = resolveMimeType(bytes, blob.type || 'application/octet-stream');

      // What the browser could not measure, measured now from the bytes.
      const measured: Record<string, unknown> = { mime_type: mimeType, byte_size: bytes.byteLength };
      const dimensions = readImageDimensions(bytes, mimeType);
      if (dimensions) Object.assign(measured, { width: dimensions.width, height: dimensions.height });

      if (needsRendition(mimeType)) {
        const rendition = await makeRendition(bytes);
        if (rendition) {
          const target = renditionPath(file.storagePath);
          const { error: up } = await admin.storage
            .from('heritage')
            .upload(target, rendition.bytes, { contentType: rendition.mimeType, upsert: true });
          if (!up) measured.preview_path = target;
          if (rendition.sourceWidth && rendition.sourceHeight && !dimensions) {
            Object.assign(measured, { width: rendition.sourceWidth, height: rendition.sourceHeight });
          }
        }
      }
      await admin.from('item_files').update(measured).eq('id', file.fileId);

      const analysis = await provider.analyze({
        bytes,
        mimeType,
        fileName: file.fileName,
        title: job.title,
        known: job.known,
        communityHint: job.communityHint,
        language: job.language,
        attachedMedia: job.attachedMedia,
        archiveContext: job.archiveContext,
        vocabulary,
        deadline,
      });
      const derived = mediaFacetFrom(mimeType);
      const fields = derived ? [...analysis.fields, derived] : analysis.fields;

      const values = {
          provider: analysis.provider,
          model: analysis.model,
          status: 'succeeded',
          error: null,
          summary: analysis.summary,
          keywords: analysis.keywords,
          language: analysis.language,
          confidence: analysis.confidence,
          ocr_text: analysis.ocrText,
          transcript: analysis.transcript,
          suggested_community: analysis.suggestedCommunity,
          suggested_period: analysis.suggestedPeriod,
          suggested_origin: analysis.suggestedOrigin,
          reasoning: analysis.reasoning,
          evidence: analysis.evidence,
          off_topic: analysis.offTopic,
          off_topic_reason: analysis.offTopicReason,
          raw: analysis.raw,
        };
      // The relevance score (0057), refreshed with every reading — and none
      // left over from an older one when this reading gave none.
      const relevance = analysis.relevance ? relevanceColumns(analysis.relevance) : EMPTY_RELEVANCE;
      const complete = (row: Record<string, unknown>) => {
        let query = admin.from('ai_analyses').update(row, { count: 'exact' })
          .eq('item_id', job.itemId)
          .eq('file_id', file.fileId);
        if (file.analysisId) query = query.eq('id', file.analysisId).eq('retry_count', file.retryCount!).eq('last_retry_at', file.lastRetryAt!);
        return query;
      };
      // The reading's own Hebrew and English (0059), refreshed too: null when this reading gave none.
      const translations = { translations: analysis.translations ?? null };
      let { error: completionError, count: completed } = await complete({ ...values, ...relevance, ...translations });
      // Before 0059, then before 0057: the reading is saved without what the database cannot hold yet.
      if (completionError && isMigrationMissing(completionError)) ({ error: completionError, count: completed } = await complete({ ...values, ...relevance }));
      if (completionError && isMigrationMissing(completionError)) ({ error: completionError, count: completed } = await complete(values));
      if (completionError) throw completionError;
      // A newer lease owns this reading now: do not append stale field
      // suggestions or vocabulary proposals after our guarded update lost.
      if (completed === 0) continue;

      await writeMachineFields(job.itemId, fields);
      firstCommunity ??= analysis.suggestedCommunity ?? null;
      await recordCandidates(analysis.newTerms ?? [], (firstCommunity as never) ?? null, job.itemId, {
        offTopic: analysis.offTopic,
      });
    } catch (error) {
      // The day's spend cap (0045) is not a fault of this file: put the reading
      // back in the queue, where the next run after midnight picks it up.
      if (isSpendCapReached(error)) {
        let requeue = admin.from('ai_analyses').update({ status: 'queued', error: null })
          .eq('item_id', job.itemId).eq('file_id', file.fileId);
        if (file.analysisId) requeue = requeue.eq('id', file.analysisId).eq('retry_count', file.retryCount!).eq('last_retry_at', file.lastRetryAt!);
        await requeue;
        continue;
      }
      const code = problemCode();
      const described = describeThrown(error);
      const attempt = (file.retryCount ?? 0) + 1;
      const again = Boolean(job.autoRetry && file.analysisId) && isTransientAiError(error) && attempt <= QUEUE_AUTO_RETRIES;
      console.error('[background-reading]', job.itemId, file.fileId, again ? `(attempt ${attempt} of ${QUEUE_AUTO_RETRIES + 1} failed; back in the queue)` : '', error);
      // Every failure leaves its code and its reasons in the problem log, retried or not.
      await recordProblem({
        code,
        source: 'server',
        place: again ? 'background reading (will retry)' : 'background reading',
        path: `/review/${job.itemId}`,
        message: described.message,
        detail: described.detail,
      });
      if (again) {
        // Back in the queue, under the same lease as a completion would use:
        // the next run reads it again, with every budget and the time guard.
        const { error: requeueError } = await admin.from('ai_analyses')
          .update({
            status: 'queued',
            retry_count: attempt,
            error: `A temporary failure; trying again in the next run (attempt ${attempt + 1} of ${QUEUE_AUTO_RETRIES + 1}, ${code}).`,
          })
          .eq('item_id', job.itemId).eq('file_id', file.fileId)
          .eq('id', file.analysisId!).eq('retry_count', file.retryCount!).eq('last_retry_at', file.lastRetryAt!);
        if (requeueError) throw requeueError;
        continue;
      }
      let failure = admin
        .from('ai_analyses')
        // The reason, as a short tag the screens turn into plain words; the
        // full diagnostic stays in the problem log under the same code.
        .update({ status: 'failed', error: failureText(code, reasonFromError(error, isTransientAiError(error))) })
        .eq('item_id', job.itemId)
        .eq('file_id', file.fileId);
      if (file.analysisId) failure = failure.eq('id', file.analysisId).eq('retry_count', file.retryCount!).eq('last_retry_at', file.lastRetryAt!);
      const { error: failureError } = await failure;
      if (failureError) throw failureError;
    }
  }
}

/**
 * The machine's field suggestions, as `ai` proposals.
 *
 * Only the fields that do not own a column on `items` — those live in
 * `ai_analyses` already — and never over a row that exists: an earlier file
 * of the same record, or a person, got there first.
 */
async function writeMachineFields(
  itemId: string,
  fields: { key: string; value: string; confidence: number; basis: string; note: string | null }[],
): Promise<void> {
  const rows = fields
    .filter((f) => {
      const def = fieldDef(f.key);
      return def && !def.column && isValidValue(f.key, f.value.trim());
    })
    .map((f) => ({
      item_id: itemId,
      field_key: f.key,
      value: f.value.trim(),
      source: 'ai',
      confidence: f.confidence,
      basis: f.basis,
      note: f.note,
    }));
  if (!rows.length) return;
  const { error } = await createAdminSupabase()
    .from('item_fields')
    .upsert(rows, { onConflict: 'item_id,field_key', ignoreDuplicates: true });
  if (error) console.error('[background-reading] field insert failed', error);
}
