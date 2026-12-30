import 'server-only';
import { findOwnDuplicates } from '@/lib/items/duplicate-queries';
import type { OwnDuplicate } from '@/lib/files/own-duplicates';
import { AllFilesDuplicate, findArchivedChecksums } from '@/lib/upload/duplicates';
import { splitDuplicates } from '@/lib/upload/duplicate-split';
import { getCurrentVolunteer } from '@/lib/supabase/server';
import { CollectorInput, type CorrectionChanges, type FeedbackKind, type ReportReason } from './public-input';
import { tokenHash, verifyPublicToken } from './public-tokens';
import { storedChecksum } from '@/lib/files/server-hash';
import { checkStoredThumbnail, removeThumbnails } from '@/lib/files/thumbnails-server';
import { wantsThumbnail } from '@/lib/files/thumbnails';
import { relevanceColumns, type Relevance } from '@/lib/ai/relevance';
import { isMigrationMissing } from '@/lib/batches/errors';
import { retryOneReading } from './retry-reading';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { createServerSupabase } from '@/lib/supabase/server';
import type { AnalysisResult } from '@/lib/ai';
import { fieldDef, isValidValue } from '@/lib/fields/registry';
import { mergeSuggestions } from '@/lib/fields/suggestions';
import { registerContributor } from '@/lib/contributors';
import { canEditRecord } from './edit-permission';
import { recordCandidates, recordContributorCandidates } from '@/lib/vocabulary/mutations';
import { canTransition } from './status';
import { verifyReceipt } from './receipt';
import { DraftPayload } from './draft-schema';
import { acceptCandidate, declineCandidate } from '@/lib/vocabulary/mutations';
import { readReviewCandidates } from './queries';
import { ContributorEdit } from './contributor-edit';
import type { AccessLevel, Community, Item, ItemCategory, ItemStatus } from '@/lib/types';

