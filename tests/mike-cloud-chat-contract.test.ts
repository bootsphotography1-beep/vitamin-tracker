// @vitest-environment node
/**
 * Contract tests for the Mike cloud chat Edge Function
 * (`supabase/functions/mike-chat/index.ts`).
 *
 * The function is Deno code, but it is written so that `handleRequest` takes
 * an explicit `env` and `fetch`. That makes the whole surface testable in
 * Vitest with mocked providers and a mocked Supabase Auth endpoint — no
 * network, no secrets, no Deno runtime.
 *
 * Covered:
 *   - CIA: signed-in JWT (verified through `/auth/v1/user` with the project
 *     public key), CORS preflight, bounded body, sanitized errors.
 *   - Provider selection: gemini / groq / openrouter / openai, their default
 *     models and endpoints, plus the Flash-Lite and gpt-5-nano overrides.
 *   - Grounding: the model may not invent dishes, numbers or ids that are not
 *     in the screened client candidates.
 */

import { beforeEach, describe, expect, it } from "vitest";
import {
  authenticate,
  buildGrounding,
  buildGroundedFallback,
  buildUserMessage,
  enforceGrounding,
  handleRequest,
  normalizeRequestBody,
  parseModelEnvelope,
  resetGuestRateLimiter,
  resetUserRateLimiter,
  resolveProviderConfig,
  sanitizeSearchTerms,
  searchTermAllowed,
  SYSTEM_PROMPT,
  type Env,
  type FetchLike,
} from "../supabase/functions/mike-chat/index.ts";

const API_KEY = "test-key-abcdefghijklmnop";
const PUBLIC_KEY = "sb_publishable_testkey";
const SUPABASE_URL = "https://project.supabase.co";

interface RecordedCall {
  url: string;
  init: RequestInit;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

interface MockOptions {
  modelText?: string;
  providerStatus?: number;
  providerBody?: string;
  authStatus?: number;
  anonymousUser?: boolean;
  hangProvider?: boolean;
}

function makeFetch(options: MockOptions = {}): { fetchImpl: FetchLike; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const modelText = options.modelText ?? JSON.stringify({ reply: "All good.", selectedIds: [], searchTerms: [], wantsRecipes: false });

  const fetchImpl: FetchLike = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });

    if (url.endsWith("/auth/v1/user")) {
      if (options.authStatus && options.authStatus !== 200) {
        return jsonResponse({ message: "invalid token" }, options.authStatus);
      }
      return jsonResponse({ id: "user-123", is_anonymous: options.anonymousUser ?? false });
    }

    if (options.hangProvider) {
      return new Promise<Response>((_resolve, reject) => {
        const signal = init.signal;
        if (!signal) return;
        const abort = () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        };
        if (signal.aborted) abort();
        else signal.addEventListener("abort", abort);
      });
    }

    if (options.providerStatus && options.providerStatus !== 200) {
      return new Response(options.providerBody ?? `{"error":{"message":"upstream said no, key=${API_KEY}"}}`, {
        status: options.providerStatus,
        headers: { "content-type": "application/json" },
      });
    }

    return jsonResponse({ choices: [{ message: { content: modelText } }] });
  };

  return { fetchImpl, calls };
}

function baseEnv(overrides: Env = {}): Env {
  return {
    MIKE_AI_PROVIDER: "gemini",
    MIKE_AI_API_KEY: API_KEY,
    SUPABASE_URL,
    SUPABASE_ANON_KEY: PUBLIC_KEY,
    ...overrides,
  };
}

const CANDIDATES = [
  {
    id: "usda-101",
    title: "Greek Yogurt Bowl",
    calories: 420,
    proteinGrams: 24,
    carbGrams: 38,
    fatGrams: 12,
    fiberGrams: 6,
    prepMinutes: 10,
  },
  {
    id: "usda-202",
    title: "Chicken Rice Bowl",
    calories: 560,
    proteinGrams: 38,
    carbGrams: 52,
    fatGrams: 14,
    fiberGrams: 8,
    prepMinutes: 25,
  },
];

function requestBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    prompt: "something high protein for dinner",
    history: [{ role: "user", text: "what did I eat today?" }],
    diet: "vegetarian",
    exclusions: ["dairy"],
    focusNutrients: ["iron"],
    context: {
      foodNames: ["oatmeal", "banana"],
      totals: { energy: 430, protein: 18 },
      targets: { energy: 2000, protein: 90 },
      lowNutrients: ["calcium"],
    },
    candidateRecipes: CANDIDATES,
    ...overrides,
  };
}

function postRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("https://project.supabase.co/functions/v1/mike-chat", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer signed-in-jwt",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

/* -------------------------------------------------------------------------- */

// Every signed-in request counts toward the per-account limit, so each test starts with a fresh limiter.
beforeEach(() => {
  resetUserRateLimiter();
});

describe("mike cloud chat — request handling", () => {
  it("answers the CORS preflight without touching a provider", async () => {
    const { fetchImpl, calls } = makeFetch();
    const response = await handleRequest(
      new Request("https://project.supabase.co/functions/v1/mike-chat", { method: "OPTIONS" }),
      { env: baseEnv(), fetch: fetchImpl },
    );

    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-methods")).toContain("POST");
    expect(response.headers.get("access-control-allow-headers")).toContain("authorization");
    expect(calls).toHaveLength(0);
  });

  it("rejects a non-POST method", async () => {
    const { fetchImpl, calls } = makeFetch();
    const response = await handleRequest(
      new Request("https://project.supabase.co/functions/v1/mike-chat", { method: "GET" }),
      { env: baseEnv(), fetch: fetchImpl },
    );

    expect(response.status).toBe(405);
    expect((await response.json() as { error: string }).error).toBe("method_not_allowed");
    expect(calls).toHaveLength(0);
  });

  it("rejects a body over the size bound without calling a provider", async () => {
    const { fetchImpl, calls } = makeFetch();
    const response = await handleRequest(
      postRequest({ prompt: "x".repeat(70_000) }),
      { env: baseEnv(), fetch: fetchImpl },
    );

    expect(response.status).toBe(413);
    expect((await response.json() as { error: string }).error).toBe("payload_too_large");
    expect(calls.filter((call) => !call.url.endsWith("/auth/v1/user"))).toHaveLength(0);
  });

  it("rejects a body that is not a JSON object", async () => {
    const { fetchImpl } = makeFetch();
    const response = await handleRequest(postRequest(["nope"]), { env: baseEnv(), fetch: fetchImpl });
    expect(response.status).toBe(400);
    expect((await response.json() as { error: string }).error).toBe("bad_request");
  });

  it("requires a prompt", async () => {
    const { fetchImpl } = makeFetch();
    const response = await handleRequest(postRequest({ prompt: "   " }), { env: baseEnv(), fetch: fetchImpl });
    expect(response.status).toBe(400);
  });
});

describe("mike cloud chat — authentication (CIA confidentiality)", () => {
  it("refuses an unauthenticated request and never calls the provider", async () => {
    const { fetchImpl, calls } = makeFetch();
    const response = await handleRequest(
      new Request("https://project.supabase.co/functions/v1/mike-chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(requestBody()),
      }),
      { env: baseEnv(), fetch: fetchImpl },
    );

    expect(response.status).toBe(401);
    const payload = await response.json() as { error: string };
    expect(payload.error).toBe("unauthorized");
    expect(JSON.stringify(payload)).not.toContain(API_KEY);
    expect(calls).toHaveLength(0);
  });

  it("verifies the JWT through /auth/v1/user with the project public key", async () => {
    const { fetchImpl, calls } = makeFetch();
    const response = await handleRequest(postRequest(requestBody()), { env: baseEnv(), fetch: fetchImpl });

    expect(response.status).toBe(200);
    const authCall = calls.find((call) => call.url.endsWith("/auth/v1/user"));
    expect(authCall).toBeDefined();
    expect(authCall!.url).toBe(`${SUPABASE_URL}/auth/v1/user`);
    const headers = authCall!.init.headers as Record<string, string>;
    expect(headers.apikey).toBe(PUBLIC_KEY);
    expect(headers.authorization).toBe("Bearer signed-in-jwt");
  });

  it("never sends the service-role key to the auth check", async () => {
    const { fetchImpl, calls } = makeFetch();
    await handleRequest(
      postRequest(requestBody()),
      { env: baseEnv({ SUPABASE_SERVICE_ROLE_KEY: "service-role-secret" }), fetch: fetchImpl },
    );
    const authCall = calls.find((call) => call.url.endsWith("/auth/v1/user"))!;
    const headers = JSON.stringify(authCall.init.headers);
    expect(headers).not.toContain("service-role-secret");
  });

  it("rejects a token the auth server refuses", async () => {
    const { fetchImpl, calls } = makeFetch({ authStatus: 401 });
    const response = await handleRequest(postRequest(requestBody()), { env: baseEnv(), fetch: fetchImpl });

    expect(response.status).toBe(401);
    expect((await response.json() as { error: string }).error).toBe("unauthorized");
    expect(calls.filter((call) => !call.url.endsWith("/auth/v1/user"))).toHaveLength(0);
  });

  it("keeps anonymous Supabase sessions on the local coach", async () => {
    const { fetchImpl, calls } = makeFetch({ anonymousUser: true });
    const reply = await handleRequest(postRequest(requestBody()), { env: baseEnv(), fetch: fetchImpl });

    expect(reply.status).toBe(401);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${SUPABASE_URL}/auth/v1/user`);
  });

  it("reports a missing public key as a configuration problem, not an auth pass", async () => {
    const { fetchImpl } = makeFetch();
    const env = baseEnv();
    delete env.SUPABASE_ANON_KEY;
    const outcome = await authenticate(postRequest(requestBody()), env, fetchImpl);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("not_configured");
  });

  it("uses the default publishable key injected by hosted Supabase", async () => {
    const { fetchImpl, calls } = makeFetch();
    const env = baseEnv({ SUPABASE_ANON_KEY: undefined, SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: PUBLIC_KEY }) });
    const outcome = await authenticate(postRequest(requestBody()), env, fetchImpl);
    expect(outcome.ok).toBe(true);
    expect(new Headers(calls[0].init.headers).get("apikey")).toBe(PUBLIC_KEY);
  });

  it("allows rate-limited guest requests with a matching publishable key when MIKE_AI_ALLOW_GUEST=true", async () => {
    resetGuestRateLimiter();
    const { fetchImpl, calls } = makeFetch();
    const guestEnv = baseEnv({ MIKE_AI_ALLOW_GUEST: "true", MIKE_AI_GUEST_LIMIT: "2" });

    const makeGuestReq = (headers: Record<string, string>) =>
      new Request("https://project.supabase.co/functions/v1/mike-chat", {
        method: "POST",
        headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.10", ...headers },
        body: JSON.stringify(requestBody()),
      });

    // Missing or wrong apikey is still rejected without touching the provider.
    const missingKey = await handleRequest(makeGuestReq({}), { env: guestEnv, fetch: fetchImpl });
    expect(missingKey.status).toBe(401);
    const wrongKey = await handleRequest(makeGuestReq({ apikey: "wrong-key" }), { env: guestEnv, fetch: fetchImpl });
    expect(wrongKey.status).toBe(401);
    expect(calls).toHaveLength(0);

    // Matching publishable key succeeds without calling /auth/v1/user.
    const first = await handleRequest(makeGuestReq({ apikey: PUBLIC_KEY }), { env: guestEnv, fetch: fetchImpl });
    expect(first.status).toBe(200);
    expect(calls.some((call) => call.url.endsWith("/auth/v1/user"))).toBe(false);

    const second = await handleRequest(makeGuestReq({ apikey: PUBLIC_KEY }), { env: guestEnv, fetch: fetchImpl });
    expect(second.status).toBe(200);

    // Third request in the same window is rate-limited.
    const third = await handleRequest(makeGuestReq({ apikey: PUBLIC_KEY }), { env: guestEnv, fetch: fetchImpl });
    expect(third.status).toBe(429);
    expect((await third.json() as { error: string }).error).toBe("rate_limited");
    resetGuestRateLimiter();
  });
});

describe("mike cloud chat — per-account limits", () => {
  const providerCalls = (calls: RecordedCall[]) => calls.filter((call) => !call.url.endsWith("/auth/v1/user"));
  const asUser = (id: string): FetchLike => {
    const { fetchImpl } = makeFetch();
    return async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/auth/v1/user")) return jsonResponse({ id, is_anonymous: false });
      return fetchImpl(input, init);
    };
  };

  it("rate limits a signed-in account that sends too many requests in ten minutes", async () => {
    const { fetchImpl, calls } = makeFetch();
    const env = baseEnv({ MIKE_AI_USER_LIMIT: "2", MIKE_AI_USER_DAILY_LIMIT: "100" });
    for (let i = 0; i < 2; i += 1) {
      expect((await handleRequest(postRequest(requestBody()), { env, fetch: fetchImpl })).status).toBe(200);
    }
    const limited = await handleRequest(postRequest(requestBody()), { env, fetch: fetchImpl });
    expect(limited.status).toBe(429);
    const payload = await limited.json() as { error: string; message: string };
    expect(payload.error).toBe("rate_limited");
    expect(payload.message).toMatch(/give Mike a moment/);
    expect(providerCalls(calls)).toHaveLength(2);
  });

  it("caps a signed-in account per day", async () => {
    const { fetchImpl, calls } = makeFetch();
    const env = baseEnv({ MIKE_AI_USER_LIMIT: "100", MIKE_AI_USER_DAILY_LIMIT: "2" });
    for (let i = 0; i < 2; i += 1) {
      expect((await handleRequest(postRequest(requestBody()), { env, fetch: fetchImpl })).status).toBe(200);
    }
    const capped = await handleRequest(postRequest(requestBody()), { env, fetch: fetchImpl });
    expect(capped.status).toBe(429);
    expect((await capped.json() as { message: string }).message).toMatch(/today's limit/);
    expect(providerCalls(calls)).toHaveLength(2);
  });

  it("keeps each account's limit separate", async () => {
    const env = baseEnv({ MIKE_AI_USER_LIMIT: "1" });
    expect((await handleRequest(postRequest(requestBody()), { env, fetch: asUser("user-a") })).status).toBe(200);
    expect((await handleRequest(postRequest(requestBody()), { env, fetch: asUser("user-a") })).status).toBe(429);
    expect((await handleRequest(postRequest(requestBody()), { env, fetch: asUser("user-b") })).status).toBe(200);
  });

  it("allows 20 requests per ten minutes per account by default", async () => {
    const { fetchImpl } = makeFetch();
    const env = baseEnv();
    for (let i = 0; i < 20; i += 1) {
      expect((await handleRequest(postRequest(requestBody()), { env, fetch: fetchImpl })).status).toBe(200);
    }
    expect((await handleRequest(postRequest(requestBody()), { env, fetch: fetchImpl })).status).toBe(429);
  });

  it("limits guests to 8 requests per ten minutes by default if guest access is turned back on", async () => {
    resetGuestRateLimiter();
    const { fetchImpl } = makeFetch();
    const env = baseEnv({ MIKE_AI_ALLOW_GUEST: "true" });
    const guest = () =>
      new Request("https://project.supabase.co/functions/v1/mike-chat", {
        method: "POST",
        headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.20", apikey: PUBLIC_KEY },
        body: JSON.stringify(requestBody()),
      });
    for (let i = 0; i < 8; i += 1) {
      expect((await handleRequest(guest(), { env, fetch: fetchImpl })).status).toBe(200);
    }
    expect((await handleRequest(guest(), { env, fetch: fetchImpl })).status).toBe(429);
    resetGuestRateLimiter();
  });
});

describe("mike cloud chat — provider selection", () => {
  it("uses Gemini 3.5 Flash-Lite by default with the key in a header", async () => {
    const { fetchImpl, calls } = makeFetch();
    const response = await handleRequest(postRequest(requestBody()), { env: baseEnv(), fetch: fetchImpl });

    expect(response.status).toBe(200);
    const providerCall = calls.find((call) => call.url.includes("generativelanguage"))!;
    expect(providerCall.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    );
    const headers = providerCall.init.headers as Record<string, string>;
    expect(headers.authorization).toBe(`Bearer ${API_KEY}`);
    expect(providerCall.url).not.toContain(API_KEY);

    const body = JSON.parse(String(providerCall.init.body));
    expect(body.model).toBe("gemini-3.5-flash-lite");
    expect(body.messages[0].content).toContain("HARD RULES");
    expect(body.messages.at(-1).content).toContain("USER PROMPT");
    expect(body.messages.at(-1).content).toContain("Greek Yogurt Bowl");
    expect(body.max_tokens).toBeGreaterThan(0);
    expect(body.response_format.type).toBe("json_object");
  });

  it("uses Groq llama-3.3-70b-versatile by default", async () => {
    const { fetchImpl, calls } = makeFetch();
    await handleRequest(postRequest(requestBody()), {
      env: baseEnv({ MIKE_AI_PROVIDER: "groq" }),
      fetch: fetchImpl,
    });
    const providerCall = calls.find((call) => call.url.includes("api.groq.com"))!;
    expect(providerCall.url).toBe("https://api.groq.com/openai/v1/chat/completions");
    const body = JSON.parse(String(providerCall.init.body)) as { model: string; messages: { role: string }[] };
    expect(body.model).toBe("llama-3.3-70b-versatile");
    expect(body.messages[0].role).toBe("system");
    expect((providerCall.init.headers as Record<string, string>).authorization).toBe(`Bearer ${API_KEY}`);
  });

  it("uses OpenRouter auto by default", async () => {
    const { fetchImpl, calls } = makeFetch();
    await handleRequest(postRequest(requestBody()), {
      env: baseEnv({ MIKE_AI_PROVIDER: "openrouter" }),
      fetch: fetchImpl,
    });
    const providerCall = calls.find((call) => call.url.includes("openrouter.ai"))!;
    expect(providerCall.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    const body = JSON.parse(String(providerCall.init.body)) as { model: string };
    expect(body.model).toBe("openrouter/auto");
  });

  it("uses OpenAI gpt-4.1-mini by default", async () => {
    const { fetchImpl, calls } = makeFetch();
    await handleRequest(postRequest(requestBody()), {
      env: baseEnv({ MIKE_AI_PROVIDER: "openai" }),
      fetch: fetchImpl,
    });
    const providerCall = calls.find((call) => call.url.includes("api.openai.com"))!;
    expect(providerCall.url).toBe("https://api.openai.com/v1/chat/completions");
    const body = JSON.parse(String(providerCall.init.body)) as { model: string; max_tokens: number };
    expect(body.model).toBe("gpt-4.1-mini");
    expect(body.max_tokens).toBeGreaterThan(0);
  });

  it("supports a Gemini model override", async () => {
    const { fetchImpl, calls } = makeFetch();
    await handleRequest(postRequest(requestBody()), {
      env: baseEnv({ MIKE_AI_MODEL: "gemini-3.6-flash" }),
      fetch: fetchImpl,
    });
    const providerCall = calls.find((call) => call.url.includes("generativelanguage"))!;
    expect(JSON.parse(String(providerCall.init.body)).model).toBe("gemini-3.6-flash");
  });

  it("supports gpt-5-nano through MIKE_AI_MODEL with the reasoning-style body", async () => {
    const { fetchImpl, calls } = makeFetch();
    await handleRequest(postRequest(requestBody()), {
      env: baseEnv({ MIKE_AI_PROVIDER: "openai", MIKE_AI_MODEL: "gpt-5-nano" }),
      fetch: fetchImpl,
    });
    const providerCall = calls.find((call) => call.url.includes("api.openai.com"))!;
    const body = JSON.parse(String(providerCall.init.body)) as {
      model: string;
      max_completion_tokens?: number;
      max_tokens?: number;
      temperature?: number;
    };
    expect(body.model).toBe("gpt-5-nano");
    expect(body.max_completion_tokens).toBeGreaterThan(0);
    expect(body.max_tokens).toBeUndefined();
    expect(body.temperature).toBeUndefined();
  });

  it("refuses an unsupported provider", () => {
    const result = resolveProviderConfig(baseEnv({ MIKE_AI_PROVIDER: "anthropic" }));
    expect("error" in result).toBe(true);
  });

  it("refuses a model id that could break out of the endpoint path", () => {
    const result = resolveProviderConfig(baseEnv({ MIKE_AI_MODEL: "../../evil?x=1" }));
    expect("error" in result).toBe(true);
  });

  it("reports a missing key as not configured so the client can fall back", async () => {
    const { fetchImpl } = makeFetch();
    const env = baseEnv();
    delete env.MIKE_AI_API_KEY;
    const response = await handleRequest(postRequest(requestBody()), { env, fetch: fetchImpl });

    expect(response.status).toBe(503);
    const payload = await response.json() as { error: string; message: string };
    expect(payload.error).toBe("not_configured");
    expect(payload.message).toContain("on-device");
  });
});

describe("mike cloud chat — grounding (CIA integrity)", () => {
  it("keeps a reply that only uses supplied data", async () => {
    const modelText = JSON.stringify({
      reply: "The Chicken Rice Bowl fits your protein goal at 38 g protein, and it takes 25 min prep.",
      selectedIds: ["usda-202"],
      searchTerms: [],
      wantsRecipes: false,
    });
    const { fetchImpl } = makeFetch({ modelText });
    const response = await handleRequest(postRequest(requestBody()), { env: baseEnv(), fetch: fetchImpl });

    expect(response.status).toBe(200);
    const payload = await response.json() as { reply: string; selectedIds?: string[] };
    expect(payload.reply).toContain("Chicken Rice Bowl");
    expect(payload.reply).toContain("38 g protein");
    expect(payload.selectedIds).toEqual(["usda-202"]);
  });

  it("strips a dish, a number and an id that are not in the screened candidates", async () => {
    const modelText = JSON.stringify({
      reply: "Try the Salmon Bowl for 310 calories. Pair it with usda-999.",
      selectedIds: ["usda-101", "usda-999"],
      searchTerms: [],
      wantsRecipes: false,
    });
    const { fetchImpl } = makeFetch({ modelText });
    const response = await handleRequest(postRequest(requestBody()), { env: baseEnv(), fetch: fetchImpl });

    expect(response.status).toBe(200);
    const payload = await response.json() as { reply: string; selectedIds?: string[] };
    expect(payload.reply.toLowerCase()).not.toContain("salmon");
    expect(payload.reply).not.toContain("310");
    expect(payload.reply).not.toContain("usda-999");
    expect(payload.selectedIds).toEqual(["usda-101"]);
  });

  it("falls back to a data-only reply when nothing survives grounding", async () => {
    const modelText = JSON.stringify({
      reply: "Try the Salmon Bowl for 310 calories.",
      selectedIds: [],
      searchTerms: [],
      wantsRecipes: false,
    });
    const { fetchImpl } = makeFetch({ modelText });
    const response = await handleRequest(postRequest(requestBody()), { env: baseEnv(), fetch: fetchImpl });

    const payload = await response.json() as { reply: string };
    expect(payload.reply).toContain("Greek Yogurt Bowl");
    expect(payload.reply).toContain("420 calories");
    expect(payload.reply).not.toContain("Salmon");
  });

  it("never invents numbers that are missing from the data", () => {
    const body = normalizeRequestBody(requestBody());
    const grounding = buildGrounding(body);
    const result = enforceGrounding("This bowl has 640 calories of protein.", grounding);
    expect(result.usedFallback).toBe(true);
    expect(result.reply).toBe("");
  });

  it("allows a negated mention of a dish the candidates do not contain", () => {
    const body = normalizeRequestBody(requestBody());
    const grounding = buildGrounding(body);
    const result = enforceGrounding("I don't have a salmon option that clears your filters.", grounding);
    expect(result.usedFallback).toBe(false);
    expect(result.reply.toLowerCase()).toContain("salmon");
  });

  it("drops a positive mention of a dish the candidates do not contain", () => {
    const body = normalizeRequestBody(requestBody());
    const grounding = buildGrounding(body);
    const result = enforceGrounding("You could make a salmon bowl tonight.", grounding);
    expect(result.usedFallback).toBe(true);
  });

  it("allows general coaching replies to discuss a food the person named when no cards are supplied", () => {
    const body = normalizeRequestBody(
      requestBody({
        prompt: "Is oatmeal good before a run?",
        candidateRecipes: [],
      }),
    );
    const grounding = buildGrounding(body);
    const ok = enforceGrounding("Oatmeal gives steady energy before a run and digests smoothly.", grounding);
    expect(ok.usedFallback).toBe(false);
    expect(ok.reply).toContain("Oatmeal");

    // Coaching may name any everyday food; an invented number never survives.
    const invented = enforceGrounding("Try salmon with 480 calories instead.", grounding);
    expect(invented.reply).not.toContain("480");
  });

  it("accepts numbers that come from the person's totals and targets", () => {
    const body = normalizeRequestBody(requestBody());
    const grounding = buildGrounding(body);
    const result = enforceGrounding("You are at 430 calories so far and your target is 2000.", grounding);
    expect(result.usedFallback).toBe(false);
    expect(result.reply).toContain("430 calories");
  });

  it("keeps only search terms the person actually named", () => {
    const body = normalizeRequestBody(requestBody({ prompt: "something with chicken please" }));
    const grounding = buildGrounding(body);
    expect(searchTermAllowed("chicken", grounding)).toBe(true);
    expect(searchTermAllowed("salmon", grounding)).toBe(false);
    expect(searchTermAllowed("quick chicken", grounding)).toBe(true);
    expect(searchTermAllowed("", grounding)).toBe(false);
  });

  it("drops a model-invented search term from the response", async () => {
    const modelText = JSON.stringify({
      reply: "I can look for more ideas.",
      selectedIds: [],
      searchTerms: ["quinoa", "chicken"],
      wantsRecipes: true,
    });
    const { fetchImpl } = makeFetch({ modelText });
    const response = await handleRequest(
      postRequest(requestBody({ prompt: "something with chicken please" })),
      { env: baseEnv(), fetch: fetchImpl },
    );

    const payload = await response.json() as { searchTerms?: string[]; wantsRecipes?: boolean };
    expect(payload.searchTerms).toEqual(["chicken"]);
    expect(payload.wantsRecipes).toBe(true);
  });

  it("sanitizes search terms down to short plain words", () => {
    expect(sanitizeSearchTerms(["  Salmon!! ", "salmon", "a".repeat(60), "12 eggs", ""])).toEqual([
      "salmon",
      "eggs",
    ]);
  });

  it("keeps the deterministic fallback free of invented content", () => {
    const body = normalizeRequestBody(requestBody());
    const fallback = buildGroundedFallback(body);
    expect(fallback).toContain("Greek Yogurt Bowl");
    expect(fallback).toContain("420 calories");
    expect(fallback).toContain("Chicken Rice Bowl");
  });

  it("parses a fenced JSON envelope and survives plain prose", () => {
    expect(parseModelEnvelope("```json\n{\"reply\":\"hi\",\"selectedIds\":[\"a\"],\"wantsRecipes\":true}\n```")).toEqual({
      reply: "hi",
      selectedIds: ["a"],
      searchTerms: [],
      wantsRecipes: true,
    });
    expect(parseModelEnvelope("just prose").reply).toBe("just prose");
  });

  it("sends only the documented context fields to the model", () => {
    const body = normalizeRequestBody(requestBody());
    const message = buildUserMessage(body);
    expect(message).toContain("Eating pattern: vegetarian");
    expect(message).toContain("Exclusions: dairy");
    expect(message).toContain("Focus nutrients: iron");
    expect(message).toContain("Foods logged today: oatmeal, banana");
    expect(message).toContain("Totals today: energy 430, protein 18");
    expect(message).toContain("Targets: energy 2000, protein 90");
    expect(message).toContain("Low in: calcium");
    expect(message).toContain("id: usda-101");
    expect(message).toContain("USER PROMPT: something high protein for dinner");
  });

  it("accepts the app's { sum, complete, unit } totals records", () => {
    const body = normalizeRequestBody(
      requestBody({
        context: {
          foodNames: ["oatmeal"],
          totals: {
            energy: { sum: 430, complete: true, unit: "kcal" },
            protein: { sum: 18, complete: true, unit: "g" },
          },
          targets: { energy: 2000, protein: 90 },
          lowNutrients: [],
        },
      }),
    );
    expect(body.context?.totals.energy).toBe(430);
    expect(body.context?.totals.protein).toBe(18);
    expect(buildUserMessage(body)).toContain("Totals today: energy 430, protein 18");
  });

  it("grounds a number that only exists in a { sum } totals record", () => {
    const body = normalizeRequestBody(
      requestBody({
        context: {
          foodNames: [],
          totals: { energy: { sum: 430, complete: true, unit: "kcal" } },
          targets: {},
          lowNutrients: [],
        },
      }),
    );
    const grounding = buildGrounding(body);
    const result = enforceGrounding("You are at 430 calories so far.", grounding);
    expect(result.usedFallback).toBe(false);
    expect(result.reply).toContain("430 calories");
  });

  it("keeps the most recent history turns, not the oldest", () => {
    const history = Array.from({ length: 14 }, (_, index) => ({
      role: "user",
      text: `turn ${index}`,
    }));
    const body = normalizeRequestBody(requestBody({ history }));
    expect(body.history).toHaveLength(8);
    expect(body.history.at(-1)?.text).toBe("turn 13");
    expect(body.history[0]?.text).toBe("turn 6");
  });
});

