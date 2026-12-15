/**
 * What a Gemini call costs, and when the day's spending stops. Pure.
 *
 * Every call's `usageMetadata` is turned into tokens and an estimated price,
 * added to today's row in `ai_daily_spend` (0045), and once today's estimate
 * reaches the cap the archive stops calling the model until tomorrow — every
 * call, live or background, whoever is asking. "Today" is the Israel date.
 *
 * The prices are estimates the archive keeps for itself, not Google's bill.
 * Defaults are the Gemini 3 Flash list prices (USD per million tokens; the
 * models in src/lib/ai/models.json are that family); set the variables to
 * the current prices of GEMINI_MODEL. Rounded up, a cap estimated high stops
 * early, never late.
 */

export interface SpendSettings {
  /** Stop calling the model once today's estimate reaches this (USD). */
  capUsd: number;
  /** USD per million input tokens: prompt, images, PDFs, tool-use prompt. */
  inputPerMillion: number;
  /** USD per million output tokens: the answer and the model's thinking. */
  outputPerMillion: number;
  /** USD per call that used Google Search grounding, billed apart from tokens. */
  searchPerCall: number;
}

function money(raw: string | undefined, fallback: number, max: number): number {
  if (!raw?.trim()) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= max ? n : fallback;
}

/** Settings from the environment; every variable is optional, out-of-range values fall back. */
export function spendSettings(env: Record<string, string | undefined> = process.env): SpendSettings {
  return {
    capUsd: money(env.AI_DAILY_USD_CAP, 50, 100_000),
    inputPerMillion: money(env.GEMINI_PRICE_INPUT_PER_M, 0.5, 1_000),
    outputPerMillion: money(env.GEMINI_PRICE_OUTPUT_PER_M, 3, 1_000),
    searchPerCall: money(env.GEMINI_PRICE_SEARCH_PER_CALL, 0.035, 10),
  };
}

/** The parts of the SDK's usageMetadata that are billed. */
export interface UsageLike {
  promptTokenCount?: number;
  toolUsePromptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
}

const count = (n: number | undefined) => (Number.isFinite(n) && n! > 0 ? Math.round(n!) : 0);

/** Input and output tokens of one call. Thinking is billed as output. */
export function tokensOf(usage: UsageLike | null | undefined): { input: number; output: number } {
  return {
    input: count(usage?.promptTokenCount) + count(usage?.toolUsePromptTokenCount),
    output: count(usage?.candidatesTokenCount) + count(usage?.thoughtsTokenCount),
  };
}

/** Estimated USD for one call, rounded up to the ledger's 1/10,000 of a dollar. */
export function estimateUsd(tokens: { input: number; output: number }, settings: SpendSettings, searched = false): number {
  const usd = (tokens.input * settings.inputPerMillion + tokens.output * settings.outputPerMillion) / 1_000_000
    + (searched ? settings.searchPerCall : 0);
  return Math.ceil(usd * 10_000 - 1e-9) / 10_000;
}

export function capReached(todayUsd: number, settings: SpendSettings): boolean {
  return todayUsd >= settings.capUsd;
}