export async function saveCollector(itemId: string, input: unknown): Promise<boolean> {
  if (!await getCurrentVolunteer()) return false;
  const parsed = CollectorInput.safeParse(input);
  if (!parsed.success) return false;
  const { data, error } = await (await createServerSupabase()).from('items')
    .update({ collector_name: parsed.data.collectorName || null, collector_credit_required: parsed.data.collectorCreditRequired })
    .eq('id', itemId).is('deleted_at', null).select('id').maybeSingle();
  if (error) throw error;
  return Boolean(data);
}
export async function createPublicFeedback(input: {
  id: string; itemId: string; kind: FeedbackKind; anonymous: boolean;
  name: string; email: string; body: string; changes?: CorrectionChanges; objectionToken?: string; reason?: ReportReason;
  /** The signed-in account that wrote it (0052), or null; never shown, compared with the item's owner. */
  authorId?: string | null;
}) {
  const admin = createAdminSupabase();
  const { data: visible, error: readError } = await admin.from('items').select('id')
    .eq('id', input.itemId).eq('status', 'accepted').eq('access', 'public').not('category', 'is', null).is('deleted_at', null).maybeSingle();
  if (readError) throw readError;
  if (!visible) return false;
  const identity = { anonymous: input.anonymous };
  const author = input.authorId ? { author_id: input.authorId } : {};
  if (input.kind === 'report') {
    // Private (0042): experts only, never on the record page.
    const { error } = await admin.from('record_reports').insert({ ...identity, id: input.id, item_id: input.itemId,
      reason: input.reason, body: input.body || null,
      reporter_name: input.anonymous ? null : input.name, reporter_email: input.anonymous ? null : input.email });
    if (error) throw error;
    return true;
  }
  const { error } = input.kind === 'comment'
    ? await admin.from('record_comments').insert({ ...identity, ...author, id: input.id, item_id: input.itemId,
      author_name: input.anonymous ? null : input.name, author_email: input.anonymous ? null : input.email, body: input.body })
    : await admin.from('record_corrections').insert({ ...identity, ...author, id: input.id, item_id: input.itemId,
      proposer_name: input.anonymous ? null : input.name, proposer_email: input.anonymous ? null : input.email,
      note: input.body || null, changes: input.changes, objection_token_hash: tokenHash(input.objectionToken!) });
  if (error) throw error;
  return true;
}
export async function moderateRecordComment(itemId: string, id: string, hidden: boolean) {
  const actor = await getCurrentVolunteer();
  if (!actor) return false;
  const { data, error } = await (await createServerSupabase()).from('record_comments')
    .update({ hidden_at: hidden ? new Date().toISOString() : null, hidden_by: hidden ? actor.id : null })
    .eq('id', id).eq('item_id', itemId).select('id').maybeSingle();
  if (error) throw error;
  return Boolean(data);
}
/** An expert closes a private report. RLS (0042) requires it open and stamps the decider. */
export async function decideRecordReport(id: string, status: 'resolved' | 'dismissed') {
  const actor = await getCurrentVolunteer();
  if (!actor) return false;
  const { data, error } = await (await createServerSupabase()).from('record_reports')
    .update({ status, decided_at: new Date().toISOString(), decided_by: actor.id })
    .eq('id', id).eq('status', 'open').select('id').maybeSingle();
  if (error) throw error;
  return Boolean(data);
}
export async function decideRecordCorrection(id: string, accept: boolean, objectionAt: string | null) {
  if (!await getCurrentVolunteer()) return false;
  const { data, error } = await (await createServerSupabase()).rpc('decide_record_correction',
    { p_id: id, p_accept: accept, p_objection_at: objectionAt });
  if (error) throw error;
  return data === true;
}
export async function objectToCorrection(id: string, token: string, note: string) {
  if (!verifyPublicToken('objection', id, token) || note.length > 2000) return false;
  const { data, error } = await createAdminSupabase().from('record_corrections')
    .update({ objection_at: new Date().toISOString(), objection_note: note.trim() || null })
    .eq('id', id).eq('objection_token_hash', tokenHash(token)).eq('status', 'pending')
    .is('objection_at', null).select('id').maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

/** Inon's 08.10.2026 decision: one signed receipt may edit only a live pending item. */
export async function editContributorItem(itemId: string, token: unknown, input: unknown) {
  // Before even creating the privileged client, including for direct callers.
  if (!verifyReceipt(itemId, token)) return { ok: false, code: 'forbidden' } as const;
  const parsed = ContributorEdit.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_request' } as const;
  const admin = createAdminSupabase();
  const changes = {
    title: parsed.data.title,
    contributor_description: parsed.data.contributorDescription || null,
  };
  // The predicate is in the UPDATE: a review/bin committed since the route's
  // read prevents the write, including after waiting for the review's row lock.
  const { data, error } = await admin.from('items').update(changes)
    .eq('id', itemId).eq('status', 'pending').is('deleted_at', null)
    .select('id').maybeSingle();
  if (error) throw error;
  if (!data) return { ok: false, code: 'edit_closed' } as const;

  // Reuse the existing edited action and JSON changes; no new schema value.
  // As with reviewItem, this audit append follows the committed item update.
  try {
    const { error: auditError } = await admin.from('item_events').insert({
      item_id: itemId, actor_id: null, action: 'edited',
      changes: { ...changes, edited_by: 'contributor' },
    });
    if (auditError) console.error('[items] contributor edit audit failed', auditError);
  } catch (auditError) {
    console.error('[items] contributor edit audit failed', auditError);
  }
  return { ok: true } as const;
}

/**
 * A contributor's own pending item (0052): their words, or a deletion request.
 * The route checked ownership and status; the UPDATE checks both again, so an
 * expert's review committed in between wins and this changes nothing.
 * Returns false when the item is no longer theirs-and-pending.
 */
export async function updateMyPendingItem(itemId: string, ownerId: string, body: import('./my-items').MyItemPatchBody): Promise<boolean> {
  const admin = createAdminSupabase();
  const changes = body.mode === 'edit'
    ? {
      title: body.title, contributor_description: body.notes || null, period: body.period || null,
      // Never keywords or contributor_keywords: tags stay as they are (24.12.2026).
      origin_place: body.place || null, community: body.community,
    }
    : body.mode === 'deleteRequest'
      ? { contributor_delete_requested: true, contributor_delete_note: body.note, contributor_delete_requested_at: new Date().toISOString() }
      : { contributor_delete_requested: false, contributor_delete_note: null, contributor_delete_requested_at: null };
  const { data, error } = await admin.from('items').update(changes)
    .eq('id', itemId).eq('status', 'pending').is('deleted_at', null)
    .or(`attributed_user_id.eq.${ownerId},and(attributed_user_id.is.null,uploaded_by.eq.${ownerId})`)
    .select('id').maybeSingle();
  if (error) throw error;
  if (!data) return false;
  const { error: auditError } = await admin.from('item_events').insert({
    item_id: itemId, actor_id: ownerId, action: 'edited',
    changes: { ...changes, edited_by: 'contributor', mode: body.mode },
  });
  if (auditError) console.error('[items] my-item audit failed', auditError);
  return true;
}

/**
 * Who an item belongs to (0052), set by an expert or administrator: one item,
 * or every item of a batch with the batch itself. Null clears it (the item
 * belongs to its uploader again).
 */
export async function setItemAttribution(itemId: string, attributedUserId: string | null, actorId: string): Promise<boolean> {
  const admin = createAdminSupabase();
  const { data, error } = await admin.from('items').update({ attributed_user_id: attributedUserId })
    .eq('id', itemId).is('deleted_at', null).select('id').maybeSingle();
  if (error) throw error;
  if (!data) return false;
  const { error: auditError } = await admin.from('item_events').insert({
    item_id: itemId, actor_id: actorId, action: 'edited', changes: { attributed_user_id: attributedUserId },
  });
  if (auditError) console.error('[items] attribution audit failed', auditError);
  return true;
}

export async function setBatchAttribution(batchId: string, attributedUserId: string | null): Promise<{ items: number } | null> {
  const admin = createAdminSupabase();
  const { data: batch, error } = await admin.from('archive_batches').update({ attributed_user_id: attributedUserId })
    .eq('id', batchId).select('id').maybeSingle();
  if (error) throw error;
  if (!batch) return null;
  const { data: items, error: itemsError } = await admin.from('items').update({ attributed_user_id: attributedUserId })
    .eq('archive_batch_id', batchId).is('deleted_at', null).select('id');
  if (itemsError) throw itemsError;
  return { items: items?.length ?? 0 };
}

export interface CreateFileInput {
  storagePath: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  /** Where the viewable derivative was stored, for masters browsers cannot show. */
  previewPath: string | null;
  /**
   * A poster the uploader's browser drew for a video or PDF (0056), already
   * checked against its grant by the route. Read back here before it is kept.
   */
  thumbnailPath?: string | null;
  /**
   * The live reading's relevance score (0057), opened from its seal by the
   * route — never anything a browser sent in the clear. Reviewers only.
   */
  relevance?: Relevance | null;
  /** What the model said about this file. One analysis per file. */
  analysis: AnalysisResult | null;
  analysisError: string | null;
  /**
   * What the contributor says the file reads, where the machine got it wrong.
   * Stored beside the model's text in `ai_analyses`, never over it. See 0030.
   */
  contributorText?: import('@/lib/ai/replace-text').ContributorText;
  corrected?: { ocrText: string | null; transcript: string | null } | null;
  /**
   * Sent on before its reading finished (0032). Its analysis row is saved as
   * `pending` and finished in the background — see background-reading.ts.
   */
  analysisPending?: boolean;
  /**
   * Queued for the quiet-hours reading (0041): saved as `queued`, read later by
   * /api/cron/process-pending-ai. Used by the content experts' bulk upload.
   */
  analysisQueued?: boolean;
  /** No analysis row at all: a video in a bulk upload, which the model is never sent. */
  noAnalysis?: boolean;
}

export interface CreateItemInput {
  uploadedBy?: string | null;
  /** Collection Upload for a donor (0052): the account the item belongs to; set only from a batch or draft an expert attributed. */
  attributedUserId?: string | null;
  contributorLanguage?: string | null;
  collectorName?: string | null;
  collectorCreditRequired?: boolean;
  suggestedKeywords?: string[];
  title: string;
  source: string | null;
  /** Set only by link ingestion. A contributor never types this. */
  sourceUrl: string | null;
  /** Unverified, grants nothing. Lets a volunteer come back with a question. */
  contributorEmail: string | null;
  /**
   * The version of the handling notice on screen when they agreed. Stamped on
   * the record, because the question years later is what *this* contributor was
   * told, not what the site says today.
   */
  consentVersion: string;
  /**
   * Asked for at upload so that the surname can help place the material. A
   * claim a stranger typed, not a verified identity, and optional like the
   * address.
   */
  contributorFullName: string | null;
  /** The contributor's own words, kept apart from what a reviewer approves. */
  contributorDescription: string | null;
  contributorKeywords: string[];
  /** The user's answer to "how accurate was the reading", 1-5, or null. See 0033. */
  aiRating?: number | null;
  /**
   * The row-held tree fields as the contributor left the pre-review: the
   * machine's suggestions they kept, the ones they corrected, and any they
   * added from the picklist. Null when the screen never showed them, which is
   * not the same as an empty list — an empty list means they cleared every one.
   */
  contributorFields: { key: string; value: string; source?: 'contributor'; note?: string | null }[] | null;
  /**
   * The first is the primary — the cover of the record. At least one, unless
   * `sourceUrl` is set (a YouTube-only item from the bulk upload).
   */
  files: CreateFileInput[];
  /** The archive batch this item belongs to (/archive-upload, 0044). */
  archiveBatchId?: string | null;
  /**
   * The sanitised folder it came from (0044). Stored apart from `items`, in
   * item_archive_paths, because every column of a published row is public.
   */
  folderPath?: string | null;
  /**
   * Leave out every file the archive already holds (a live record's file, or
   * one queued for reading), and any repeated within this item; throws
   * AllFilesDuplicate when none is left. The archive upload (15.12.2026).
   */
  skipDuplicateFiles?: boolean;
  /**
   * The signed-in uploader, for the own-duplicate backstop (24.12.2026): if
   * every file is already in one of their own live records and they did not
   * choose `allowOwnDuplicates`, nothing is created (OwnDuplicateRefused) and
   * the just-uploaded copies are removed from storage.
   */
  ownDuplicateOwner?: { id: string; role: string } | null;
  allowOwnDuplicates?: boolean;
  /**
   * Set only by publishing a staging draft (src/lib/staging/publish.ts): the
   * category and vocabulary terms an expert chose while organising it. The
   * record still enters as `pending` and goes through review; the AI never
   * writes these columns (its reading goes to ai_analyses / item_fields).
   */
  category?: ItemCategory | null;
  keywords?: string[];
  /** A dating the uploader entered (bulk upload by a content expert). Never the model's. */
  period?: string | null;
}

/**
 * Creates a submission.
 *
 * Runs with the service-role client because anonymous contribution is a product
 * requirement while the anon database role stays read-only. That makes this
 * function the enforcement point, so it does two things unconditionally:
 * status is 'pending', and AI output is written to ai_analyses, never to items.
 *
 * The contributor's own description and tags are a third thing again — their
 * words, in their own columns, for a reviewer to weigh. Accepting the machine's
 * text unchanged in the upload screen does not make it the record.
 */
/** Every file is already in one of the uploader's own live records, and they did not ask to upload anyway. */
/** `raw` as a browser sent it, less any `relevance` key: a score only ever comes through its seal. */
function withoutRelevance(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const copy = { ...(raw as Record<string, unknown>) };
  delete copy.relevance;
  delete copy.translations; // reviewers' translations (0059) are made on the server, never taken from a browser
  return copy;
}

export class OwnDuplicateRefused extends Error {
  constructor(readonly matches: OwnDuplicate[]) {
    super('own_duplicate');
  }
}

export async function createItem(input: CreateItemInput): Promise<Item & { skippedDuplicates?: string[] }> {
  const admin = createAdminSupabase();

  if (!input.files.length && !input.sourceUrl) throw new Error('A submission needs at least one file.');
  // Sequential downloads keep the memory ceiling at one 50 MB original.
  // Fail before creating the item if storage cannot supply authoritative bytes.
  let checksums: string[] = [];
  for (const file of input.files) checksums.push(await storedChecksum(file.storagePath));

  // The uploader's own copies first (checked against the bytes in storage).
  if (input.ownDuplicateOwner && !input.allowOwnDuplicates && input.files.length) {
    const own = await findOwnDuplicates(checksums, input.ownDuplicateOwner);
    const held = new Set(own.map((match) => match.checksum));
    if (checksums.every((checksum) => held.has(checksum))) {
      const paths = input.files.flatMap((file) => [file.storagePath, file.previewPath, file.thumbnailPath].filter((path): path is string => Boolean(path)));
      // Best effort: they were uploaded for a record that will not exist.
      await admin.storage.from('heritage').remove(paths).catch((error: unknown) => console.error('[items] own duplicate copies not removed', error));
      throw new OwnDuplicateRefused(own);
    }
  }

  // Checked against the bytes in storage, not a checksum the browser sent.
  const skippedDuplicates: string[] = [];
  if (input.skipDuplicateFiles && input.files.length) {
    const { keep, skipped } = splitDuplicates(checksums, await findArchivedChecksums(checksums));
    skippedDuplicates.push(...skipped.map((index) => input.files[index].fileName));
    if (skipped.length) {
      const dropped = skipped.flatMap((index) => [input.files[index].storagePath, input.files[index].thumbnailPath].filter((path): path is string => Boolean(path)));
      // The copies were uploaded before the check; they belong to nothing now.
      await admin.storage.from('heritage').remove(dropped).catch((error: unknown) => console.error('[items] duplicate copies not removed', error));
      if (!keep.length) throw new AllFilesDuplicate(skippedDuplicates, checksums);
      input = { ...input, files: keep.map((index) => input.files[index]) };
      checksums = keep.map((index) => checksums[index]);
    }
  }

  /*
   * Who this is from, before the record exists.
   *
   * One row per person in `contributors`, so four submissions from one address
   * are four submissions from one person rather than four unrelated rows — and
   * so that the families a volunteer ties to that address are known the next
   * time they send something. The name is what they typed; it is a claim, and
   * it only ever fills a blank.
   */
  const contributor = input.contributorEmail
    ? await registerContributor(input.contributorEmail, input.contributorFullName)
    : null;

  const { data: item, error: itemError } = await admin
    .from('items')
    .insert({
      uploaded_by: input.uploadedBy ?? null,
      ...(input.attributedUserId ? { attributed_user_id: input.attributedUserId } : {}),
      contributor_language: input.contributorLanguage ?? null,
      collector_name: input.collectorName ?? null,
      collector_credit_required: input.collectorCreditRequired ?? false,
      title: input.title,
      // Deliberately not set: the reviewer catalogues it, with the model's
      // suggestion one click away in the workbench.
      source: input.source,
      source_url: input.sourceUrl,
      contributor_id: contributor?.id ?? null,
      consent_version: input.consentVersion,
      consent_at: new Date().toISOString(),
      contributor_description: input.contributorDescription,
      contributor_keywords: input.contributorKeywords,
      ...(input.period !== undefined ? { period: input.period } : {}),
      ...(input.archiveBatchId ? { archive_batch_id: input.archiveBatchId } : {}),
      ...(input.category ? { category: input.category } : {}),
      ...(input.keywords?.length ? { keywords: input.keywords } : {}),
      status: 'pending',
      access: 'public',
    })
    .select()
    .single();

  if (itemError) throw itemError;

  /*
   * Posters (0056): kept only if what was stored really is a small JPEG/WebP
   * and the file is a video or PDF; otherwise removed, and the file has none.
   */
  const posters = await Promise.all(input.files.map(async (file) =>
    file.thumbnailPath && wantsThumbnail(file.mimeType) && await checkStoredThumbnail(file.thumbnailPath) ? file.thumbnailPath : null));
  await removeThumbnails(input.files.map((file, index) => (file.thumbnailPath && !posters[index] ? file.thumbnailPath : null)));
  const fileRows = input.files.map((file, index) => ({
        item_id: item.id,
        storage_path: file.storagePath,
        file_name: file.fileName,
        mime_type: file.mimeType,
        byte_size: file.byteSize,
        checksum: checksums[index],
        width: file.width,
        height: file.height,
        duration_ms: file.durationMs,
        preview_path: file.previewPath,
        position: index,
        is_primary: index === 0,
        // Only when there is one, so a database without 0056 takes every other upload as before.
        ...(posters[index] ? { thumbnail_path: posters[index] } : {}),
      }));
  let { data: files, error: fileError } = !input.files.length ? { data: [], error: null } : await admin
    .from('item_files').insert(fileRows).select();
  if (fileError && (fileError as { code?: string }).code === '42703' && posters.some(Boolean)) {
    // 0056 not applied yet: keep the upload, drop the posters.
    await removeThumbnails(posters);
    ({ data: files, error: fileError } = await admin.from('item_files')
      .insert(fileRows.map((row) => { const copy: Record<string, unknown> = { ...row }; delete copy.thumbnail_path; return copy; })).select());
  }

  if (fileError) {
    // Leave nothing half-created: a record with no file is unreviewable.
    await removeThumbnails(posters);
    await admin.from('items').delete().eq('id', item.id);
    throw fileError;
  }

  if (input.folderPath) {
    const { error: pathError } = await admin.from('item_archive_paths').insert({ item_id: item.id, folder_path: input.folderPath });
    if (pathError) {
      // The reading's context is part of what was asked for; the uploader can retry.
      await admin.from('items').delete().eq('id', item.id);
      throw pathError;
    }
  }

  // One analysis row per file, tied to the file it looked at. Page four's OCR
  // belongs to page four.
  const byPath = new Map((files ?? []).map((f) => [(f as { storage_path: string }).storage_path, f]));

  const analyses = input.files.filter((file) => !file.noAnalysis).map((file) => {
    const row = byPath.get(file.storagePath) as { id: string } | undefined;
    return {
      item_id: item.id,
      file_id: row?.id ?? null,
      provider: file.analysis?.provider ?? 'none',
      model: file.analysis?.model ?? 'none',
      status: file.analysis ? 'succeeded' : file.analysisQueued ? 'queued' : file.analysisPending ? 'pending' : 'failed',
      error: file.analysisPending || file.analysisQueued ? null : file.analysisError,
      summary: file.analysis?.summary ?? null,
      keywords: file.analysis?.keywords ?? [],
      language: file.analysis?.language ?? null,
      confidence: file.analysis?.confidence ?? null,
      ocr_text: file.analysis?.ocrText ?? null,
      transcript: file.analysis?.transcript ?? null,
      // No `corrected_by`: the contributor has no account. A correction with
      // nobody named is the contributor's, and the review screen says so.
      ocr_text_corrected: file.corrected?.ocrText ?? null,
      transcript_corrected: file.corrected?.transcript ?? null,
      corrected_at: file.corrected?.ocrText || file.corrected?.transcript ? new Date().toISOString() : null,
      suggested_community: file.analysis?.suggestedCommunity ?? null,
      suggested_period: file.analysis?.suggestedPeriod ?? null,
      suggested_origin: file.analysis?.suggestedOrigin ?? null,
      reasoning: file.analysis?.reasoning ?? null,
      evidence: file.analysis?.evidence ?? null,
      off_topic: file.analysis?.offTopic ?? false,
      off_topic_reason: file.analysis?.offTopicReason ?? null,
      // A browser-sent `raw` never carries a relevance score (0057): only the seal does.
      raw: withoutRelevance(file.contributorText
        ? { ...(file.analysis?.raw && typeof file.analysis.raw === 'object' ? file.analysis.raw : {}), contributorText: file.contributorText }
        : file.analysis?.raw ?? null),
      // Only when answered, and only on a reading that exists to be rated.
      ...(input.aiRating && file.analysis ? { user_rating: input.aiRating } : {}),
      // The relevance score (0057), only when the reading has one; omitted otherwise, so a database without 0057 takes the row.
      ...(file.analysis && file.relevance ? relevanceColumns(file.relevance) : {}),
    };
  });

  let { error: analysisError } = analyses.length
    ? await admin.from('ai_analyses').insert(analyses)
    : { error: null };
  if (analysisError && isMigrationMissing(analysisError) && analyses.some((row) => 'ai_relevance_score' in row)) {
    // Before 0057: keep the readings, drop the scores.
    ({ error: analysisError } = await admin.from('ai_analyses').insert(analyses.map((row) => {
      const copy: Record<string, unknown> = { ...row };
      for (const key of Object.keys(copy)) if (key.startsWith('ai_relevance')) delete copy[key];
      return copy;
    })));
  }

  if (analysisError && analyses.some((a) => a.status === 'queued')) {
    // A queued reading that was not saved is a record nobody will ever read.
    // Unlike a contributor's submission, the expert is still on the screen and
    // can retry, so nothing half-made is kept. Cascades to item_files.
    await admin.from('items').delete().eq('id', item.id);
    throw analysisError;
  }
  // A failed analysis row is not worth losing the submission over.
  if (analysisError) console.error('[items] analysis insert failed', analysisError);

  await writeFields(item.id, input.files, input.contributorFields);

  /*
   * Words the model needed and the vocabulary does not hold.
   *
   * `analysis.keywords` no longer appears here: since 0021 the model chooses
   * those from the archive's own list, so by construction they are already
   * terms. What is left is `newTerms` — proposals, each naming the branch it
   * subdivides — which is what keeps a closed vocabulary from slowly making
   * the archive blind to whatever nobody has thought of yet.
   *
   * Contributor proposals are stored separately with source=contributor and
   * item_id. The off-topic gate below applies only to machine proposals.
   */
  if (input.suggestedKeywords?.length) await recordContributorCandidates(input.suggestedKeywords, item.id);
  const proposals = input.files.flatMap((f) => f.analysis?.newTerms ?? []);
  await recordCandidates(
    proposals,
    input.files[0]?.analysis?.suggestedCommunity ?? null,
    item.id,
    { offTopic: input.files.every((f) => f.analysis?.offTopic ?? false) },
  );

  await admin.from('item_events').insert({
    item_id: item.id,
    actor_id: null,
    action: 'submitted',
    to_status: 'pending',
  });

  const { error: duplicateError } = await admin.rpc('flag_item_duplicates', { p_item_id: item.id });
  if (duplicateError) throw duplicateError;
  return skippedDuplicates.length ? { ...(item as Item), skippedDuplicates } : (item as Item);
}

export async function resolveDuplicate(itemId: string, pairId: string, actorId: string, resolution: 'not_duplicate' | 'merged'): Promise<string> {
  const { data, error } = await createAdminSupabase().rpc('resolve_item_duplicate', {
    p_pair: pairId, p_item: itemId, p_actor: actorId, p_resolution: resolution,
  });
  if (error) throw error;
  return data as string;
}

export async function retryItemReading(itemId: string, actorId: string) {
  return retryOneReading(itemId, actorId);
}

/**
 * Writes the record's tree fields.
 *
 * The contributor's list is authoritative for *which* fields the record has.
 * They saw the machine's suggestions in the pre-review and could delete any of
 * them, and a deletion is a judgement — "the archive read this wrong" — so a
 * field they removed must not come back. Only when no list is supplied at all
 * (a submission made without the pre-review ever rendering) do the machine's
 * suggestions stand on their own.
 *
 * A value left exactly as the machine wrote it keeps its `ai` row, with the
 * basis and the clause intact. A value they changed becomes a `contributor`
 * row with no basis, because it now rests on the contributor and not on
 * anything in the file. This is the same rule the description already follows:
 * accepting machine text unchanged does not launder it into a person's words,
 * and rewriting it does not leave it looking machine-read.
 *
 * The six that own a column on `items` follow a stricter rule, and it is the
 * one that lets a contributor correct a finding without letting them file the
 * record. The machine's answer for those is never copied here — it already
 * lives in `ai_analyses`, and a second copy is two places to look with no rule
 * about which wins. A row is written **only when a person changed the value**,
 * and then it is theirs: a claim a volunteer can read and adopt, sitting beside
 * the machine's rather than on top of it. `items.community` is still null until
 * a reviewer sets it.
 */
async function writeFields(
  itemId: string,
  files: CreateFileInput[],
  contributorFields: { key: string; value: string; source?: 'contributor'; note?: string | null }[] | null,
): Promise<void> {
  const admin = createAdminSupabase();

  // Everything the machine proposed, columns included — the columns are needed
  // here to recognise an unchanged value, even though they are never written
  // back as `ai` rows.
  const suggested = new Map(
    mergeSuggestions(files.map((f) => f.analysis?.fields ?? [])).map((s) => [s.key, s]),
  );

  const wanted =
    contributorFields === null
      ? [...suggested.values()].map((s) => ({ key: s.key, value: s.value }))
      : contributorFields;

  /*
   * Keyed, not appended.
   *
   * `item_fields` holds one row per field per record, and `contributorFields`
   * arrives from a browser with no uniqueness guarantee. A repeated key used to
   * violate the constraint and fail the single insert, which meant one
   * duplicate silently cost the record *every* catalogue field while the
   * submission still reported success. Last write wins, which matches how the
   * sheet behaves on screen.
   */
  const rows = new Map<string, Record<string, unknown>>();

  for (const field of wanted) {
    const { key, value } = field;
    const def = fieldDef(key);
    const trimmed = value.trim();

    // The API validates too. This is the layer that must not be bypassed:
    // createItem is the only writer, so an unknown key stops being storable
    // here rather than at whichever screen happens to render it.
    if (!def || !isValidValue(key, trimmed)) continue;

    const machine = suggested.get(key);
    const untouched = !('source' in field && field.source === 'contributor') && machine?.value === trimmed;

    // A column-backed field is worth a row only as a correction. Unchanged, it
    // would duplicate ai_analyses; changed, it is something the contributor
    // knows and the model did not.
    if (def.column && untouched) continue;

    rows.set(key, {
      item_id: itemId,
      field_key: key,
      value: trimmed,
      source: untouched ? 'ai' : 'contributor',
      confidence: untouched ? machine!.confidence : null,
      basis: untouched ? machine!.basis : null,
      note: untouched ? machine!.note : ('note' in field ? field.note ?? null : null),
    });
  }

  if (!rows.size) return;

  const { error } = await admin.from('item_fields').insert([...rows.values()]);

  // Same reasoning as the analysis rows: the files and the record are safely
  // stored, and losing the whole submission over a catalogue field would be a
  // worse outcome than a reviewer filling it in by hand.
  if (error) console.error('[items] field insert failed', error);
}

export interface ReviewInput {
  itemId: string;
  /** Fields bulk approval filled from the reading (bulk-ai-fill.ts); recorded in the event. */
  aiFilled?: string[];
  status: ItemStatus;
  title: string;
  category: ItemCategory | null;
  description: string | null;
  community: Community | null;
  provenance: string | null;
  keywords: string[];
  language: string | null;
  period: string | null;
  originPlace: string | null;
  /**
   * Who the record is for — the Stakeholders branch of the tree, answered as a
   * question about the record rather than catalogued as a field. Only `public`
   * is readable by an anonymous visitor, which RLS has enforced since 0002.
   */
  access: AccessLevel;
  /**
   * The tree fields as the reviewer left them. This is the whole set, not a
   * change list: a field they cleared is a field they decided the record does
   * not have, and the only way to express that is by its absence.
   */
  fields: { key: string; value: string }[];
  /**
   * The text written in the item (0059), as the reviewer adopted it — from the
   * reading or typed. Absent: unchanged. Null or blank: cleared. Only a person's
   * explicit act sends it (AGENTS.md rule 1).
   */
  itemText?: { text: string | null; lang: string | null };
}

export type ReviewOutcome =
  | { ok: true; item: Item; from: ItemStatus }
  | { ok: false; code: 'not_found' | 'forbidden' | 'invalid_transition'; message: string };

/**
 * Applies a reviewer's decision.
 *
 * Deliberately uses the caller's session client rather than the admin client,
 * so RLS gets the final say. If the policies are ever loosened by mistake, this
 * still fails closed for anyone without a profile row.
 */
export async function reviewItem(input: ReviewInput): Promise<ReviewOutcome> {
  const supabase = await createServerSupabase();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, code: 'forbidden', message: 'Sign in to review submissions.' };

  const { data: current, error: readError } = await supabase
    .from('items')
    .select('id, status, uploaded_by, reviewed_by, deleted_at')
    .eq('id', input.itemId)
    .maybeSingle();

  if (readError) throw readError;
  if (!current) return { ok: false, code: 'not_found', message: 'That submission no longer exists.' };

  if (!canEditRecord(await getCurrentVolunteer(), current as Item)) return { ok: false, code: 'forbidden', message: 'Published record ownership required.' };
  const from = current.status as ItemStatus;
  if (from !== input.status && !canTransition(from, input.status)) {
    return {
      ok: false,
      code: 'invalid_transition',
      message: `A ${from} item cannot move straight to ${input.status}.`,
    };
  }

  /*
   * One statement, one transaction.
   *
   * This used to be an update, then a delete of the record's tree fields, then
   * an insert of the new ones — three round trips on a client with no
   * multi-statement transaction. An insert that failed after the delete had
   * succeeded left the record published with no catalogue fields, and the
   * status change already committed.
   *
   * `review_item` is `security invoker` on purpose. Running on the caller's
   * session rather than the service-role client is what keeps RLS as the final
   * word here, and a definer function would trade that away to fix a smaller
   * problem. A pending account calling it still fails items_volunteer_update
   * and gets a null row back.
   */
  const params = {
      p_item_id: input.itemId,
      p_status: input.status,
      p_title: input.title,
      p_category: input.category,
      p_description: input.description,
      p_community: input.community,
      p_provenance: input.provenance,
      p_keywords: input.keywords,
      p_language: input.language,
      p_period: input.period,
      p_origin_place: input.originPlace,
      p_access: input.access,
      p_fields: input.fields
        .map(({ key, value }) => ({ key, value: value.trim() }))
        .filter(({ key, value }) => fieldDef(key) && !fieldDef(key)?.column && isValidValue(key, value)),
  };
  // With the item text (0059) only when the reviewer acted on it: the same decision and the text in one transaction.
  let { data: updated, error: updateError } = input.itemText === undefined
    ? await supabase.rpc('review_item', params).maybeSingle()
    : await supabase.rpc('review_item_with_text', { ...params, p_item_text: input.itemText.text, p_item_text_lang: input.itemText.lang }).maybeSingle();
  if (updateError && input.itemText !== undefined && isMigrationMissing(updateError)) {
    // Before 0059: the decision is saved; the item text cannot be yet.
    console.warn('[review] 0059 is not applied: the item text was not saved', input.itemId);
    ({ data: updated, error: updateError } = await supabase.rpc('review_item', params).maybeSingle());
  }

  if (updateError) throw updateError;
  if (!updated) {
    return { ok: false, code: 'forbidden', message: 'That record could not be saved. Sign in as an approved volunteer.' };
  }

  await supabase.from('item_events').insert({
    item_id: input.itemId,
    actor_id: user.id,
    action: from === input.status ? 'edited' : 'status_changed',
    from_status: from,
    to_status: input.status,
    changes: {
      title: input.title,
      community: input.community,
      language: input.language,
      keywords: input.keywords,
      // The item text (0059): whether the reviewer set or cleared it in this decision; never the text itself.
      ...(input.itemText !== undefined ? { item_text: input.itemText.text?.trim() ? 'set' : 'cleared' } : {}),
      // Recorded because withholding a record from the public is a decision
      // somebody may have to account for later.
      access: input.access,
      // Which empty fields came from the machine's reading rather than a person.
      ...(input.aiFilled?.length ? { ai_filled: input.aiFilled } : {}),
    },
  });

  return { ok: true, item: updated as Item, from };
}

