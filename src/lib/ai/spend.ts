import 'server-only';
import type { GoogleGenAI } from '@google/genai';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { israelToday } from '@/lib/upload/archive-access';
import { capReached, estimateUsd, spendSettings, tokensOf, type SpendSettings, type UsageLike } from './spend-policy';

/**
 * The daily Gemini spend ledger and the hard cap (0045).
 *
 * `meteredClient` is the one way the archive calls Gemini: before each
 * `generateContent` it checks today's estimate against the cap and refuses
 * with `SpendCapReached`; after each one it adds the call's tokens and price.
 * Reads and writes are the service role's — the table is closed to everyone
 * but administrators, who may read it.
 *
 * Fail-open, and said in the log: if the ledger cannot be read (0045 not
 * applied, or the database not answering) the call goes ahead. The cap is a
 * brake on cost, not a reason for the archive to stop working.
 */

export class SpendCapReached extends Error {
  readonly code = 'cap_reached';
  constructor(readonly usd: number, readonly capUsd: number) {
    super(`The daily AI spend cap is reached ($${usd.toFixed(2)} of $${capUsd.toFixed(2)}).`);
    this.name = 'SpendCapReached';
  }
}

export function isSpendCapReached(error: unknown): error is SpendCapReached {
  return (error as { code?: string } | null)?.code === 'cap_reached';
}

export interface SpendToday {
  date: string;
  usd: number;
  inputTokens: number;
  outputTokens: number;
  capUsd: number;
  capped: boolean;
  alertSentAt: string | null;
  /** False when the ledger could not be read (0045 not applied). */
  recorded: boolean;
}

let warned = false;
function warnOnce(what: string, error: unknown) {
  if (warned) return;
  warned = true;
  console.warn(`[spend] ${what}; the AI spend cap is not enforced until this is fixed`, (error as Error)?.message ?? error);
}

export async function readSpendToday(now: Date = new Date(), settings: SpendSettings = spendSettings()): Promise<SpendToday> {
  const date = israelToday(now);
  const empty = { date, usd: 0, inputTokens: 0, outputTokens: 0, capUsd: settings.capUsd, alertSentAt: null };
  let data: Record<string, unknown> | null = null;
  let error: unknown = null;
  try {
    ({ data, error } = await createAdminSupabase().from('ai_daily_spend')
      .select('estimated_usd, input_tokens, output_tokens, cap_alert_sent_at').eq('spend_date', date).maybeSingle());
  } catch (thrown) {
    error = thrown;
  }
  if (error) {
    warnOnce('the spend ledger could not be read', error);
    return { ...empty, capped: false, recorded: false };
  }
  const usd = Number(data?.estimated_usd ?? 0);
  return {
    ...empty,
    usd,
    inputTokens: Number(data?.input_tokens ?? 0),
    outputTokens: Number(data?.output_tokens ?? 0),
    alertSentAt: (data?.cap_alert_sent_at as string | null) ?? null,
    capped: capReached(usd, settings),
    recorded: true,
  };
}

/**
 * Mails the administrators, once a day. The claim is a conditional update
 * (`cap_alert_sent_at is null`), so of two calls that reach the cap together
 * only one sends; if the mail does not go, the claim is released for the next.
 */
export async function alertCapOnce(date: string, usd: number, settings: SpendSettings = spendSettings()): Promise<boolean> {
  const admin = createAdminSupabase();
  const { data: claimed, error } = await admin.from('ai_daily_spend')
    .update({ cap_alert_sent_at: new Date().toISOString() })
    .eq('spend_date', date).is('cap_alert_sent_at', null)
    .select('spend_date');
  if (error || !claimed?.length) return false;

  const { data: admins } = await admin.from('profiles').select('email').eq('role', 'admin');
  // Loaded here, not at the top: every Gemini caller imports this file, and
  // the templates bring the reader's language with them.
  const [{ sendMail }, { spendCapMail }] = await Promise.all([import('@/lib/mail'), import('@/lib/mail/templates')]);
  const to = [...new Set((admins ?? []).map((a) => String(a.email ?? '').trim()).filter(Boolean))];
  const sent = to.length > 0 && await sendMail(spendCapMail(to.join(', '), { date, usd, capUsd: settings.capUsd }));
  if (!sent) {
    await admin.from('ai_daily_spend').update({ cap_alert_sent_at: null }).eq('spend_date', date);
    console.error('[spend] the cap is reached and the administrators could not be mailed');
  }
  return sent;
}

/** The gate before a model call. Mails the administrators if it finds the cap reached and nobody told yet. */
export async function checkSpendCap(now: Date = new Date(), settings: SpendSettings = spendSettings()): Promise<SpendToday> {
  const today = await readSpendToday(now, settings);
  if (today.capped && !today.alertSentAt) await alertCapOnce(today.date, today.usd, settings).catch(() => false);
  return today;
}

/** Adds one call to today's row; returns the new day total, or null when nothing was recorded. */
export async function recordUsage(
  usage: UsageLike | null | undefined, searched = false, now: Date = new Date(), settings: SpendSettings = spendSettings(),
): Promise<number | null> {
  const tokens = tokensOf(usage);
  const usd = estimateUsd(tokens, settings, searched);
  if (!tokens.input && !tokens.output && !usd) return null;
  const date = israelToday(now);
  let data: unknown = null;
  let error: unknown = null;
  try {
    ({ data, error } = await createAdminSupabase().rpc('increment_ai_daily_spend', {
      p_date: date, p_input_tokens: tokens.input, p_output_tokens: tokens.output, p_usd: usd,
    }));
  } catch (thrown) {
    error = thrown;
  }
  if (error) {
    warnOnce('a model call could not be added to the spend ledger', error);
    return null;
  }
  const total = Number(data ?? 0);
  if (capReached(total, settings)) await alertCapOnce(date, total, settings).catch(() => false);
  return total;
}

type Response = Awaited<ReturnType<GoogleGenAI['models']['generateContent']>>;

/** True when the answer was grounded with Google Search, which is billed per call. */
function usedSearch(response: Response): boolean {
  const grounding = response?.candidates?.[0]?.groundingMetadata as { webSearchQueries?: unknown[] } | undefined;
  return Boolean(grounding?.webSearchQueries?.length);
}

/**
 * The archive's Gemini client: every `generateContent` is checked against the
 * cap first and counted after. Wrap every client the archive makes with this.
 */
export function meteredClient<T extends GoogleGenAI>(client: T): T {
  const models = client.models as unknown as { generateContent: (params: unknown) => Promise<Response> };
  const call = models.generateContent.bind(models);
  models.generateContent = async (params: unknown) => {
    const today = await checkSpendCap();
    if (today.capped) throw new SpendCapReached(today.usd, today.capUsd);
    const response = await call(params);
    await recordUsage(response?.usageMetadata, usedSearch(response)).catch((error) => warnOnce('recording failed', error));
    return response;
  };
  return client;
}
