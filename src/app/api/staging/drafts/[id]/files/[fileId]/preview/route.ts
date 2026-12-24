import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok, unexpected } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import { mayUseDraft, stagingActor } from '@/lib/staging/guard';
import { draftCreator, previewUrl } from '@/lib/staging/server';
import { createServerSupabase } from '@/lib/supabase/server';

/**
 * A short-lived (5 minute) signed URL for one staged page, from Storage only:
 * the same for a local and a Drive draft, and never a call to Drive.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  const { t } = await getMessages();
  try {
    const { actor, denied } = await stagingActor();
    if (!actor) return denied;
    const { id, fileId } = await params;
    if (!z.string().uuid().safeParse(id).success || !z.string().uuid().safeParse(fileId).success) return fail(404, 'not_found', t('staging.err.notFound'));
    const creator = await draftCreator(id);
    if (!creator || !mayUseDraft(actor, creator)) return fail(404, 'not_found', t('staging.err.notFound'));
    const db = await createServerSupabase();
    const { data: file, error } = await db.from('staging_files').select('id, draft_id, role, copy_status, storage_path')
      .eq('id', fileId).eq('draft_id', id).maybeSingle();
    if (error) throw error;
    if (!file || file.role !== 'media' || !file.storage_path) return fail(404, 'not_found', t('staging.err.notFound'));
    if (file.copy_status !== 'ready') return fail(409, 'not_ready', t('staging.err.notReady'));
    return ok({ url: await previewUrl(file.storage_path as string), expiresIn: 300 });
  } catch (error) {
    return unexpected(error, '/api/staging/drafts/[id]/files/[fileId]/preview');
  }
}
