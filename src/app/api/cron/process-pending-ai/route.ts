import { isCronHome } from '@/lib/cron-home';
import { timingSafeEqual } from 'node:crypto';
import { fail, ok, unexpected } from '@/lib/api';
import { processQueuedReadings } from '@/lib/items/ai-queue';
import { getMessages } from '@/lib/i18n';
import { callerOf, recordQueueRun } from '@/lib/items/queue-runs';
import { runSummary } from '@/lib/items/queue-health';

/**
 * The quiet-hours reading of queued analyses (bulk upload, 0041).
 *
 * Called every 10 minutes by the GitHub Actions workflow .github/workflows/ai-queue.yml,
 * and once a night by vercel.json (23:30 UTC) as a fallback. Overlapping calls
 * are safe: each reading is claimed with a conditional update. Guarded twice
 * more inside: it skips when people are using the archive (`busy`) or when
 * today's allowance is down to the reserve kept for them (`quota_reserve`),
 * so calling it often never spends more per day. A run stops claiming work
 * after AI_QUEUE_SOFT_LIMIT_MS (220 s; maxDuration is 300). See
 * src/lib/items/ai-queue-policy.ts and docs/RUNBOOK.md.
 *
 * Every call that gets past the secret leaves a row in ai_queue_runs (0048),
 * so /review/upload-status can say when the 10-minute run stops arriving.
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
  const caller = callerOf(request.headers.get('user-agent'));
  try {
    const result = await processQueuedReadings();
    await recordQueueRun(caller, runSummary(result as unknown as Record<string, unknown>));
    return ok(result);
  } catch (error) {
    await recordQueueRun(caller, { failed: true });
    return unexpected(error, '/api/cron/process-pending-ai');
  }
}
