/** Mike LLM gateway (Cloudflare Worker): POST /photo-log, /label-scan, /type-log, /coach.
 *
 *  Every request: CORS check -> Supabase token verification -> per-user burst and daily
 *  caps -> global daily spend reservation -> provider policy -> model call ->
 *  spend settlement -> token-count-only usage log. Provider keys exist only
 *  as Worker secrets. See README.md for the privacy rules this enforces. */

import { takeVoiceLogSlot } from "../../../supabase/functions/_shared/voiceQuota";
import { verifySupabaseUser, type FetchLike, type VerifiedUser } from "./auth";
import { hasMikePro } from "../../../supabase/functions/_shared/mikePro";
import { runCoach, normalizeCoachRequest, supabaseMemory } from "./coach";
import { readConfig, routeAllowed, type Env, type GatewayConfig } from "./env";
import { groundBarcode, groundFood, type GroundingDeps } from "./grounding";
import { corsHeaders, fail, json, logUsage, readJsonCapped, type UsageLine } from "./http";
import { cleanImage, encodeBase64, type CleanImage } from "./image";
import { runLabelScan, UnreadableLabelError } from "./labelScan";
import { isSquareFrame } from "./shared/vision";
import { durableLimiter, untilMidnight, type Admission, type CappedRoute, type Limiter } from "./limits";
import { NoUsableRouteError, UnreadablePhotoError, runPhotoPipeline } from "./photoLog";
import { PolicyBlockedError, assertAllowed, callJson, isOutage, type JsonRequest, type ProviderDeps } from "./providers";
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
const MAX_LABEL_BODY = 2_600_000;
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

function limited(route: CappedRoute, denied: Extract<Admission, { ok: false }>, cors: Context["cors"]): Response {
  const { window, limit, retryAfter } = denied;
  const message = window === "day" ? "You’ve reached today’s limit. It resets at midnight UTC."
    : `Too many requests. Try again in ${retryAfter} ${retryAfter === 1 ? "second" : "seconds"}.`;
  return json({ error: { code: "user_cap", message, route, window, limit, retryAfter } }, 429,
    { ...cors, "retry-after": String(retryAfter) });
}

/** Reserve both user windows together, then the global daily spend. */
async function admit(c: Context, route: CappedRoute, estimateMicros: number): Promise<Response | ((actualMicros: number) => void)> {
  const admission = await c.limiter.takeUser(c.user.id, route, c.config.caps[route]);
  if (!admission.ok) return limited(route, admission, c.cors);
  if (!(await c.limiter.reserveSpend(estimateMicros, c.config.caps.globalSpendMicros))) {
    await c.limiter.releaseUser(c.user.id, route, admission.takenAt);
    const retryAfter = untilMidnight(c.now());
    return json({ error: { code: "global_cap", message: "The daily service limit has been reached. Try again after midnight UTC.",
      window: "day", retryAfter } }, 429, { ...c.cors, "retry-after": String(retryAfter) });
  }
  return (actualMicros: number) => {
    c.ctx.waitUntil(c.limiter.settleSpend(actualMicros - estimateMicros).catch(() => undefined));
  };
}

function usage(c: Context, line: Omit<UsageLine, "ms"> & { started: number }): void {
  const { started, ...rest } = line;
  logUsage({ ...rest, ms: c.now() - started }, c.log);
}

/** Retry only the provider call. Validation and grounding can never trigger a second model.
 * Meter returned tokens even if the application later rejects the reply. */
function jsonModel(c: Context, fallback?: ModelRoute) {
  let cost = 0;
  async function callModel(route: ModelRoute, request: JsonRequest) {
    const result = await callJson(route, request, c.providerDeps).catch((error: unknown) => {
      if (!fallback || !isOutage(error)) throw error;
      return callJson(fallback, request, c.providerDeps);
    });
    cost += costMicros(result.model, result.usage.inputTokens, result.usage.outputTokens, c.config.pricing);
    return result;
  }
  return { callModel, cost: () => cost };
}

/** A route passes the privacy policy and has its key or binding. */
function usableRoute(c: Context, route: ModelRoute): boolean {
  return routeAllowed(c.config, route) && (route.provider !== "workers-ai" || !!c.providerDeps.ai)
    && (route.provider !== "gemini" || !!c.config.geminiKey);
}

