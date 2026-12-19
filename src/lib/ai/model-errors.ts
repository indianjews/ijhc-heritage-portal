/**
 * What went wrong with a model call, said precisely, and whether trying again
 * later can help. Pure; no SDK import, so tests and the queue can use it.
 *
 * 17.12.2026: a reading failed as "Gemini returned an empty response." with
 * nothing else — not why the model stopped, not whether the prompt was
 * blocked, not how many tokens went where. The error now carries all of it,
 * and the problem log (via describeThrown) gets it in the message.
 */

/** The parts of a GenerateContentResponse that explain an empty answer. */
export interface ResponseLike {
  candidates?: { finishReason?: string; finishMessage?: string; safetyRatings?: { category?: string; blocked?: boolean; probability?: string }[] }[];
  promptFeedback?: { blockReason?: string; blockReasonMessage?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; totalTokenCount?: number };
}

export interface EmptyResponseDetails {
  model: string;
  finishReason: string | null;
  finishMessage: string | null;
  blockReason: string | null;
  blockReasonMessage: string | null;
  /** Safety categories the model marked as blocked. */
  blockedCategories: string[];
  promptTokens: number | null;
  outputTokens: number | null;
  thoughtsTokens: number | null;
  /** Candidates returned at all (0 when the prompt itself was blocked). */
  candidates: number;
}

export function emptyResponseDetails(response: ResponseLike | null | undefined, model: string): EmptyResponseDetails {
  const candidate = response?.candidates?.[0];
  const usage = response?.usageMetadata;
  return {
    model,
    finishReason: candidate?.finishReason ?? null,
    finishMessage: candidate?.finishMessage ?? null,
    blockReason: response?.promptFeedback?.blockReason ?? null,
    blockReasonMessage: response?.promptFeedback?.blockReasonMessage ?? null,
    blockedCategories: (candidate?.safetyRatings ?? []).filter((r) => r.blocked).map((r) => String(r.category ?? 'unknown')),
    promptTokens: usage?.promptTokenCount ?? null,
    outputTokens: usage?.candidatesTokenCount ?? null,
    thoughtsTokens: usage?.thoughtsTokenCount ?? null,
    candidates: response?.candidates?.length ?? 0,
  };
}

/** One line for the problem log: everything that explains the empty answer. */
export function describeEmptyResponse(d: EmptyResponseDetails): string {
  const parts = [
    `model ${d.model}`,
    `finishReason ${d.finishReason ?? 'none'}`,
    d.finishMessage ? `finishMessage "${d.finishMessage.slice(0, 200)}"` : null,
    `blockReason ${d.blockReason ?? 'none'}`,
    d.blockReasonMessage ? `blockReasonMessage "${d.blockReasonMessage.slice(0, 200)}"` : null,
    d.blockedCategories.length ? `blocked ${d.blockedCategories.join(', ')}` : null,
    `candidates ${d.candidates}`,
    `tokens prompt ${d.promptTokens ?? '?'} / output ${d.outputTokens ?? '?'} / thinking ${d.thoughtsTokens ?? '?'}`,
  ].filter(Boolean);
  return `Gemini returned an empty response (${parts.join('; ')}).`;
}

/** Finish reasons that are the content's or the prompt's fault: another try gives the same answer. */
const FINAL_FINISH = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION', 'IMAGE_SAFETY', 'LANGUAGE', 'MAX_TOKENS']);

export class EmptyModelResponse extends Error {
  readonly code = 'empty_response';
  constructor(readonly details: EmptyResponseDetails) {
    super(describeEmptyResponse(details));
    this.name = 'EmptyModelResponse';
  }
}

/** An answer that filled the output budget (a long transcript): its usage, for the log. */
export function describeTokens(response: ResponseLike | null | undefined): string {
  const u = response?.usageMetadata;
  return `tokens prompt ${u?.promptTokenCount ?? '?'} / output ${u?.candidatesTokenCount ?? '?'} / thinking ${u?.thoughtsTokenCount ?? '?'}`;
}

const NETWORK_CODES = new Set(['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EPIPE', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']);

/**
 * Worth another try later: an empty answer the model gave for no stated
 * reason, a refusal for want of allowance (429), the service failing (5xx),
 * the network failing, or a reading that ran out of time. Not worth it: a
 * blocked or unsafe answer, an answer too long to hold, a bad request, a
 * file the model refuses. The spend cap is neither: it is handled before this.
 */
export function isTransientAiError(error: unknown): boolean {
  const e = error as { code?: string; details?: EmptyResponseDetails; status?: number; name?: string; message?: string; cause?: { code?: string } } | null;
  if (!e) return false;
  if (e.code === 'cap_reached') return false;
  if (e.code === 'empty_response' && e.details) {
    return !e.details.blockReason && !e.details.blockedCategories.length && !FINAL_FINISH.has(e.details.finishReason ?? '');
  }
  const status = Number(e.status);
  if (status === 429 || status === 408 || (status >= 500 && status <= 599)) return true;
  const message = String(e.message ?? '');
  if (/RESOURCE_EXHAUSTED|UNAVAILABLE|INTERNAL|DEADLINE_EXCEEDED|overloaded|try again later/i.test(message)) return true;
  if (e.name === 'TimeoutError' || e.name === 'AbortError') return true;
  if (NETWORK_CODES.has(String(e.code ?? '')) || NETWORK_CODES.has(String(e.cause?.code ?? ''))) return true;
  if (e.name === 'TypeError' && /fetch failed|network/i.test(message)) return true;
  return false;
}

/** Automatic retries a queued reading gets after a transient failure: 3 attempts in all. */
export const QUEUE_AUTO_RETRIES = 2;
