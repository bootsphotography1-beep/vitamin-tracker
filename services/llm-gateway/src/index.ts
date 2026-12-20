/** Mike LLM gateway (Cloudflare Worker): POST /photo-log, /type-log, /coach.
 *
 *  Every request: CORS check -> Supabase token verification -> per-user daily
 *  cap -> global daily spend reservation -> provider policy -> model call ->
 *  spend settlement -> token-count-only usage log. Provider keys exist only
 *  as Worker secrets. See README.md for the privacy rules this enforces. */

import { verifySupabaseUser, type FetchLike, type VerifiedUser } from "./auth";
import { runCoach, normalizeCoachRequest, supabaseMemory } from "./coach";
import { readConfig, routeAllowed, type Env, type GatewayConfig } from "./env";
import { groundBarcode, groundFood, type GroundingDeps } from "./grounding";
import { corsHeaders, fail, json, logUsage, readJsonCapped, type UsageLine } from "./http";
import { cleanImage, encodeBase64 } from "./image";
import { durableLimiter, type CappedRoute, type Limiter } from "./limits";
import { NoUsableRouteError, UnreadablePhotoError, runPhotoPipeline } from "./photoLog";
import { PolicyBlockedError, assertAllowed, callJson, type JsonRequest, type ProviderDeps } from "./providers";
import { costMicros, imageTokens } from "./shared/pricing";
import type { ModelRoute } from "./shared/policy";
import type { CoachEvent } from "./shared/coach";
import { UnreadableLineError, cleanLine, runTypeLog } from "./typeLog";

export { UsageLimiter } from "./limits";

export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

export interface Overrides {
  fetch?: FetchLike;
  limiter?: Limiter;
  now?: () => number;
  log?: (line: string) => void;
}

const MAX_PHOTO_BODY = 1_300_000;
const MAX_TEXT_BODY = 16_000;

interface Context {
  config: GatewayConfig;
  user: VerifiedUser;
  limiter: Limiter;
  fetch: FetchLike;
  now: () => number;
  cors: Record<string, string>;
  ctx: ExecutionContextLike;
  log: (line: string) => void;
  providerDeps: ProviderDeps;
  grounding: GroundingDeps;
}

const CAP_FOR: Record<CappedRoute, (config: GatewayConfig) => number> = {
  photo: (config) => config.caps.photo,
  type: (config) => config.caps.type,
  coach: (config) => config.caps.coach,
};

/** Per-user cap then global spend reservation. Returns an error response or a settle function. */
async function admit(c: Context, route: CappedRoute, estimateMicros: number): Promise<Response | ((actualMicros: number) => void)> {
  if (!(await c.limiter.takeUser(c.user.id, route, CAP_FOR[route](c.config)))) return fail("user_cap", c.cors);
  if (!(await c.limiter.reserveSpend(estimateMicros, c.config.caps.globalSpendMicros))) {
    await c.limiter.releaseUser(c.user.id, route);
    return fail("global_cap", c.cors);
  }
  return (actualMicros: number) => {
    c.ctx.waitUntil(c.limiter.settleSpend(actualMicros - estimateMicros).catch(() => undefined));
  };
}

function usage(c: Context, line: Omit<UsageLine, "ms"> & { started: number }): void {
  const { started, ...rest } = line;
  logUsage({ ...rest, ms: c.now() - started }, c.log);
}

function callModel(c: Context) {
  return (route: ModelRoute, request: JsonRequest) => callJson(route, request, c.providerDeps);
}

