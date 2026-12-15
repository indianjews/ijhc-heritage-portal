import { NextRequest } from 'next/server';
import { z } from 'zod';
import { getMessages } from '@/lib/i18n';
import { fail, invalid, ok, readJson, unexpected } from '@/lib/api';
import { isMigrationMissing } from '@/lib/batches/errors';
import { expertFor } from '@/lib/duplicates/guard';
import { approveEnrichment } from '@/lib/duplicates/mutations';

/**
 * "Approve & update item": the expert's edited text becomes the record's
 * description, and the enrichment is `merged`. No model call. On a published
 * record, only someone who may edit it (canEditRecord, and RLS 0036).
 */
const Body = z.object({ text: z.string().trim().min(1).max(100_000) }).strict();

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { t } = await getMessages();
  try {
    const who = await expertFor(params, t);
    if ('refusal' in who) return who.refusal;
    const parsed = Body.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const result = await approveEnrichment(who.id, parsed.data.text, who.expert);
    if (result.ok) return ok({ id: who.id });
    if (result.code === 'not_found') return fail(404, 'not_found', t('dup.err.notFound'));
    if (result.code === 'closed') return fail(409, 'closed', t('dup.err.closed'));
    return fail(403, 'forbidden', t('dup.err.cannotEdit'));
  } catch (error) {
    if (isMigrationMissing(error)) return fail(503, 'migration_required', t('dup.migration'));
    return unexpected(error, '/api/duplicates/[id]/approve');
  }
}
