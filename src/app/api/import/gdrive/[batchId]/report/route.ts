import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, unexpected } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import type { MessageKey } from '@/lib/i18n/messages';
import { driveImporter } from '@/lib/gdrive/guard';
import { readDriveReport } from '@/lib/gdrive/queries';
import { reportCsv, reportFileName } from '@/lib/gdrive/report';

/**
 * The skipped / failed files of one Drive import, as CSV (UTF-8 with BOM).
 * Experts and administrators only; read on their own session, so RLS
 * (is_volunteer()) answers too. Reasons are in the reader's language.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ batchId: string }> }) {
  const { t } = await getMessages();
  try {
    const { expert, denied } = await driveImporter();
    if (!expert) return denied;
    const { batchId } = await params;
    if (!z.string().uuid().safeParse(batchId).success) return fail(404, 'not_found', t('batches.notFound'));
    const report = await readDriveReport(batchId);
    if (!report) return fail(404, 'not_found', t('batches.notFound'));
    const csv = reportCsv(report.rows.map((row) => ({ path: row.path, fileName: row.fileName, reason: t(`gdrive.reason.${row.reasonKey}` as MessageKey) })));
    return new Response(csv, {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="${reportFileName(report.name)}"`,
        'cache-control': 'no-store',
      },
    });
  } catch (error) {
    return unexpected(error, '/api/import/gdrive/[batchId]/report');
  }
}
