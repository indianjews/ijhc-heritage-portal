import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import { isMigrationMissing } from '@/lib/batches/errors';
import { mayUseDraft, stagingActor } from '@/lib/staging/guard';
import { ConfirmBody } from '@/lib/staging/schema';
import { confirmFiles, loadDraft } from '@/lib/staging/server';
import { createServerSupabase } from '@/lib/supabase/server';

/** After the browser's signed uploads: each file is checked in Storage (present, right size) and marked ready or failed. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { t } = await getMessages();
  try {
    const { actor, denied } = await stagingActor();
    if (!actor) return denied;
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) return fail(404, 'not_found', t('staging.err.notFound'));
    const parsed = ConfirmBody.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const loaded = await loadDraft(await createServerSupabase(), id);
    // Staff: any draft; anyone else: only their own (0058; RLS hides the rest too).
    if (!loaded || !mayUseDraft(actor, loaded.draft)) return fail(404, 'not_found', t('staging.err.notFound'));
    if (loaded.draft.source !== 'browser') return fail(409, 'not_local', t('staging.err.notLocal'));
    return ok(await confirmFiles(id, parsed.data.fileIds));
  } catch (error) {
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('staging.err.migration'));
    return unexpected(error, '/api/staging/drafts/[id]/files/confirm');
  }
}
