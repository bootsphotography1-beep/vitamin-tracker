/** Provider privacy policy. Enforced in the Worker before every model call,
 *  in the stress-test harness before any live run, and documented in
 *  services/llm-gateway/README.md.
 *
 *  Gemini is the main model on every route. Production user photos and
 *  health logs may only go to:
 *    - the PAID Gemini API tier (approved by Fin, 2026-12-19), or
 *    - Cloudflare Workers AI, used only as the fallback when Gemini fails
 *      (no training on inputs, no prompt retention).
 *  Never: Gemini's free tier, OpenRouter `:free` models, Groq's free tier or
 *  DeepSeek's first-party API. Anything not on the allowlist fails closed. */

export const APPROVED_PROVIDERS = ["gemini", "workers-ai"] as const;
export type ApprovedProvider = (typeof APPROVED_PROVIDERS)[number];

export interface ModelRoute {
  provider: string;
  model: string;
}

export interface PolicyContext {
  /** Must be exactly "paid": the Gemini key belongs to a billing-enabled Cloud project. */
  geminiBillingTier?: string;
}

export type PolicyBlock =
  | "provider_not_approved"
  | "free_model"
  | "deepseek_first_party"
  | "gemini_free_tier"
  | "bad_model_id";

export type PolicyResult = { ok: true; provider: ApprovedProvider } | { ok: false; reason: PolicyBlock };

const BLOCKED_PROVIDERS = /^(?:openrouter|groq|deepseek|together-free|huggingface-free)$/i;

export function checkProviderPolicy(route: ModelRoute, ctx: PolicyContext): PolicyResult {
  const provider = route.provider.trim().toLowerCase();
  const model = route.model.trim();
  if (/:free\b/i.test(model) || /\bfree\b/i.test(provider)) return { ok: false, reason: "free_model" };
  if (provider === "deepseek" || /^deepseek[-/]/i.test(model) && provider !== "workers-ai") {
    return { ok: false, reason: "deepseek_first_party" };
  }
  if (BLOCKED_PROVIDERS.test(provider) || !(APPROVED_PROVIDERS as readonly string[]).includes(provider)) {
    return { ok: false, reason: "provider_not_approved" };
  }
  if (provider === "gemini") {
    if (!/^gemini-[a-z0-9.-]+$/i.test(model)) return { ok: false, reason: "bad_model_id" };
    if ((ctx.geminiBillingTier ?? "").trim().toLowerCase() !== "paid") return { ok: false, reason: "gemini_free_tier" };
    return { ok: true, provider: "gemini" };
  }
  if (!/^@cf\/[a-z0-9._-]+\/[a-z0-9._-]+$/i.test(model)) return { ok: false, reason: "bad_model_id" };
  return { ok: true, provider: "workers-ai" };
}

/** Parse "gemini:gemini-2.5-flash-lite" or "workers-ai:@cf/meta/llama-4-scout-17b-16e-instruct". */
export function parseModelRoute(value: string): ModelRoute | null {
  const index = value.indexOf(":");
  if (index <= 0) return null;
  return { provider: value.slice(0, index).trim(), model: value.slice(index + 1).trim() };
}