describe("mike cloud chat — availability and sanitized errors", () => {
  it("returns a sanitized provider error without leaking the key", async () => {
    const { fetchImpl } = makeFetch({ providerStatus: 500 });
    const response = await handleRequest(postRequest(requestBody()), { env: baseEnv(), fetch: fetchImpl });

    expect(response.status).toBe(502);
    const raw = await response.text();
    expect(raw).not.toContain(API_KEY);
    expect(raw).not.toContain("upstream said no");
    const payload = JSON.parse(raw) as { error: string; message: string };
    expect(payload.error).toBe("provider_error");
    expect(payload.message).toBe("Mike's cloud coach is unavailable right now.");
  });

  it("never returns a provider 401 that the app could read as an expired session", async () => {
    const { fetchImpl } = makeFetch({ providerStatus: 401 });
    const response = await handleRequest(postRequest(requestBody()), { env: baseEnv(), fetch: fetchImpl });

    expect(response.status).toBe(502);
    expect((await response.json() as { error: string }).error).toBe("provider_error");
  });

  it("returns a timeout error when the provider does not answer", async () => {
    const { fetchImpl } = makeFetch({ hangProvider: true });
    const response = await handleRequest(postRequest(requestBody()), {
      env: baseEnv({ MIKE_AI_TIMEOUT_MS: "2000" }),
      fetch: fetchImpl,
    });

    expect(response.status).toBe(504);
    const payload = await response.json() as { error: string };
    expect(payload.error).toBe("provider_timeout");
  });

  it("bounds the number of candidates it forwards to the model", () => {
    const many = Array.from({ length: 40 }, (_, index) => ({
      id: `usda-${index}`,
      title: `Recipe ${index}`,
      calories: 100 + index,
    }));
    const body = normalizeRequestBody(requestBody({ candidateRecipes: many }));
    expect(body.candidates).toHaveLength(20);
  });

  it("drops duplicate candidate ids", () => {
    const body = normalizeRequestBody(
      requestBody({
        candidateRecipes: [
          { id: "usda-1", title: "First" },
          { id: "usda-1", title: "Duplicate" },
        ],
      }),
    );
    expect(body.candidates).toHaveLength(1);
    expect(body.candidates[0].title).toBe("First");
  });

  it("drops candidates without a usable id or title", () => {
    const body = normalizeRequestBody(
      requestBody({
        candidateRecipes: [
          { id: "", title: "No id" },
          { id: "usda-2", title: "" },
          { id: "usda-3", title: "Fine" },
        ],
      }),
    );
    expect(body.candidates.map((candidate) => candidate.id)).toEqual(["usda-3"]);
  });

  it("surfaces the active food mode and mode switch in the model DATA block and system rules", async () => {
    const { fetchImpl, calls } = makeFetch({
      modelText: JSON.stringify({
        reply: "For dinner mode, Chicken Rice Bowl gives 38 g protein in 25 min prep.",
        selectedIds: ["usda-202"],
        searchTerms: [],
        wantsRecipes: false,
      }),
    });
    const response = await handleRequest(
      postRequest(
        requestBody({
          prompt: "suggest something",
          lookingFor: "dinner",
          previousLookingFor: "breakfast",
          modeSwitched: true,
          history: [],
        }),
      ),
      { env: baseEnv(), fetch: fetchImpl },
    );

    expect(response.status).toBe(200);
    const providerCall = calls.find((call) => call.url.includes("generativelanguage"))!;
    const sent = JSON.parse(String(providerCall.init.body)) as { messages: Array<{ role: string; content: string }> };
    expect(sent.messages[0]!.content).toContain("Active food mode");
    expect(sent.messages.at(-1)!.content).toContain("Active food mode: Dinner (switched from Breakfast)");
    expect(sent.messages.at(-1)!.content).toContain("Disregard earlier turns' meal type or mode");
  });
});

