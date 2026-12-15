import 'server-only';
import { checkSpendCap } from './spend';
import { countBudgetedUsageToday } from '@/lib/items/ai-queue';
import { queueSettings, type QueueSettings } from '@/lib/items/ai-queue-policy';
import { getCurrentProfile } from '@/lib/supabase/server';

/**
 * Whether a live reading (/api/analyze) may call the model now.
 *
 *   cap_reached     today's estimated spend reached AI_DAILY_USD_CAP (0045):
 *                   nobody's reading runs, experts' included.
 *   budget_reached  an anonymous contributor or a pending account, and today's
 *                   readings on such records reached AI_DAILY_BUDGET. Content
 *                   experts and administrators are not held to it (15.12.2026).
 *
 * null: go ahead. The upload itself is never refused: the contributor is told
 * there is no reading, and sends the item without one.
 */
export type LiveGate = 'cap_reached' | 'budget_reached' | null;

export async function liveReadingGate(settings: QueueSettings = queueSettings(), now: Date = new Date()): Promise<LiveGate> {
  if ((await checkSpendCap(now)).capped) return 'cap_reached';
  const profile = await getCurrentProfile().catch(() => null);
  if (profile && (profile.role === 'volunteer' || profile.role === 'admin')) return null;
  const used = await countBudgetedUsageToday(now).catch((error) => {
    // Unknown is not "full": a count that failed does not stop a contributor's reading.
    console.error('[live-gate] usage could not be counted', error);
    return 0;
  });
  return used >= settings.dailyBudget ? 'budget_reached' : null;
}