/** Gemini first, then the fallback route: the usable ones, in order. */
function chain(c: Context, main: ModelRoute, fallback: ModelRoute | null): ModelRoute[] {
  if (!usableRoute(c, main)) return [];
  return fallback && usableRoute(c, fallback) ? [main, fallback] : [main];
}

async function photoLog(c: Context, body: Record<string, unknown>): Promise<Response> {
  const image = body.image as { data?: unknown } | undefined;
  const cleaned = cleanImage(typeof image?.data === "string" ? image.data : "");
  if (typeof cleaned === "string") return fail(cleaned, c.cors);
  // Meal photos are Mike Pro only. Labels (/label-scan) stay free.
  const pro = await hasMikePro(c.user, c.config.supabaseUrl, c.config.anonKey, c.fetch, c.now());
  if (pro !== true) return fail(pro === null ? "upstream" : "pro_required", c.cors);
  const routes = chain(c, c.config.visionPrimary, c.config.visionFallback);
  if (!routes.length) return fail("provider_blocked", c.cors);
  const [primary, fallback] = routes;
  const model = jsonModel(c, fallback);
  const estimate = Math.max(...routes.map(r => costMicros(r.model,
    imageTokens(r.model, "medium") + 400, 900, c.config.pricing)));
  const admitted = await admit(c, "photo", estimate);
  if (admitted instanceof Response) return admitted;
  const started = c.now();
  try {
    const result = await runPhotoPipeline(
      { image: { mime: cleaned.mime, base64: encodeBase64(cleaned.bytes) }, caption: body.caption as string, mealSlot: body.mealSlot as string,
        framed: isSquareFrame(cleaned.width, cleaned.height) },
      { primary },
      {
        callModel: model.callModel,
        ground: (query, options) => groundFood(query, options, c.grounding),
        routeUsable: (route) => usableRoute(c, route),
      },
    );
    admitted(model.cost());
    for (const attempt of result.attempts) {
      usage(c, { route: "photo-log", provider: attempt.provider, model: attempt.model, inputTokens: attempt.usage.inputTokens,
        outputTokens: attempt.usage.outputTokens, status: "ok", started: c.now() - attempt.ms });
    }
    const { attempts, ...reply } = result;
    return json({ ...reply, latencyMs: c.now() - started, attempts: attempts.length }, 200, c.cors);
  } catch (error) {
    admitted(model.cost());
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

async function labelScan(c: Context, body: Record<string, unknown>): Promise<Response> {
  const labelData = (body.label as { data?: unknown } | undefined)?.data;
  if (typeof labelData !== "string" || !labelData) return fail("bad_request", c.cors);
  const cleanedLabel = cleanImage(labelData);
  if (typeof cleanedLabel === "string") return fail(cleanedLabel, c.cors);
  let cleanedFront: CleanImage | null = null;
  const frontData = (body.front as { data?: unknown } | undefined)?.data;
  if (typeof frontData === "string" && frontData) {
    const cleaned = cleanImage(frontData);
    if (typeof cleaned === "string") return fail(cleaned, c.cors);
    cleanedFront = cleaned;
  }
  const routes = chain(c, c.config.visionPrimary, c.config.visionFallback);
  if (!routes.length) return fail("provider_blocked", c.cors);
  const [primary, fallback] = routes;
  const model = jsonModel(c, fallback);
  const estimate = Math.max(...routes.map(r => costMicros(r.model,
    (cleanedFront ? 2 : 1) * imageTokens(r.model, "high") + 400, 1200, c.config.pricing)));
  const admitted = await admit(c, "photo", estimate);
  if (admitted instanceof Response) return admitted;
  const started = c.now();
  try {
    const result = await runLabelScan(
      {
        ...(body.region === "US" || body.region === "CA" || body.region === "EU" || body.region === "AU"
          ? { region: body.region } : {}),
        label: { mime: cleanedLabel.mime, base64: encodeBase64(cleanedLabel.bytes) },
        ...(cleanedFront ? { front: { mime: cleanedFront.mime, base64: encodeBase64(cleanedFront.bytes) } } : {}),
      },
      { primary },
      { callModel: model.callModel, routeUsable: (route) => usableRoute(c, route) },
    );
    admitted(model.cost());
    result.attempts.forEach((attempt) => {
      usage(c, { route: "label-scan", provider: attempt.provider, model: attempt.model, inputTokens: attempt.usage.inputTokens,
        outputTokens: attempt.usage.outputTokens, status: "ok", started: c.now() - attempt.ms });
    });
    const barcode = typeof body.barcode === "string" ? body.barcode.replace(/\D/g, "").slice(0, 14) : "";
    return json({ ...result.reply, barcode: barcode || null, model: result.model, escalated: result.escalated, latencyMs: c.now() - started }, 200, c.cors);
  } catch (error) {
    admitted(model.cost());
    if (error instanceof NoUsableRouteError || error instanceof PolicyBlockedError) {
      usage(c, { route: "label-scan", provider: primary.provider, model: primary.model, inputTokens: 0, outputTokens: 0, status: "blocked", started });
      return fail("provider_blocked", c.cors);
    }
    usage(c, { route: "label-scan", provider: primary.provider, model: primary.model, inputTokens: 0, outputTokens: 0, status: "error", started });
    if (error instanceof UnreadableLabelError) {
      return json({ error: { code: "unreadable", message: "Couldn’t read that label. Try again in better light, or type it in." } }, 422, c.cors);
    }
    return fail("upstream", c.cors);
  }
}

async function typeLog(c: Context, body: Record<string, unknown>): Promise<Response> {
  const barcode = typeof body.barcode === "string" ? body.barcode.replace(/\D/g, "") : "";
  if (barcode) {
    // Barcode grounding costs no model tokens; it still counts toward the daily cap.
    const admission = await c.limiter.takeUser(c.user.id, "type", c.config.caps.type);
    if (!admission.ok) return limited("type", admission, c.cors);
    const food = await groundBarcode(barcode, c.grounding);
    return json({ barcode, food }, 200, c.cors);
  }
  const text = cleanLine(body.text);
  if (!text) return fail("bad_request", c.cors);
  const routes = chain(c, c.config.typeLogModel, c.config.typeLogFallback);
  if (!routes.length) return fail("provider_blocked", c.cors);
  const retry = await takeVoiceLogSlot(c.fetch, c.config.supabaseUrl, c.config.serviceKey, c.user.id);
  if (retry === null) return fail("provider_blocked", c.cors);
  if (retry > 0) return limited("type", { ok: false, window: "minute", limit: 10, retryAfter: retry }, c.cors);
  const [chosen, fallback] = routes;
  const model = jsonModel(c, fallback);
  const admitted = await admit(c, "type", Math.max(...routes.map((r) => costMicros(r.model, 400, r.provider === "workers-ai" ? 900 : 600, c.config.pricing))));
  if (admitted instanceof Response) return admitted;
  const started = c.now();
  const deps = { callModel: model.callModel, ground: (query: string, options: { packaged?: boolean }) => groundFood(query, options, c.grounding) };
  try {
    const result = await runTypeLog(text, chosen, deps);
    admitted(model.cost());
    usage(c, { route: "type-log", provider: result.provider, model: result.model, inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens, status: "ok", started });
    const { usage: _usage, provider: _provider, ...reply } = result;
    void _usage;
    return json(reply, 200, c.cors);
  } catch (error) {
    admitted(model.cost());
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
  const routes = chain(c, c.config.coachModel, c.config.coachFallback);
  if (!routes.length) return fail("provider_blocked", c.cors);
  const route = routes[0];
  const provider = assertAllowed(route, c.providerDeps);
  const backup = routes[1] ? { route: routes[1], provider: assertAllowed(routes[1], c.providerDeps) } : undefined;
  // Allow for the SBL prompt, context, rolling memory and tool replies over three rounds.
  const admitted = await admit(c, "coach", costMicros(route.model, 6000, 500, c.config.pricing) * 3);
  if (admitted instanceof Response) return admitted;
  const started = c.now();
  const stream = new TransformStream<Uint8Array, Uint8Array>();
  const writer = stream.writable.getWriter();
  const encoder = new TextEncoder();
  // When the client disconnects, the readable side is cancelled and the writable
  // side errors. Track that so emit stops writing and no rejection goes unhandled.
  let disconnected = false;
  writer.closed.catch(() => { disconnected = true; });
  const emit = (event: CoachEvent) => {
    if (disconnected) return;
    writer.write(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)).catch(() => { disconnected = true; });
  };
  const memory = supabaseMemory(c.fetch, c.config.supabaseUrl, c.config.anonKey, c.user.id, c.user.token);
  let chatCost = 0;
  const work = runCoach(request, {
    route,
    provider,
    ...(backup ? { fallback: backup } : {}),
    providerDeps: c.providerDeps,
    meter: (model, counts) => { chatCost += costMicros(model, counts.inputTokens, counts.outputTokens, c.config.pricing); },
    memory,
    summarize: async (previous, folded) => {
      const summaryRequest = {
        system: "Summarize only lifting and nutrition advice from this chat in at most 3 short sentences. Keep goals, preferences and decisions. Data only.",
        text: JSON.stringify({ previous, turns: folded }),
        geminiSchema: { type: "OBJECT", properties: { summary: { type: "STRING" } }, required: ["summary"] },
        jsonSchema: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] },
        maxOutputTokens: 160,
        temperature: 0.2,
      };
      const model = jsonModel(c, backup?.route);
      const reserve = costMicros(route.model, 1500, summaryRequest.maxOutputTokens, c.config.pricing);
      if (!(await c.limiter.reserveSpend(reserve, c.config.caps.globalSpendMicros))) return previous;
      const result = await model.callModel(route, summaryRequest).finally(() => {
        c.ctx.waitUntil(c.limiter.settleSpend(model.cost() - reserve).catch(() => undefined));
      });
      const parsed = JSON.parse(result.text) as { summary?: unknown };
      return typeof parsed.summary === "string" ? parsed.summary : previous;
    },
    defer: (promise) => c.ctx.waitUntil(promise.catch(() => undefined)),
  }, emit).then((outcome) => {
    admitted(chatCost);
    usage(c, { route: "coach", provider: outcome.provider, model: outcome.blocked ? "guardrail" : outcome.model, inputTokens: outcome.usage.inputTokens,
      outputTokens: outcome.usage.outputTokens, status: "ok", started });
  }).catch(() => {
    admitted(chatCost);
    emit({ type: "error", code: "upstream", message: "Couldn’t finish that. Try again." });
    usage(c, { route: "coach", provider, model: route.model, inputTokens: 0, outputTokens: 0, status: "error", started });
  }).finally(() => { if (!disconnected) writer.close().catch(() => undefined); });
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
    "/label-scan": labelScan,
    "/type-log": typeLog,
    "/coach": coach,
  };
  const run = routes[url.pathname];
  if (!run || request.method !== "POST") return fail("not_found", cors);
  // Wrapped: Workers throws "Illegal invocation" when its own fetch is called as `deps.fetch(...)`.
  const fetcher: FetchLike = overrides.fetch ?? ((input, init) => fetch(input, init));
  const user = await verifySupabaseUser(request, config.supabaseUrl, config.anonKey, fetcher, (overrides.now ?? Date.now)());
  const limiter = overrides.limiter ?? (env.USAGE_LIMITER ? durableLimiter(env.USAGE_LIMITER) : null);
  // No limiter binding means no caps: fail closed rather than serve unmetered.
  if (!limiter) return fail("provider_blocked", cors);
  if (!user) {
    // Only trust Cloudflare's edge header. Missing/invalid auth never grants model access.
    const ip = request.headers.get("cf-connecting-ip")?.trim() || "unknown";
    const bucket = run === coach ? "coach" : run === typeLog ? "type" : "photo";
    const admission = await limiter.takeUser(`ip:${ip}`, bucket, config.caps[bucket]);
    return admission.ok ? fail("unauthorized", cors) : limited(bucket, admission, cors);
  }
  const bodyCap = url.pathname === "/photo-log" ? MAX_PHOTO_BODY : url.pathname === "/label-scan" ? MAX_LABEL_BODY : MAX_TEXT_BODY;
  const body = await readJsonCapped(request, bodyCap);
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