/**
 * Sends a record to the bin. A volunteer's act, and reversible.
 *
 * This used to be `delete()`. It removed the row, cascaded to the catalogue
 * fields and the analyses, and then emptied the scan out of the bucket — one
 * volunteer, one click, gone. The record now keeps its status and its access
 * level and simply stops being visible anywhere, which is what makes restoring
 * it put back the review decision instead of starting it again.
 *
 * The files are left exactly where they are. Deleting the bytes here would
 * make the bin a promise the storage could not keep.
 */
/**
 * A volunteer's correction of what the machine read off one file.
 *
 * Uses the session-bound correction RPC from 0036. It locks the parent and
 * rechecks ownership before changing only correction columns. No blanket
 * ai_analyses UPDATE permission is granted; the machine text stays unchanged.
 */
export async function correctReading(input: {
  itemId: string;
  analysisId: string;
  ocrText: string | null;
  transcript: string | null;
  actorId: string;
}): Promise<boolean> {
  const db = await createServerSupabase();
  const { data, error } = await db.rpc('correct_review_reading', {
    record_id: input.itemId, analysis_id: input.analysisId,
    ocr: input.ocrText, transcript_text: input.transcript,
  });
  if (error) throw error;
  return Boolean(data);
}

export async function binItem(itemId: string, actorId: string, reason: string | null): Promise<boolean> {
  const supabase = await createServerSupabase();

  const { error, count } = await supabase
    .from('items')
    .update(
      {
        deleted_at: new Date().toISOString(),
        deleted_by: actorId,
        deleted_reason: reason?.trim() || null,
      },
      { count: 'exact' },
    )
    .eq('id', itemId)
    .is('deleted_at', null);

  if (error) throw error;
  return Boolean(count);
}