async function photoLog(c: Context, body: Record<string, unknown>): Promise<Response> {
  const image = body.image as { data?: unknown } | undefined;
  const cleaned = cleanImage(typeof image?.data === "string" ? image.data : "");
  if (typeof cleaned === "string") return fail(cleaned, c.cors);
  const primary = c.config.visionBackend === "workers-ai" ? c.config.visionWorkersAi : c.config.visionPrimary;
  const estimate = costMicros(c.config.visionPrimary.model, imageTokens(c.config.visionPrimary.model, "medium") + 400, 600, c.config.pricing)
    + costMicros(c.config.visionEscalation.model, imageTokens(c.config.visionEscalation.model, "high") + 400, 600, c.config.pricing);
  const admitted = await admit(c, "photo", estimate);
  if (admitted instanceof Response) return admitted;
  const started = c.now();
  try {
    const result = await runPhotoPipeline(
      { image: { mime: cleaned.mime, base64: encodeBase64(cleaned.bytes) }, caption: body.caption as string, mealSlot: body.mealSlot as string },
      { primary, escalation: c.config.visionEscalation, fallback: c.config.visionWorkersAi },
      {
        callModel: callModel(c),
        ground: (query, options) => groundFood(query, options, c.grounding),
        routeUsable: (route) => routeAllowed(c.config, route) && (route.provider !== "workers-ai" || !!c.providerDeps.ai)
          && (route.provider !== "gemini" || !!c.config.geminiKey),
      },
    );
    const actual = result.attempts.reduce((sum, a) => sum + costMicros(a.model, a.usage.inputTokens, a.usage.outputTokens, c.config.pricing), 0);
    admitted(actual);
    for (const attempt of result.attempts) {
      usage(c, { route: "photo-log", provider: attempt.provider, model: attempt.model, inputTokens: attempt.usage.inputTokens,
        outputTokens: attempt.usage.outputTokens, escalated: attempt.resolution === "high", status: "ok", started: c.now() - attempt.ms });
    }
    const { attempts, ...reply } = result;
    return json({ ...reply, latencyMs: c.now() - started, attempts: attempts.length }, 200, c.cors);
  } catch (error) {
    admitted(0);
    if (error instanceof NoUsableRouteError || error instanceof PolicyBlockedError) {
      usage(c, { route: "photo-log", provider: primary.provider, model: primary.model, inputTokens: 0, outputTokens: 0, status: "blocked", started });
      return fail("provider_blocked", c.cors);
    }
    usage(c, { route: "photo-log", provider: primary.provider, model: primary.model, inputTokens: 0, outputTokens: 0, status: "error", started });
    if (error instanceof UnreadablePhotoError) {
      return json({ error: { code: "unreadable", message: "Couldn’t read that photo. Try another or type your meal." } }, 422, c.cors);
    }
    return fail("upstream", c.cors);
  }
}

async function typeLog(c: Context, body: Record<string, unknown>): Promise<Response> {
  const barcode = typeof body.barcode === "string" ? body.barcode.replace(/\D/g, "") : "";
  if (barcode) {
    // Barcode grounding costs no model tokens; it still counts toward the daily cap.
    if (!(await c.limiter.takeUser(c.user.id, "type", c.config.caps.type))) return fail("user_cap", c.cors);
    const food = await groundBarcode(barcode, c.grounding);
    return json({ barcode, food }, 200, c.cors);
  }
  const text = cleanLine(body.text);
  if (!text) return fail("bad_request", c.cors);
  const route = c.config.typeLogModel;
  const fallback = c.config.visionPrimary.provider === "gemini" ? { provider: "gemini", model: c.config.visionPrimary.model } : null;
  const usable = (r: ModelRoute) => routeAllowed(c.config, r) && (r.provider !== "workers-ai" || !!c.providerDeps.ai) && (r.provider !== "gemini" || !!c.config.geminiKey);
  const chosen = usable(route) ? route : fallback && usable(fallback) ? fallback : null;
  if (!chosen) return fail("provider_blocked", c.cors);
  const admitted = await admit(c, "type", costMicros(chosen.model, 400, 400, c.config.pricing));
  if (admitted instanceof Response) return admitted;
  const started = c.now();
  try {
    const result = await runTypeLog(text, chosen, { callModel: callModel(c), ground: (query, options) => groundFood(query, options, c.grounding) });
    admitted(costMicros(result.model, result.usage.inputTokens, result.usage.outputTokens, c.config.pricing));
    usage(c, { route: "type-log", provider: chosen.provider, model: result.model, inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens, status: "ok", started });
    const { usage: _usage, ...reply } = result;
    void _usage;
    return json(reply, 200, c.cors);
  } catch (error) {
    admitted(0);
    usage(c, { route: "type-log", provider: chosen.provider, model: chosen.model, inputTokens: 0, outputTokens: 0, status: "error", started });
    if (error instanceof UnreadableLineError) {
      return json({ error: { code: "unreadable", message: "Couldn’t read that. Try naming each food and amount." } }, 422, c.cors);
    }
    if (error instanceof PolicyBlockedError) return fail("provider_blocked", c.cors);
    return fail("upstream", c.cors);
  }
}

