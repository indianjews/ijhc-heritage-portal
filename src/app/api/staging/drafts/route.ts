import { NextRequest } from 'next/server';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import { driveErrorAnswer } from '@/lib/gdrive/errors';
import { clientKey, rateLimit } from '@/lib/rate-limit';
import { stagingExpert } from '@/lib/staging/guard';
import { CreateDraftBody } from '@/lib/staging/schema';
import { createDriveDraft, createLocalDraft, listDrafts } from '@/lib/staging/server';
import { userExists } from '@/lib/users/queries';
import { isMigrationMissing } from '@/lib/batches/errors';

/**
 * Staging drafts (0051), experts and administrators only.
 *
 * GET: every shared draft, with counts and copy progress.
 * POST: a new draft, from files on this computer (answers signed upload URLs
 * into staging/{draft}/; confirm them with …/files/confirm) or from a shared
 * Google Drive folder (walked again here; its files are copied into staging/
 * in the background by /api/cron/process-gdrive-import).
 */
export const maxDuration = 300;

export async function GET() {
  const { t } = await getMessages();
  try {
    const { expert, denied } = await stagingExpert();
    if (!expert) return denied;
    return ok({ drafts: await listDrafts() });
  } catch (error) {
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('staging.err.migration'));
    return unexpected(error, '/api/staging/drafts');
  }
}

export async function POST(request: NextRequest) {
  const { t } = await getMessages();
  try {
    const { expert, denied } = await stagingExpert();
    if (!expert) return denied;
    const limit = rateLimit(`staging-create:${expert.id}:${clientKey(request)}`, { limit: 20, windowMs: 10 * 60_000 });
    if (!limit.allowed) return fail(429, 'rate_limited', t('err.tooManySubmissions', { seconds: limit.retryAfterSeconds }));
    const parsed = CreateDraftBody.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const body = parsed.data;
    const attributedUserId = body.attributedUserId ?? null;
    if (attributedUserId && !(await userExists(attributedUserId))) return fail(422, 'unknown_user', t('attr.err.unknownUser'));

    if (body.source === 'browser') {
      const created = await createLocalDraft({ title: body.title, metadata: body.metadata, files: body.files, createdBy: expert.id, attributedUserId });
      if (!created.draftId) return nothingAnswer(t('staging.err.nothing'), created.skipped);
      return ok({ draftId: created.draftId, uploads: created.uploads, skipped: created.skipped }, { status: 201 });
    }
    const created = await createDriveDraft({ url: body.url, title: body.title, metadata: body.metadata, createdBy: expert.id, attributedUserId });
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