/**
 * Takes a record back out of the bin. An administrator's act.
 *
 * Enforced by `items_admin_bin_update`, which a volunteer fails on the USING
 * clause: their update policy only sees rows that are not binned, so the row
 * they would need to act on is invisible to them the moment it is binned.
 */
export async function restoreItem(itemId: string): Promise<boolean> {
  const supabase = await createServerSupabase();

  const { error, count } = await supabase
    .from('items')
    .update({ deleted_at: null, deleted_by: null, deleted_reason: null }, { count: 'exact' })
    .eq('id', itemId)
    .not('deleted_at', 'is', null);

  if (error) throw error;
  return Boolean(count);
}

/**
 * Destroys a record and its files for good. An administrator, and only from
 * the bin — `items_admin_delete` requires `deleted_at is not null`, so there is
 * no path from a live record to a destroyed one in one statement.
 */
export async function purgeItem(itemId: string): Promise<boolean> {
  const supabase = await createServerSupabase();

  // The master, its derivative and its poster. Selecting only `storage_path`
  // left every TIFF rendition in the bucket forever after its record was
  // deleted. `*` so a database without 0056 (no thumbnail_path) still lists them.
  const { data: files } = await supabase
    .from('item_files')
    .select('*')
    .eq('item_id', itemId);

  const { error, count } = await supabase
    .from('items')
    .delete({ count: 'exact' })
    .eq('id', itemId)
    .not('deleted_at', 'is', null);

  if (error) throw error;
  if (!count) return false;

  const paths = (files ?? []).flatMap((f) => {
    const row = f as { storage_path: string; preview_path: string | null; thumbnail_path?: string | null };
    return [row.storage_path, row.preview_path, row.thumbnail_path].filter((p): p is string => Boolean(p));
  });
  if (paths.length) {
    // Orphaned objects would otherwise sit in the bucket forever.
    await createAdminSupabase().storage.from('heritage').remove(paths);
  }

  return true;
}

