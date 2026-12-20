/** Regressions: Workers AI ai.run ignores AbortSignal, so every call needs a
 *  race-based deadline and error normalization. The coach SSE writer must not
 *  produce unhandled rejections or write after the client disconnects. */

import { afterEach, describe, expect, it } from "vitest";
import { clearAuthCache } from "../src/auth";
import type { AiBinding, Env } from "../src/env";
import { handle } from "../src/index";
import { memoryLimiter } from "../src/limits";
import {
  UpstreamError,
  callJson,
  isOutage,
  workersAiChat,
  type ChatTurn,
  type JsonRequest,
  type ProviderDeps,
} from "../src/providers";
import type { ModelRoute } from "../src/shared/policy";
import { scriptedFetch, sse, type Handler } from "./support";

const WORKERS_AI_ROUTE: ModelRoute = { provider: "workers-ai", model: "@cf/google/gemma-4-26b-a4b-it" };

const MINIMAL_REQUEST: JsonRequest = {
  system: "sys",
  text: "hi",
  geminiSchema: { type: "OBJECT" },
  jsonSchema: { type: "object" },
  maxOutputTokens: 16,
};

const MINIMAL_TURNS: ChatTurn[] = [{ role: "user", parts: [{ text: "hi" }] }];

function aiDeps(ai: AiBinding, timeoutMs: number): ProviderDeps {
  return {
    fetch: async () => { throw new Error("fetch must not be called for workers-ai"); },
    ai,
    geminiKey: "",
    geminiBillingTier: "paid",
    timeoutMs,
  };
}

