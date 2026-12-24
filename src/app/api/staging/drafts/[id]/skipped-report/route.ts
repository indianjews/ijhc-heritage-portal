import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, unexpected } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import type { MessageKey } from '@/lib/i18n/messages';
import { reportCsv, reportFileName } from '@/lib/gdrive/report';
import { mayUseDraft, stagingActor } from '@/lib/staging/guard';
import { loadDraft, reportRows } from '@/lib/staging/server';
import { createServerSupabase } from '@/lib/supabase/server';

/** The draft's Drive files left out at inspection and files that failed to reach staging/, as CSV (UTF-8 BOM, formula-safe). */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { t } = await getMessages();
  try {
    const { actor, denied } = await stagingActor();
    if (!actor) return denied;
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) return fail(404, 'not_found', t('staging.err.notFound'));
    const loaded = await loadDraft(await createServerSupabase(), id);
    // Staff: any draft; anyone else: only their own (0058; RLS hides the rest too).
    if (!loaded || !mayUseDraft(actor, loaded.draft)) return fail(404, 'not_found', t('staging.err.notFound'));
    const rows = reportRows(loaded.draft, loaded.tree).map((r) => ({ path: r.path, fileName: r.fileName, reason: t(`gdrive.reason.${r.reasonKey}` as MessageKey) }));
    return new Response(reportCsv(rows), {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="${reportFileName(loaded.draft.title)}"`,
        'cache-control': 'no-store',
      },
    });
  } catch (error) {
    return unexpected(error, '/api/staging/drafts/[id]/skipped-report');
  }
}
