/** Worker bindings, secrets and parsed configuration. Provider keys live only
 *  in Worker secrets (`wrangler secret put`), never in the iOS binary. */

import { checkProviderPolicy, parseModelRoute, type ModelRoute } from "./shared/policy";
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
  /** Gemini is the main model on every route. Each *_FALLBACK route runs only
   *  when Gemini is unavailable or its call fails; "off" disables it. */
  VISION_PRIMARY?: string;
  VISION_ESCALATION?: string;
  VISION_FALLBACK?: string;
  TYPE_LOG_MODEL?: string;
  TYPE_LOG_FALLBACK?: string;
  COACH_MODEL?: string;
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
  visionEscalation: ModelRoute;
  visionFallback: ModelRoute | null;
  typeLogModel: ModelRoute;
  typeLogFallback: ModelRoute | null;
  coachModel: ModelRoute;
  coachFallback: ModelRoute | null;
  caps: { photo: number; type: number; coach: number; globalSpendMicros: number; usdaHourly: number };
  allowedOrigins: string[];
  pricing?: Record<string, ModelPrice>;
}

export const DEFAULTS = {
  visionPrimary: "gemini:gemini-3.5-flash-lite",
  visionEscalation: "gemini:gemini-3.8-flash",
  visionFallback: "workers-ai:@cf/meta/llama-4-scout-17b-16e-instruct",
  typeLogModel: "gemini:gemini-3.5-flash-lite",
  typeLogFallback: "workers-ai:@cf/qwen/qwen3-30b-a3b-fp8",
  coachModel: "gemini:gemini-3.5-flash-lite",
  coachFallback: "workers-ai:@cf/google/gemma-4-26b-a4b-it",
  photoCap: 30,
  typeCap: 150,
  coachCap: 80,
  globalSpendUsd: 5,
  // USDA allows 1,000 requests per hour per IP; Worker egress IPs are shared, so stay well under it.
  usdaHourly: 900,
} as const;

function int(value: string | undefined, fallback: number, max: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.min(max, Math.floor(n)) : fallback;
}

function route(value: string | undefined, fallback: string): ModelRoute {
  return parseModelRoute(value?.trim() || fallback) ?? (parseModelRoute(fallback) as ModelRoute);
}

function optionalRoute(value: string | undefined, fallback: string): ModelRoute | null {
  return value?.trim().toLowerCase() === "off" ? null : route(value, fallback);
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
  return {
    supabaseUrl: (env.SUPABASE_URL ?? "").replace(/\/+$/, ""),
    anonKey: env.SUPABASE_ANON_KEY ?? "",
    serviceKey: env.SUPABASE_SERVICE_ROLE_KEY ?? "",
    geminiKey: env.GEMINI_API_KEY ?? "",
    geminiBillingTier: env.GEMINI_BILLING_TIER ?? "",
    usdaKey: env.USDA_API_KEY ?? "",
    visionPrimary: route(env.VISION_PRIMARY, DEFAULTS.visionPrimary),
    visionEscalation: route(env.VISION_ESCALATION, DEFAULTS.visionEscalation),
    visionFallback: optionalRoute(env.VISION_FALLBACK, DEFAULTS.visionFallback),
    typeLogModel: route(env.TYPE_LOG_MODEL, DEFAULTS.typeLogModel),
    typeLogFallback: optionalRoute(env.TYPE_LOG_FALLBACK, DEFAULTS.typeLogFallback),
    coachModel: route(env.COACH_MODEL, DEFAULTS.coachModel),
    coachFallback: optionalRoute(env.COACH_FALLBACK, DEFAULTS.coachFallback),
    caps: {
      photo: int(env.DAILY_PHOTO_CAP, DEFAULTS.photoCap, 1000),
      type: int(env.DAILY_TYPE_CAP, DEFAULTS.typeCap, 5000),
      coach: int(env.DAILY_COACH_CAP, DEFAULTS.coachCap, 5000),
      globalSpendMicros: Math.round((Number(env.GLOBAL_DAILY_SPEND_USD) >= 0 && env.GLOBAL_DAILY_SPEND_USD
        ? Number(env.GLOBAL_DAILY_SPEND_USD) : DEFAULTS.globalSpendUsd) * 1_000_000),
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