describe("Round 14 · the coach knows the hour and the calories left", () => {
  const raw = {
    prompt: "what should I eat?",
    context: {
      foodNames: ["Oatmeal"],
      totals: { energy: 140 },
      targets: { energy: 2000 },
      lowNutrients: [],
      remainingKcal: 1860,
      localTime: "9:05 pm",
      mealNow: "late evening",
    },
  };

  it("makes time and calorie balance available without overruling the requested meal", () => {
    const message = buildUserMessage(normalizeRequestBody(raw));
    expect(message).toContain("Local time: 9:05 pm (late evening)");
    expect(message).toContain("Calories left today: 1860");
    expect(SYSTEM_PROMPT).toMatch(/Follow the requested meal and calorie amount/);
    expect(SYSTEM_PROMPT).toMatch(/Mention calories left only if asked/);
  });

  it("lets the reply state the calories left without being stripped", () => {
    const grounding = buildGrounding(normalizeRequestBody(raw));
    const result = enforceGrounding("You have 1860 calories left, so keep it light tonight.", grounding);
    expect(result.reply).toContain("1860 calories left");
  });

  it("ignores junk values", () => {
    const body = normalizeRequestBody({ ...raw, context: { ...raw.context, remainingKcal: "lots", localTime: 42 } });
    expect(body.context?.remainingKcal).toBeNull();
    expect(body.context?.localTime).toBe("");
  });
});
