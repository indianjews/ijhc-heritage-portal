import 'server-only';
import { createArchiveBatch } from '@/lib/batches/mutations';
import { recordDuplicateText } from '@/lib/duplicates/record';
import { buildStoragePath } from '@/lib/files/paths';
import { createItem } from '@/lib/items/mutations';
import { deriveTitle, isVideo, parsePeriod } from '@/lib/items/bulk-upload';
import { describeThrown, problemCode } from '@/lib/problems/code';
import { recordProblem } from '@/lib/problems/record';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { sanitizeFolderPath } from '@/lib/upload/batch-schedule';
import { AllFilesDuplicate } from '@/lib/upload/duplicates';
import type { ItemCategory } from '@/lib/types';
import { metadataErrors } from './schema';
import { loadDraft, removeStagingObjects, type DraftRow } from './server';
import { effectiveFor, type DraftTree, type StagingItem } from './tree';
import { readVocabulary } from '@/lib/vocabulary/load';
import { ensureKeywords } from '@/lib/vocabulary/mutations';
import { isKnown, normaliseChosen, resolveTerms } from '@/lib/vocabulary/thesaurus';

/**
 * Publishing a draft into the archive, in resumable steps.
 *
 * One call creates the archive batch (once: `published_batch_id`), then works
 * through the included items until PUBLISH_SOFT_LIMIT_MS, and answers
 * `{ done, remaining, batchId }`; the caller calls again until `remaining` is
 * 0. Each item is claimed first (`publish_status = 'claimed'`, a lease), so two
 * calls never create it twice, and an item already published is never touched
 * again. For each one:
 *
 *   its ready pages are copied from staging/ to the archive's own paths, then
 *   createItem exactly as /archive-upload does — pending, no review skipped,
 *   images and PDFs queued for the AI reading with the effective text as
 *   context, videos not read, duplicates filtered — plus the category and the
 *   terms the expert set, which the AI never writes (it writes ai_analyses and
 *   item_fields only).
 *
 * Excluded items and folders are skipped. When nothing is left, every
 * staging/{draft}/ object goes (excluded files included) and the draft is
 * `published`; if some items failed it is `failed`, and a later call retries
 * just those.
 */

export const PUBLISH_SOFT_LIMIT_MS = 200_000;
export const PUBLISH_CLAIM_MS = 10 * 60_000;

export type PublishOutcome =
  | { ok: true; status: DraftRow['status']; batchId: string | null; done: number; failed: number; remaining: number }
  | { ok: false; code: 'not_found' | 'version_conflict' | 'metadata_incomplete' | 'copies_pending' | 'nothing_to_publish'; detail?: unknown; draft?: DraftRow };

const finished = (item: StagingItem) => item.publishStatus === 'published' || item.publishStatus === 'duplicate';

