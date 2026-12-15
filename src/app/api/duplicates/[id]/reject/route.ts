import { NextRequest } from 'next/server';
import { getMessages } from '@/lib/i18n';
import { fail, ok, unexpected } from '@/lib/api';
import { isMigrationMissing } from '@/lib/batches/errors';
import { expertFor } from '@/lib/duplicates/guard';
import { rejectEnrichment } from '@/lib/duplicates/mutations';

/** "Reject": the new text is set aside; the record is not touched. Experts and administrators only. */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { t } = await getMessages();
  try {
    const who = await expertFor(params, t);
    if ('refusal' in who) return who.refusal;
    if (!(await rejectEnrichment(who.id, who.expert))) return fail(404, 'not_found', t('dup.err.notFound'));
    return ok({ id: who.id });
  } catch (error) {
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('dup.migration'));
    return unexpected(error, '/api/duplicates/[id]/reject');
  }
}