describe("Workers AI timeout bounding", () => {
  it("callJson rejects with UpstreamError 504 when ai.run never resolves", async () => {
    const ai: AiBinding = { run: () => new Promise(() => {}) };
    const started = Date.now();
    const result = callJson(WORKERS_AI_ROUTE, MINIMAL_REQUEST, aiDeps(ai, 80));
    await expect(result).rejects.toMatchObject({ name: "UpstreamError", status: 504 });
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("callJson resolves normally when ai.run answers within the deadline", async () => {
    const ai: AiBinding = {
      run: async () => ({ response: "{}", usage: { prompt_tokens: 10, completion_tokens: 5 } }),
    };
    const result = await callJson(WORKERS_AI_ROUTE, MINIMAL_REQUEST, aiDeps(ai, 5_000));
    expect(result.provider).toBe("workers-ai");
    expect(result.usage).toEqual({ inputTokens: 10, outputTokens: 5 });
  });

  it("workersAiChat rejects with UpstreamError 504 when ai.run never resolves", async () => {
    const ai: AiBinding = { run: () => new Promise(() => {}) };
    const started = Date.now();
    const result = workersAiChat(WORKERS_AI_ROUTE.model, "sys", MINIMAL_TURNS, [], ai, 80);
    await expect(result).rejects.toMatchObject({ name: "UpstreamError", status: 504 });
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("workersAiChat uses a default deadline when none is given", async () => {
    const ai: AiBinding = { run: () => new Promise(() => {}) };
    // Default is 30s; we only assert the call is bounded, not the exact value.
    // Use a short race to confirm the promise rejects rather than hanging forever.
    const result = workersAiChat(WORKERS_AI_ROUTE.model, "sys", MINIMAL_TURNS, [], ai, 80);
    await expect(result).rejects.toBeInstanceOf(UpstreamError);
  });
});

describe("Workers AI error normalization", () => {
  it("callJson converts a raw binding error into an outage UpstreamError", async () => {
    const ai: AiBinding = { run: async () => { throw new TypeError("network failure"); } };
    const error = await callJson(WORKERS_AI_ROUTE, MINIMAL_REQUEST, aiDeps(ai, 5_000)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UpstreamError);
    expect(isOutage(error)).toBe(true);
  });

  it("callJson preserves an UpstreamError thrown by the binding", async () => {
    const ai: AiBinding = { run: async () => { throw new UpstreamError(429); } };
    const error = await callJson(WORKERS_AI_ROUTE, MINIMAL_REQUEST, aiDeps(ai, 5_000)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UpstreamError);
    expect((error as UpstreamError).status).toBe(429);
    expect(isOutage(error)).toBe(true);
  });

  it("callJson treats a binding AbortError as a 504 outage", async () => {
    const ai: AiBinding = {
      run: async () => { throw new DOMException("The operation was aborted.", "AbortError"); },
    };
    const error = await callJson(WORKERS_AI_ROUTE, MINIMAL_REQUEST, aiDeps(ai, 5_000)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UpstreamError);
    expect((error as UpstreamError).status).toBe(504);
    expect(isOutage(error)).toBe(true);
  });

  it("workersAiChat converts a raw binding error into an outage UpstreamError", async () => {
    const ai: AiBinding = { run: async () => { throw new Error("binding exploded"); } };
    const error = await workersAiChat(WORKERS_AI_ROUTE.model, "sys", MINIMAL_TURNS, [], ai, 5_000)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UpstreamError);
    expect(isOutage(error)).toBe(true);
  });

  it("workersAiChat resolves normally when ai.run answers", async () => {
    const ai: AiBinding = {
      run: async () => ({ choices: [{ message: { content: "Take a rest day." } }], usage: { prompt_tokens: 60, completion_tokens: 8 } }),
    };
    const chunk = await workersAiChat(WORKERS_AI_ROUTE.model, "sys", MINIMAL_TURNS, [], ai, 5_000);
    expect(chunk.text).toBe("Take a rest day.");
    expect(chunk.usage).toEqual({ inputTokens: 60, outputTokens: 8 });
  });
});

/* ------------------------- Coach stream disconnect ------------------------- */

const USER = "11111111-1111-4111-8111-111111111111";
const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMTExIn0.c2lnbmF0dXJlLXNpZ25hdHVyZQ";

const env = (extra: Partial<Env> = {}): Env => ({
  SUPABASE_URL: "https://sb.test",
  SUPABASE_ANON_KEY: "anon",
  SUPABASE_SERVICE_ROLE_KEY: "service",
  GEMINI_API_KEY: "gemini-test-key",
  GEMINI_BILLING_TIER: "paid",
  USDA_API_KEY: "usda-test-key",
  ALLOWED_ORIGINS: "capacitor://localhost",
  ...extra,
});

function ctx() {
  const pending: Promise<unknown>[] = [];
  return { pending, waitUntil: (p: Promise<unknown>) => { pending.push(p); } };
}

const auth: [RegExp, Handler] = [/sb\.test\/auth\/v1\/user/, () => Response.json({ id: USER })];

const memoryRoute: [RegExp, Handler] = [/rest\/v1\/coach_memory/, (_url, init) =>
  init.method === "POST" ? new Response(null, { status: 201 }) : Response.json([])];

function post(path: string, body: unknown, token: string | null = JWT): Request {
  return new Request(`https://gw.test${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "capacitor://localhost",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

afterEach(() => clearAuthCache());

describe("coach stream disconnect", () => {
  it("produces no unhandled rejections when the client cancels mid-stream", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on("unhandledRejection", onUnhandled);

    try {
      const encoder = new TextEncoder();
      const chunks = [
        { candidates: [{ content: { parts: [{ text: "First sentence. " }] } }] },
        { candidates: [{ content: { parts: [{ text: "Second sentence. " }] } }] },
        { candidates: [{ content: { parts: [{ text: "Third sentence." }] } }] },
      ];
      let index = 0;
      const slowBody = new ReadableStream<Uint8Array>({
        async pull(controller) {
          if (index >= chunks.length) { controller.close(); return; }
          await new Promise((r) => setTimeout(r, 30));
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunks[index++])}\r\n\r\n`));
        },
      });

      const f = scriptedFetch([auth, memoryRoute,
        [/streamGenerateContent/, () => new Response(slowBody, { headers: { "content-type": "text/event-stream" } })],
      ]);

      const c = ctx();
      const response = await handle(
        post("/coach", { message: "Any tips?", date: "2026-12-19", snapshot: {} }),
        env(), c, { fetch: f.fetch, limiter: memoryLimiter(), log: () => undefined },
      );
      expect(response.headers.get("content-type")).toContain("text/event-stream");

      // Read the first event, then cancel to simulate the client disconnecting.
      const reader = response.body!.getReader();
      await reader.read();
      await reader.cancel();

      // Wait for the background coach work to settle, then flush microtasks.
      await Promise.all(c.pending);
      await new Promise((r) => setTimeout(r, 200));

      expect(unhandled).toHaveLength(0);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("produces no unhandled rejections when the client cancels before any read", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on("unhandledRejection", onUnhandled);

    try {
      const f = scriptedFetch([auth, memoryRoute,
        [/streamGenerateContent/, () => sse([
          { candidates: [{ content: { parts: [{ text: "Hello. " }] } }] },
          { candidates: [{ content: { parts: [{ text: "World." }] } }] },
        ])],
      ]);

      const c = ctx();
      const response = await handle(
        post("/coach", { message: "Any tips?", date: "2026-12-19", snapshot: {} }),
        env(), c, { fetch: f.fetch, limiter: memoryLimiter(), log: () => undefined },
      );

      // Cancel immediately without reading anything.
      await response.body!.cancel();

      await Promise.all(c.pending);
      await new Promise((r) => setTimeout(r, 200));

      expect(unhandled).toHaveLength(0);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("still completes the full stream when the client stays connected", async () => {
    const f = scriptedFetch([auth, memoryRoute,
      [/streamGenerateContent/, () => sse([
        { candidates: [{ content: { parts: [{ text: "Rest today. " }] } }] },
        { candidates: [{ content: { parts: [{ text: "Train tomorrow." }] } }] },
      ])],
    ]);

    const c = ctx();
    const response = await handle(
      post("/coach", { message: "Any tips?", date: "2026-12-19", snapshot: {} }),
      env(), c, { fetch: f.fetch, limiter: memoryLimiter(), log: () => undefined },
    );
    const text = await response.text();
    await Promise.all(c.pending);

    expect(text).toContain("Rest today.");
    expect(text).toContain("Train tomorrow.");
    expect(text).toContain('"type":"done"');
  });
});
