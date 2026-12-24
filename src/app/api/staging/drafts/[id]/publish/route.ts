import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import { isMigrationMissing } from '@/lib/batches/errors';
import { conflictAnswer, mayUseDraft, stagingActor } from '@/lib/staging/guard';
import { publishDraft } from '@/lib/staging/publish';
import { draftCreator } from '@/lib/staging/server';
import { PublishBody } from '@/lib/staging/schema';

/**
 * Publish a draft into the archive (src/lib/staging/publish.ts): resumable —
 * call again while `remaining` > 0. Refused while any included file is still
 * being copied into staging/, while the batch answers are incomplete, or when
 * the version moved on. Experts and administrators only.
 */
export const maxDuration = 300;

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { t, language } = await getMessages();
  try {
    const { actor, denied } = await stagingActor();
    if (!actor) return denied;
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) return fail(404, 'not_found', t('staging.err.notFound'));
    // Publishing runs on the service role: check ownership first (staff: any; others: their own, 0058).
    const creator = await draftCreator(id);
    if (!creator || !mayUseDraft(actor, creator)) return fail(404, 'not_found', t('staging.err.notFound'));
    const parsed = PublishBody.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);

    const outcome = await publishDraft({ draftId: id, expectedVersion: parsed.data.expectedVersion, publisher: { id: actor.id, staff: actor.staff }, language: language.code });
    if (outcome.ok) {
      return ok({ status: outcome.status, batchId: outcome.batchId, done: outcome.done, failed: outcome.failed, remaining: outcome.remaining });
    }
    switch (outcome.code) {
      case 'not_found': return fail(404, 'not_found', t('staging.err.notFound'));
      case 'version_conflict': return conflictAnswer(outcome.draft!, t('staging.err.conflict'));
      case 'copies_pending': return Response.json({ ok: false, error: { code: 'copies_pending', message: t('staging.err.copiesPending') }, detail: outcome.detail }, { status: 409 });
      case 'metadata_incomplete': return Response.json({ ok: false, error: { code: 'metadata_incomplete', message: t('staging.err.metadata') }, detail: outcome.detail }, { status: 422 });
      case 'nothing_to_publish': return fail(409, 'nothing_to_publish', t('staging.err.nothingToPublish'));
    }
  } catch (error) {
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('staging.err.migration'));
    return unexpected(error, '/api/staging/drafts/[id]/publish');
  }
}