async function coach(c: Context, body: Record<string, unknown>): Promise<Response> {
  const request = normalizeCoachRequest(body);
  if (!request) return fail("bad_request", c.cors);
  const route = c.config.coachModel;
  let provider: "gemini" | "workers-ai";
  try {
    provider = assertAllowed(route, c.providerDeps);
    if (provider === "gemini" && !c.config.geminiKey) throw new PolicyBlockedError("missing_key");
    if (provider === "workers-ai" && !c.providerDeps.ai) throw new PolicyBlockedError("missing_binding");
  } catch {
    return fail("provider_blocked", c.cors);
  }
  const admitted = await admit(c, "coach", costMicros(route.model, 2500, 500, c.config.pricing) * 2);
  if (admitted instanceof Response) return admitted;
  const started = c.now();
  const stream = new TransformStream<Uint8Array, Uint8Array>();
  const writer = stream.writable.getWriter();
  const encoder = new TextEncoder();
  const emit = (event: CoachEvent) => { void writer.write(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)); };
  const memory = supabaseMemory(c.fetch, c.config.supabaseUrl, c.config.anonKey, c.user.id, c.user.token);
  const work = runCoach(request, {
    route,
    provider,
    providerDeps: c.providerDeps,
    tools: {
      fetch: c.fetch, supabaseUrl: c.config.supabaseUrl, anonKey: c.config.anonKey, token: c.user.token,
      ground: (query) => groundFood(query, {}, c.grounding),
    },
    memory,
    summarize: async (previous, folded) => {
      const result = await callJson(route, {
        system: "Summarize this nutrition and training chat in at most 3 short sentences. Keep goals, preferences and decisions. Data only.",
        text: JSON.stringify({ previous, turns: folded }),
        geminiSchema: { type: "OBJECT", properties: { summary: { type: "STRING" } }, required: ["summary"] },
        jsonSchema: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] },
        maxOutputTokens: 160,
        temperature: 0.2,
      }, c.providerDeps);
      c.ctx.waitUntil(c.limiter.settleSpend(costMicros(result.model, result.usage.inputTokens, result.usage.outputTokens, c.config.pricing)).catch(() => undefined));
      const parsed = JSON.parse(result.text) as { summary?: unknown };
      return typeof parsed.summary === "string" ? parsed.summary : previous;
    },
    defer: (promise) => c.ctx.waitUntil(promise.catch(() => undefined)),
  }, emit).then((outcome) => {
    admitted(costMicros(route.model, outcome.usage.inputTokens, outcome.usage.outputTokens, c.config.pricing));
    usage(c, { route: "coach", provider, model: outcome.blocked ? "guardrail" : route.model, inputTokens: outcome.usage.inputTokens,
      outputTokens: outcome.usage.outputTokens, status: "ok", started });
  }).catch(() => {
    admitted(0);
    emit({ type: "error", code: "upstream", message: "Couldn’t finish that. Try again." });
    usage(c, { route: "coach", provider, model: route.model, inputTokens: 0, outputTokens: 0, status: "error", started });
  }).finally(() => writer.close().catch(() => undefined));
  c.ctx.waitUntil(work);
  return new Response(stream.readable, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no", ...c.cors },
  });
}

export async function handle(request: Request, env: Env, ctx: ExecutionContextLike, overrides: Overrides = {}): Promise<Response> {
  const config = readConfig(env);
  const cors = corsHeaders(request.headers.get("origin"), config.allowedOrigins);
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method === "GET" && url.pathname === "/health") return json({ ok: true }, 200, cors);
  const routes: Record<string, (c: Context, body: Record<string, unknown>) => Promise<Response>> = {
    "/photo-log": photoLog,
    "/type-log": typeLog,
    "/coach": coach,
  };
  const run = routes[url.pathname];
  if (!run || request.method !== "POST") return fail("not_found", cors);
  const fetcher = overrides.fetch ?? fetch;
  const user = await verifySupabaseUser(request, config.supabaseUrl, config.anonKey, fetcher, (overrides.now ?? Date.now)());
  if (!user) return fail("unauthorized", cors);
  const limiter = overrides.limiter ?? (env.USAGE_LIMITER ? durableLimiter(env.USAGE_LIMITER) : null);
  // No limiter binding means no caps: fail closed rather than serve unmetered.
  if (!limiter) return fail("provider_blocked", cors);
  const body = await readJsonCapped(request, url.pathname === "/photo-log" ? MAX_PHOTO_BODY : MAX_TEXT_BODY);
  if (body === "too_large") return fail("too_large", cors);
  if (!body) return fail("bad_request", cors);
  const now = overrides.now ?? Date.now;
  const providerDeps: ProviderDeps = {
    fetch: fetcher, ...(env.AI ? { ai: env.AI } : {}), geminiKey: config.geminiKey, geminiBillingTier: config.geminiBillingTier, now,
  };
  const context: Context = {
    config, user, limiter, fetch: fetcher, now, cors, ctx, log: overrides.log ?? console.log, providerDeps,
    grounding: {
      fetch: fetcher, supabaseUrl: config.supabaseUrl, serviceKey: config.serviceKey, usdaKey: config.usdaKey, limiter,
      usdaHourlyCap: config.caps.usdaHourly, defer: (work) => ctx.waitUntil(work), now,
    },
  };
  return run(context, body);
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContextLike): Promise<Response> {
    return handle(request, env, ctx);
  },
};