export async function saveReviewDraft(itemId: string, payload: unknown) {
  const actor = await getCurrentVolunteer();
  if (!actor) throw new Error('forbidden');
  const db = await createServerSupabase();
  const { data, error } = await db.from('review_drafts').upsert({
    item_id: itemId, profile_id: actor.id, payload: DraftPayload.parse(payload),
    updated_at: new Date().toISOString(),
  }).select('updated_at').single();
  if (error) throw error;
  return data;
}

export async function discardReviewDraft(itemId: string) {
  const actor = await getCurrentVolunteer();
  if (!actor) throw new Error('forbidden');
  const db = await createServerSupabase();
  const { error } = await db.from('review_drafts').delete().eq('item_id', itemId).eq('profile_id', actor.id);
  if (error) throw error;
}

// ── archive recording ──────────────────────────────────────────────────────

export interface CreateRecordingInput {
  /** The volunteer who is submitting — required (not null) for recordings. */
  uploadedBy: string;
  title: string;
  /** A validated YouTube URL — the embed source of the recording. */
  sourceUrl: string;
  community: Community | null;
  consentVersion: string;
  /** Invitation images, already uploaded to storage. May be empty. */
  files: CreateFileInput[];
}

/**
 * Creates an archive-recording submission.
 *
 * Like createItem but:
 *  - files are optional (Zoom/YouTube link is the primary media)
 *  - category is pre-set to 'archive_recording' so it goes straight to review
 *    with something a reviewer can confirm rather than fill in from scratch
 *  - no AI analysis (the archive has not watched the video)
 *  - uploadedBy is required — only volunteers reach this path
 */
