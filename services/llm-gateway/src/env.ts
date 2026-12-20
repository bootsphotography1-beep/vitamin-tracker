/** Worker bindings, secrets and parsed configuration. Provider keys live only
 *  in Worker secrets (`wrangler secret put`), never in the iOS binary. */

import { checkProviderPolicy, type ModelRoute } from "./shared/policy";
import type { ModelPrice } from "./shared/pricing";

/** The subset of the Workers AI binding the gateway uses. */
export interface AiBinding {
  run(model: string, inputs: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
}

/** The subset of a Durable Object namespace the gateway uses. */
export interface LimiterNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(input: string | Request, init?: RequestInit): Promise<Response> };
}

export interface Env {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY?: string;
  /** Only for the shared food lookup cache table (no user rows). */
  SUPABASE_SERVICE_ROLE_KEY?: string;
  GEMINI_API_KEY?: string;
  /** Must be "paid". Anything else blocks every Gemini call (fail closed). */
  GEMINI_BILLING_TIER?: string;
  USDA_API_KEY?: string;
  /** Only "off" disables an approved outage fallback. Model IDs are pinned below. */
  VISION_FALLBACK?: string;
  TYPE_LOG_FALLBACK?: string;
  COACH_FALLBACK?: string;
  DAILY_PHOTO_CAP?: string;
  DAILY_TYPE_CAP?: string;
  DAILY_COACH_CAP?: string;
  GLOBAL_DAILY_SPEND_USD?: string;
  USDA_HOURLY_CAP?: string;
  ALLOWED_ORIGINS?: string;
  GATEWAY_PRICING_JSON?: string;
  AI?: AiBinding;
  USAGE_LIMITER?: LimiterNamespace;
}

export interface GatewayConfig {
  supabaseUrl: string;
  anonKey: string;
  serviceKey: string;
  geminiKey: string;
  geminiBillingTier: string;
  usdaKey: string;
  visionPrimary: ModelRoute;
  visionFallback: ModelRoute | null;
  typeLogModel: ModelRoute;
  typeLogFallback: ModelRoute | null;
  coachModel: ModelRoute;
  coachFallback: ModelRoute | null;
  caps: { photo: number; type: number; coach: number; globalSpendMicros: number; usdaHourly: number };
  allowedOrigins: string[];
  pricing?: Record<string, ModelPrice>;
}

export const GEMMA_MODEL = "@cf/google/gemma-4-26b-a4b-it";

export const DEFAULTS = {
  visionPrimary: { provider: "gemini", model: "gemini-2.5-flash-lite" },
  visionFallback: { provider: "workers-ai", model: "@cf/meta/llama-4-scout-17b-16e-instruct" },
  typeLogModel: { provider: "gemini", model: "gemini-3.1-flash-lite" },
  typeLogFallback: { provider: "workers-ai", model: GEMMA_MODEL },
  coachModel: { provider: "gemini", model: "gemini-3.5-flash-lite" },
  coachFallback: { provider: "workers-ai", model: GEMMA_MODEL },
  photoCap: 20,
  typeCap: 50,
  coachCap: 40,
  globalSpendUsd: 5,
  // USDA allows 1,000 requests per hour per IP; Worker egress IPs are shared, so stay well under it.
  usdaHourly: 900,
} as const;

function int(value: string | undefined, fallback: number, max: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.min(max, Math.floor(n)) : fallback;
}

function optionalRoute(value: string | undefined, fallback: ModelRoute): ModelRoute | null {
  return value?.trim().toLowerCase() === "off" ? null : fallback;
}

export function readConfig(env: Env): GatewayConfig {
  let pricing: Record<string, ModelPrice> | undefined;
  if (env.GATEWAY_PRICING_JSON) {
    try {
      pricing = JSON.parse(env.GATEWAY_PRICING_JSON) as Record<string, ModelPrice>;
    } catch {
      pricing = undefined;
    }
  }
  const dailySpend = Number(env.GLOBAL_DAILY_SPEND_USD);
  const spendUsd = env.GLOBAL_DAILY_SPEND_USD && dailySpend >= 0 ? Math.min(dailySpend, DEFAULTS.globalSpendUsd) : DEFAULTS.globalSpendUsd;
  return {
    supabaseUrl: (env.SUPABASE_URL ?? "").replace(/\/+$/, ""),
    anonKey: env.SUPABASE_ANON_KEY ?? "",
    serviceKey: env.SUPABASE_SERVICE_ROLE_KEY ?? "",
    geminiKey: env.GEMINI_API_KEY ?? "",
    geminiBillingTier: env.GEMINI_BILLING_TIER ?? "",
    usdaKey: env.USDA_API_KEY ?? "",
    visionPrimary: DEFAULTS.visionPrimary,
    visionFallback: optionalRoute(env.VISION_FALLBACK, DEFAULTS.visionFallback),
    typeLogModel: DEFAULTS.typeLogModel,
    typeLogFallback: optionalRoute(env.TYPE_LOG_FALLBACK, DEFAULTS.typeLogFallback),
    coachModel: DEFAULTS.coachModel,
    coachFallback: optionalRoute(env.COACH_FALLBACK, DEFAULTS.coachFallback),
    caps: {
      photo: int(env.DAILY_PHOTO_CAP, DEFAULTS.photoCap, DEFAULTS.photoCap),
      type: int(env.DAILY_TYPE_CAP, DEFAULTS.typeCap, DEFAULTS.typeCap),
      coach: int(env.DAILY_COACH_CAP, DEFAULTS.coachCap, DEFAULTS.coachCap),
      globalSpendMicros: Math.round(spendUsd * 1_000_000),
      usdaHourly: Math.min(950, int(env.USDA_HOURLY_CAP, DEFAULTS.usdaHourly, 950)),
    },
    allowedOrigins: (env.ALLOWED_ORIGINS ?? "capacitor://localhost,https://localhost")
      .split(",").map((origin) => origin.trim()).filter(Boolean),
    ...(pricing ? { pricing } : {}),
  };
}

/** Every configured model route must pass the provider policy, or the route is unusable. */
export function routeAllowed(config: GatewayConfig, model: ModelRoute): boolean {
  return checkProviderPolicy(model, { geminiBillingTier: config.geminiBillingTier }).ok;
}
