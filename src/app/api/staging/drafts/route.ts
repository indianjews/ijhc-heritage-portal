import { NextRequest } from 'next/server';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import { driveErrorAnswer } from '@/lib/gdrive/errors';
import { clientKey, rateLimit } from '@/lib/rate-limit';
import { stagingActor } from '@/lib/staging/guard';
import { CreateDraftBody } from '@/lib/staging/schema';
import { createDriveDraft, createLocalDraft, listDrafts } from '@/lib/staging/server';
import { userExists } from '@/lib/users/queries';
import { isMigrationMissing } from '@/lib/batches/errors';

/**
 * Staging drafts (0051). Experts and administrators: every draft. A
 * non-expert with Collection Upload permission now (0043 window): only drafts
 * they create, and never for someone else (no attribution) — 0058.
 *
 * GET: the drafts the caller may open (`?mine=1`: only their own), with counts and copy progress.
 * POST: a new draft, from files on this computer (answers signed upload URLs
 * into staging/{draft}/; confirm them with …/files/confirm) or from a shared
 * Google Drive folder (walked again here; its files are copied into staging/
 * in the background by /api/cron/process-gdrive-import).
 */
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const { t } = await getMessages();
  try {
    const { actor, denied } = await stagingActor();
    if (!actor) return denied;
    // A non-expert only ever gets their own; `?mine=1` (My Space) narrows staff to theirs too.
    const mine = !actor.staff || request.nextUrl.searchParams.get('mine') === '1';
    return ok({ drafts: await listDrafts(mine ? { createdBy: actor.id } : {}) });
  } catch (error) {
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('staging.err.migration'));
    return unexpected(error, '/api/staging/drafts');
  }
}

export async function POST(request: NextRequest) {
  const { t } = await getMessages();
  try {
    const { actor, denied } = await stagingActor();
    if (!actor) return denied;
    const limit = rateLimit(`staging-create:${actor.id}:${clientKey(request)}`, { limit: 20, windowMs: 10 * 60_000 });
    if (!limit.allowed) return fail(429, 'rate_limited', t('err.tooManySubmissions', { seconds: limit.retryAfterSeconds }));
    const parsed = CreateDraftBody.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const body = parsed.data;
    const attributedUserId = body.attributedUserId ?? null;
    // Uploading for someone else is staff work (0052); a permitted uploader's draft is their own.
    if (attributedUserId && !actor.staff) return fail(403, 'forbidden', t('staging.err.forbidden'));
    if (attributedUserId && !(await userExists(attributedUserId))) return fail(422, 'unknown_user', t('attr.err.unknownUser'));

    if (body.source === 'browser') {
      const created = await createLocalDraft({ title: body.title, metadata: body.metadata, files: body.files, createdBy: actor.id, attributedUserId });
      if (!created.draftId) return nothingAnswer(t('staging.err.nothing'), created.skipped);
      return ok({ draftId: created.draftId, uploads: created.uploads, skipped: created.skipped }, { status: 201 });
    }
    // Drive folders are staff work (the import routes refuse anyone else too).
    if (!actor.staff) return fail(403, 'forbidden', t('staging.err.forbidden'));
    const created = await createDriveDraft({ url: body.url, title: body.title, metadata: body.metadata, createdBy: actor.id, attributedUserId });
    if (!created.draftId) return nothingAnswer(t('staging.err.nothing'), created.skipped);
    return ok({ draftId: created.draftId, files: created.files, skipped: created.skipped }, { status: 201 });
  } catch (error) {
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('staging.err.migration'));
    return driveErrorAnswer(error, t) ?? unexpected(error, '/api/staging/drafts');
  }
}

/** 422: nothing in the selection can be staged; says why for each file. */
function nothingAnswer(message: string, skipped: unknown[]) {
  return Response.json({ ok: false, error: { code: 'nothing_to_stage', message }, skipped }, { status: 422 });
}