export async function publishDraft(input: {
  draftId: string;
  expectedVersion: number;
  /** `staff`: an expert or administrator — their new tags become vocabulary terms (as on /review). */
  publisher: { id: string; staff?: boolean };
  language: string;
  now?: () => number;
  softLimitMs?: number;
}): Promise<PublishOutcome> {
  const admin = createAdminSupabase();
  const now = input.now ?? Date.now;
  const started = now();
  const loaded = await loadDraft(admin, input.draftId);
  if (!loaded) return { ok: false, code: 'not_found' };
  const { draft, tree } = loaded;
  if (draft.version !== input.expectedVersion) return { ok: false, code: 'version_conflict', draft };
  if (draft.status === 'published') {
    return { ok: true, status: 'published', batchId: draft.published_batch_id, done: tree.items.filter(finished).length, failed: 0, remaining: 0 };
  }

  const included = includedItems(tree);
  const errors = metadataErrors(draft.metadata ?? {});
  if (errors.length) return { ok: false, code: 'metadata_incomplete', detail: errors };
  if (!included.length) return { ok: false, code: 'nothing_to_publish' };
  // Nothing half-copied is published: every file of an included item must have
  // reached Storage (or failed for good).
  const includedIds = new Set(included.map((i) => i.id));
  const copying = tree.files.filter((f) => includedIds.has(f.itemId) && (f.copyStatus === 'pending' || f.copyStatus === 'processing'));
  if (copying.length) return { ok: false, code: 'copies_pending', detail: { pending: copying.length } };

  // From here the draft is frozen: saves are refused while it publishes.
  if (draft.status !== 'publishing') {
    const { data, error } = await admin.from('staging_drafts').update({ status: 'publishing', updated_at: new Date(now()).toISOString() })
      .eq('id', draft.id).eq('version', input.expectedVersion).in('status', ['draft', 'failed']).select('id');
    if (error) throw error;
    if (!data?.length) return { ok: false, code: 'version_conflict', draft };
  }

  let batchId = draft.published_batch_id;
  if (!batchId) {
    const batch = await createArchiveBatch({ name: draft.title, createdBy: input.publisher.id, source: draft.source, attributedUserId: draft.attributed_user_id ?? null });
    batchId = batch.id;
    const { error } = await admin.from('staging_drafts').update({ published_batch_id: batchId }).eq('id', draft.id);
    if (error) throw error;
  }

  // Free-text tags (PR #51). An expert's new ones join the vocabulary first, as
  // their new terms do on /review (ensureKeywords); anyone else's stay their
  // own words on the item and are proposed to the experts, never made terms.
  let vocabulary = await readVocabulary();
  const typed = [...new Set(included.flatMap((item) => effectiveFor(tree, item.id).tags))];
  const fresh = typed.filter((tag) => !isKnown(vocabulary, tag));
  if (fresh.length && input.publisher.staff) {
    await ensureKeywords(fresh);
    vocabulary = await readVocabulary();
  }

  const meta = draft.metadata;
  let timedOut = false;
  for (const item of included) {
    if (finished(item)) continue;
    if (now() - started >= (input.softLimitMs ?? PUBLISH_SOFT_LIMIT_MS)) { timedOut = true; break; }
    const claimedAt = new Date(now()).toISOString();
    const stale = new Date(now() - PUBLISH_CLAIM_MS).toISOString();
    const { data: claim, error: claimError } = await admin.from('staging_items')
      .update({ publish_status: 'claimed', publish_claimed_at: claimedAt })
      .eq('id', item.id)
      .or(`publish_status.is.null,publish_status.eq.failed,and(publish_status.eq.claimed,publish_claimed_at.lt.${stale})`)
      .select('id');
    if (claimError) throw claimError;
    if (!claim?.length) continue; // another call has it, or it is done

    const effective = effectiveFor(tree, item.id);
    const known = resolveTerms(vocabulary, effective.tags);
    const proposed = input.publisher.staff ? [] : effective.tags.filter((tag) => !isKnown(vocabulary, tag));
    const keywords = input.publisher.staff ? normaliseChosen(vocabulary, effective.tags) : known;
    const pages = tree.files.filter((f) => f.itemId === item.id && f.role === 'media' && f.copyStatus === 'ready')
      .sort((a, b) => a.sortOrder - b.sortOrder);
    if (!pages.length) {
      await admin.from('staging_items').update({ publish_status: 'failed' }).eq('id', item.id);
      continue;
    }
    const copied: string[] = [];
    try {
      const bucket = admin.storage.from('heritage');
      const files = [];
      for (const page of pages) {
        const path = buildStoragePath(page.originalFileName);
        const { error } = await bucket.copy(page.storagePath!, path);
        if (error) throw error;
        copied.push(path);
        files.push({
          storagePath: path, fileName: page.originalFileName, mimeType: page.mimeType, byteSize: page.sizeBytes ?? 0,
          width: null, height: null, durationMs: null, previewPath: null, analysis: null, analysisError: null,
          analysisQueued: !isVideo(page.mimeType), noAnalysis: isVideo(page.mimeType),
        });
      }
      try {
        const created = await createItem({
          uploadedBy: input.publisher.id,
          // The donor the draft is for (0052): every item belongs to them.
          attributedUserId: draft.attributed_user_id ?? null,
          contributorLanguage: input.language,
          title: deriveTitle({ title: item.label, fileNames: [pages[0].originalFileName] }),
          source: null, sourceUrl: null, contributorEmail: null, contributorFullName: null,
          consentVersion: meta.consentVersion!,
          contributorDescription: effective.text,
          // A non-expert's new tags: their own words on the item, and suggestions for the experts.
          contributorKeywords: proposed,
          ...(proposed.length ? { suggestedKeywords: proposed } : {}),
          contributorFields: [],
          collectorName: meta.creditRequired ? meta.collectorName?.trim() || null : null,
          collectorCreditRequired: Boolean(meta.creditRequired),
          period: meta.periodUnknown ? null : parsePeriod(meta.period ?? '', new Date(now())),
          archiveBatchId: batchId,
          folderPath: sanitizeFolderPath(effective.folderPath),
          skipDuplicateFiles: true,
          category: (effective.category as ItemCategory | null) ?? null,
          keywords,
          files,
        });
        await admin.from('staging_items').update({ publish_status: 'published', published_item_id: created.id }).eq('id', item.id);
      } catch (error) {
        if (!(error instanceof AllFilesDuplicate)) throw error;
        // Every page is in the archive already (createItem removed the copies): its text is checked as on /archive-upload.
        copied.length = 0;
        await recordDuplicateText({ checksums: error.checksums, text: effective.text, source: 'archive_upload', batchId, submittedBy: input.publisher.id })
          .catch((cause) => console.error('[staging] duplicate text not recorded', cause));
        await admin.from('staging_items').update({ publish_status: 'duplicate' }).eq('id', item.id);
      }
    } catch (error) {
      if (copied.length) await admin.storage.from('heritage').remove(copied).catch(() => undefined);
      const described = describeThrown(error);
      await recordProblem({ code: problemCode(), source: 'server', place: 'staging publish', path: '/archive-upload', message: described.message, detail: described.detail });
      await admin.from('staging_items').update({ publish_status: 'failed' }).eq('id', item.id);
    }
  }

  // Count from the database, not from this call: another call may have published some.
  const { data: states, error: stateError } = await admin.from('staging_items').select('id, publish_status').eq('draft_id', draft.id);
  if (stateError) throw stateError;
  const status = new Map(((states ?? []) as { id: string; publish_status: string | null }[]).map((s) => [s.id, s.publish_status]));
  const done = included.filter((i) => ['published', 'duplicate'].includes(status.get(i.id) ?? '')).length;
  const failed = included.filter((i) => status.get(i.id) === 'failed').length;
  const remaining = included.length - done - failed;
  if (timedOut || remaining > 0) return { ok: true, status: 'publishing', batchId, done, failed, remaining };

  if (failed === 0) {
    await removeStagingObjects(draft.id);
    await admin.from('staging_drafts').update({ status: 'published', updated_at: new Date(now()).toISOString() }).eq('id', draft.id);
    return { ok: true, status: 'published', batchId, done, failed, remaining: 0 };
  }
  // Some items failed: their staged files stay, and publishing again retries just them.
  await admin.from('staging_drafts').update({ status: 'failed', updated_at: new Date(now()).toISOString() }).eq('id', draft.id);
  return { ok: true, status: 'failed', batchId, done, failed, remaining: 0 };
}

/** The items that publish: not excluded, themselves or by a folder above them; tree order. */
export function includedItems(tree: DraftTree): StagingItem[] {
  const pathOf = (item: StagingItem) => effectiveFor(tree, item.id).folderPath;
  return tree.items
    .filter((item) => !effectiveFor(tree, item.id).excluded)
    .sort((a, b) => pathOf(a).localeCompare(pathOf(b)) || a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
}
