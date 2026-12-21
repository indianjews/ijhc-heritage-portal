import { timingSafeEqual } from 'node:crypto';
import { isCronHome } from '@/lib/cron-home';
import { fail, ok, unexpected } from '@/lib/api';
import { getMessages } from '@/lib/i18n';
import { processDriveImports } from '@/lib/gdrive/worker';

/**
 * The background Google Drive import (0050): copies queued Drive files into
 * Storage and creates their archive items, which then wait for the AI reading
 * like any archive upload. Called by a Supabase pg_cron + pg_net job with
 * `Authorization: Bearer <CRON_SECRET>` (docs/RUNBOOK.md), the same way as
 * /api/cron/process-pending-ai. Overlapping calls are safe: each item is
 * claimed with a conditional update. A run stops taking new items after
 * IMPORT_SOFT_LIMIT_MS (220 s; maxDuration is 300).
 */
export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const offered = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from(`Bearer ${secret}`);
  if (!secret || offered.length !== expected.length || !timingSafeEqual(offered, expected)) {
    const { t } = await getMessages();
    return fail(401, 'unauthenticated', t('phase2.forbidden'));
  }
  if (!isCronHome()) return ok({ skipped: 'not the cron home' });
  try {
    return ok(await processDriveImports());
  } catch (error) {
    return unexpected(error, '/api/cron/process-gdrive-import');
  }
}