export async function createRecordingItem(input: CreateRecordingInput): Promise<Item> {
  const admin = createAdminSupabase();

  const checksums: string[] = [];
  for (const file of input.files) checksums.push(await storedChecksum(file.storagePath));

  const { data: item, error: itemError } = await admin
    .from('items')
    .insert({
      uploaded_by: input.uploadedBy,
      title: input.title,
      source_url: input.sourceUrl,
      community: input.community,
      category: 'archive_recording' as ItemCategory,
      consent_version: input.consentVersion,
      consent_at: new Date().toISOString(),
      contributor_keywords: [],
      status: 'pending' as ItemStatus,
      access: 'public' as AccessLevel,
    })
    .select()
    .single();

  if (itemError) throw itemError;

  if (input.files.length) {
    const { error: fileError } = await admin.from('item_files').insert(
      input.files.map((file, index) => ({
        item_id: item.id,
        storage_path: file.storagePath,
        file_name: file.fileName,
        mime_type: file.mimeType,
        byte_size: file.byteSize,
        checksum: checksums[index],
        width: file.width,
        height: file.height,
        duration_ms: file.durationMs,
        preview_path: file.previewPath,
        position: index,
        is_primary: index === 0,
      })),
    );

    if (fileError) {
      await admin.from('items').delete().eq('id', item.id);
      throw fileError;
    }
  }

  await admin.from('item_events').insert({
    item_id: item.id,
    actor_id: input.uploadedBy,
    action: 'submitted',
    to_status: 'pending',
  });

  const { error: duplicateError } = await admin.rpc('flag_item_duplicates', { p_item_id: item.id });
  if (duplicateError) console.error('[items] duplicate flag failed', duplicateError);

  return item as Item;
}

/** Vocabulary decisions remain separate from attaching a term to an item. */
export async function decideReviewCandidate(itemId: string, id: string, action: 'create' | 'decline') {
  const candidates = await readReviewCandidates(itemId);
  const candidate = candidates.find(c => c.id === id);
  if (!candidate) throw new Error('candidate_changed');
  if (action === 'create') return await acceptCandidate(id);
  else await declineCandidate(id);
  return candidate.term;
}
