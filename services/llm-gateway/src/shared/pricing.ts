/** Token pricing used for spend caps and the harness's cost per 1k meals.
 *
 *  USD per 1M tokens. `verified: false` marks a placeholder that must be
 *  checked against the provider's current pricing page before the numbers are
 *  relied on; override any row with GATEWAY_PRICING_JSON (Worker) or
 *  --pricing <file> (harness). Workers AI is billed in Neurons; the rows below
 *  are its published per-token equivalents beyond the free daily Neurons. */

export interface ModelPrice {
  inputPerM: number;
  outputPerM: number;
  verified: boolean;
}

export const DEFAULT_PRICING: Record<string, ModelPrice> = {
  // Standard paid text/image rates, including thinking tokens. https://ai.google.dev/gemini-api/docs/pricing
  "gemini-2.5-flash-lite": { inputPerM: 0.1, outputPerM: 0.4, verified: true },
  "gemini-3.1-flash-lite": { inputPerM: 0.25, outputPerM: 1.5, verified: true },
  "gemini-3.5-flash-lite": { inputPerM: 0.3, outputPerM: 2.5, verified: true },
  "@cf/meta/llama-4-scout-17b-16e-instruct": { inputPerM: 0.27, outputPerM: 0.85, verified: true },
  "@cf/meta/llama-3.2-11b-vision-instruct": { inputPerM: 0.049, outputPerM: 0.68, verified: false },
  "@cf/google/gemma-4-26b-a4b-it": { inputPerM: 0.1, outputPerM: 0.3, verified: true },
};

/** Fallback for an unknown model: deliberately pessimistic so caps stay safe. */
const UNKNOWN: ModelPrice = { inputPerM: 1, outputPerM: 5, verified: false };

export function priceFor(model: string, overrides?: Record<string, ModelPrice>): ModelPrice {
  return overrides?.[model] ?? DEFAULT_PRICING[model] ?? UNKNOWN;
}

/** Cost in micro-USD (integer) so Durable Object counters never drift. */
export function costMicros(model: string, inputTokens: number, outputTokens: number, overrides?: Record<string, ModelPrice>): number {
  const price = priceFor(model, overrides);
  return Math.ceil(inputTokens * price.inputPerM + outputTokens * price.outputPerM);
}

/** Image token estimate by media resolution (used before a call; the reply's usage metadata replaces it). */
export function imageTokens(model: string, resolution: "low" | "medium" | "high"): number {
  const gen3 = /^gemini-3/.test(model);
  if (resolution === "low") return gen3 ? 280 : 66;
  if (resolution === "medium") return gen3 ? 560 : 258;
  return gen3 ? 1120 : 1032;
}
