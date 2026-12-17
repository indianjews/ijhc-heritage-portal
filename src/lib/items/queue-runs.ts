import 'server-only';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { createServerSupabase } from '@/lib/supabase/server';
import { isMigrationMissing } from '@/lib/batches/errors';
import type { QueueRunCaller } from './queue-health';

/**
 * The trace of queue runs that reached the server (0048). Written by
 * /api/cron/process-pending-ai as the service role; read by experts on
 * /review/upload-status. Recording never fails a run: a write that fails is
 * logged and forgotten.
 */

export type { QueueRunCaller } from './queue-health';

/** Vercel's scheduler announces itself; anything else is the GitHub workflow or a person. */
export function callerOf(userAgent: string | null): QueueRunCaller {
  return /vercel-cron/i.test(userAgent ?? '') ? 'vercel-cron' : 'external';
}

const KEPT_DAYS = 30;

export async function recordQueueRun(caller: QueueRunCaller, summary: Record<string, unknown>, now: Date = new Date()): Promise<void> {
  try {
    const admin = createAdminSupabase();
    const { error } = await admin.from('ai_queue_runs').insert({ caller, summary, ran_at: now.toISOString() });
    if (error) throw error;
    await admin.from('ai_queue_runs').delete().lt('ran_at', new Date(now.getTime() - KEPT_DAYS * 86_400_000).toISOString());
  } catch (error) {
    if (!isMigrationMissing(error)) console.warn('[queue] the run could not be recorded', (error as Error)?.message ?? error);
  }
}

export interface QueueRun { ranAt: string; caller: QueueRunCaller; summary: Record<string, unknown> }

/** The latest run of each kind, as the expert (RLS). Null before 0048. */
export async function readLatestQueueRuns(): Promise<{ external: QueueRun | null; fallback: QueueRun | null } | null> {
  const db = await createServerSupabase();
  const latest = async (caller: QueueRunCaller) => db.from('ai_queue_runs').select('ran_at, caller, summary')
    .eq('caller', caller).order('ran_at', { ascending: false }).limit(1).maybeSingle();
  const [external, fallback] = await Promise.all([latest('external'), latest('vercel-cron')]);
  for (const result of [external, fallback]) {
    if (result.error) {
      if (isMigrationMissing(result.error)) return null;
      throw result.error;
    }
  }
  const shape = (row: { ran_at: string; caller: QueueRunCaller; summary: Record<string, unknown> } | null) =>
    row ? { ranAt: row.ran_at, caller: row.caller, summary: row.summary ?? {} } : null;
  return { external: shape(external.data as never), fallback: shape(fallback.data as never) };
}
