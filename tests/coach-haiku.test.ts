import { describe, expect, it } from "vitest";

import { BANNED_COACH_WORDS } from "../src/lib/coach/copy";
import {
  COACH_HAIKU_INTENTS,
  COACH_HAIKU_MICRO_KEYS,
  CoachHaikuError,
  buildCoachHaikuRequest,
  createCoachHaikuClient,
  validateCoachHaikuRequest,
  type CoachHaikuFetchFn,
  type CoachHaikuIntent,
  type CoachHaikuRequest,
  type CoachNutritionSnapshot,
} from "../src/lib/coach/haiku";
import {
  COACH_PROXY_BANNED_WORDS,
  COACH_PROXY_INTENTS,
  COACH_PROXY_MICRO_KEYS,
  createFixedWindowRateLimiter,
  handleCoachProxyRequest,
  validateCoachProxyReply,
  validateCoachProxyRequest,
  type CoachProxyDeps,
  type CoachProxyRequest,
} from "../services/coach/contract";

const VALID_MESSAGE = "More protein today can help you hit your target.";

function validNutrition(): CoachNutritionSnapshot {
  return {
    caloriesKcal: 1840,
    caloriesTargetKcal: 2200,
    proteinG: 96,
    carbsG: 210,
    fatG: 62,
    proteinTargetG: 130,
    bodyWeightKg: 78,
    micros: { fiberG: 21, ironMg: 11 },
  };
}

function validClientRequest(): CoachHaikuRequest {
  return buildCoachHaikuRequest("protein-focus", validNutrition());
}

function validProxyRequest(): CoachProxyRequest {
  return {
    version: 1,
    intent: "protein-focus",
    nutrition: validNutrition(),
  };
}

async function captureAsyncError(
  run: () => Promise<unknown>,
): Promise<CoachHaikuError> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(CoachHaikuError);
    return error as CoachHaikuError;
  }
  throw new Error("Expected the operation to reject.");
}

function captureSyncError(run: () => unknown): CoachHaikuError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(CoachHaikuError);
    return error as CoachHaikuError;
  }
  throw new Error("Expected the operation to throw.");
}

interface RecordedCall {
  url: string;
  method: string;
  body: string;
}

function recordingFetch(
  calls: RecordedCall[],
  reply: unknown,
): CoachHaikuFetchFn {
  return async (url, init) => {
    calls.push({ url, method: init.method, body: init.body });
    return { ok: true, status: 200, json: async () => reply };
  };
}

function validReply(intent: CoachHaikuIntent = "protein-focus"): unknown {
  return { version: 1, intent, message: VALID_MESSAGE };
}

function makeDeps(overrides: Partial<CoachProxyDeps> = {}): CoachProxyDeps {
  return {
    haikuCall:
      overrides.haikuCall ??
      (async (request: CoachProxyRequest) => ({
        version: 1,
        intent: request.intent,
        message: VALID_MESSAGE,
      })),
    checkEntitlement: overrides.checkEntitlement ?? (() => true),
    rateLimiter: overrides.rateLimiter ?? { tryAcquire: () => true },
  };
}

describe("coach haiku client: disabled by default", () => {
  it("stays disabled without explicit opt-in and makes no network call", async () => {
    const calls: RecordedCall[] = [];
    const client = createCoachHaikuClient({
      endpoint: "https://proxy.example.test/coach",
      fetchFn: recordingFetch(calls, validReply()),
    });

    expect(client.enabled).toBe(false);
    const error = await captureAsyncError(() =>
      client.requestGuidance(validClientRequest()),
    );
    expect(error.code).toBe("disabled");
    expect(calls).toHaveLength(0);
  });

  it("stays disabled with no options at all", async () => {
    const client = createCoachHaikuClient();
    expect(client.enabled).toBe(false);
    const error = await captureAsyncError(() =>
      client.requestGuidance(validClientRequest()),
    );
    expect(error.code).toBe("disabled");
  });

  it("stays disabled when enabled but no endpoint is given", async () => {
    const calls: RecordedCall[] = [];
    const client = createCoachHaikuClient({
      enabled: true,
      fetchFn: recordingFetch(calls, validReply()),
    });

    expect(client.enabled).toBe(false);
    const error = await captureAsyncError(() =>
      client.requestGuidance(validClientRequest()),
    );
    expect(error.code).toBe("disabled");
    expect(calls).toHaveLength(0);
  });

  it("stays disabled with a non-positive timeout", () => {
    const client = createCoachHaikuClient({
      enabled: true,
      endpoint: "https://proxy.example.test/coach",
      fetchFn: async () => ({ ok: true, status: 200, json: async () => null }),
      timeoutMs: 0,
    });
    expect(client.enabled).toBe(false);
  });
});

describe("coach haiku client: request building", () => {
  it("builds a fresh allowlisted request", () => {
    const nutrition = validNutrition();
    const request = buildCoachHaikuRequest("meal-balance", nutrition);

    expect(request).toEqual({
      version: 1,
      intent: "meal-balance",
      nutrition: validNutrition(),
    });
    nutrition.proteinG = 1;
    expect(request.nutrition.proteinG).toBe(96);
  });

  it("rejects unknown nutrition fields instead of stripping them", () => {
    const withText = {
      ...validNutrition(),
      note: "had lunch at the office",
    } as unknown as CoachNutritionSnapshot;
    const error = captureSyncError(() =>
      buildCoachHaikuRequest("general-nutrition", withText),
    );
    expect(error.code).toBe("invalid-request");
    expect(error.message).not.toContain("office");
  });

  it("rejects fields that must never leave the device", () => {
    const forbiddenKeys = [
      "proteinPriority",
      "userId",
      "workout",
      "audio",
      "transcript",
      "message",
      "medication",
    ];
    for (const key of forbiddenKeys) {
      const nutrition = { ...validNutrition(), [key]: true };
      const error = captureSyncError(() =>
        validateCoachHaikuRequest({
          version: 1,
          intent: "general-nutrition",
          nutrition,
        }),
      );
      expect(error.code).toBe("invalid-request");
    }
  });

  it("rejects non-numeric, non-finite, and out-of-range values", () => {
    const badSnapshots: unknown[] = [
      { proteinG: "96" },
      { proteinG: Number.NaN },
      { proteinG: Number.POSITIVE_INFINITY },
      { proteinG: -1 },
      { caloriesKcal: 100000 },
      { bodyWeightKg: 3 },
      { bodyWeightKg: 900 },
      { proteinG: true },
      { proteinG: null },
      {},
      { micros: {} },
      { micros: { sodiumMg: 400 } },
      { micros: { ironMg: "11" } },
      { micros: "iron" },
    ];
    for (const nutrition of badSnapshots) {
      const error = captureSyncError(() =>
        validateCoachHaikuRequest({
          version: 1,
          intent: "general-nutrition",
          nutrition,
        }),
      );
      expect(error.code).toBe("invalid-request");
    }
  });

  it("rejects unknown intents, wrong versions, and extra top-level keys", () => {
    const badRequests: unknown[] = [
      { version: 1, intent: "free-chat", nutrition: validNutrition() },
      { version: 1, intent: "Protein-Focus", nutrition: validNutrition() },
      { version: 2, intent: "protein-focus", nutrition: validNutrition() },
      {
        version: 1,
        intent: "protein-focus",
        nutrition: validNutrition(),
        history: [],
      },
      { version: 1, intent: "protein-focus", text: "hello" },
      null,
      [],
      "protein-focus",
    ];
    for (const bad of badRequests) {
      const error = captureSyncError(() => validateCoachHaikuRequest(bad));
      expect(error.code).toBe("invalid-request");
    }
  });
});

describe("coach haiku client: freeform and Quick Log fail closed", () => {
  it("rejects freeform drafts, sends nothing, and never echoes the draft", async () => {
    const calls: RecordedCall[] = [];
    const client = createCoachHaikuClient({
      enabled: true,
      endpoint: "https://proxy.example.test/coach",
      fetchFn: recordingFetch(calls, validReply()),
    });
    const draft = "private words about my lunch and my training";

    const error = await captureAsyncError(() =>
      client.sendFreeformMessage(draft),
    );
    expect(error.code).toBe("freeform-not-allowlisted");
    expect(error.message).not.toContain(draft);
    expect(error.message).not.toContain("my lunch");
    expect(calls).toHaveLength(0);
  });

  it("rejects Quick Log lines, sends nothing, and logs nothing partially", async () => {
    const calls: RecordedCall[] = [];
    const client = createCoachHaikuClient({
      enabled: true,
      endpoint: "https://proxy.example.test/coach",
      fetchFn: recordingFetch(calls, validReply()),
    });
    const line = "two eggs and toast for breakfast";

    const error = await captureAsyncError(() =>
      client.submitQuickLogLine(line),
    );
    expect(error.code).toBe("quick-log-not-representable");
    expect(error.message).not.toContain(line);
    expect(calls).toHaveLength(0);
  });

  it("blocks freeform even when the client is disabled", async () => {
    const client = createCoachHaikuClient();
    const error = await captureAsyncError(() =>
      client.sendFreeformMessage("anything"),
    );
    expect(error.code).toBe("freeform-not-allowlisted");
  });
});

describe("coach haiku client: requests and responses", () => {
  it("sends only the allowlisted body and returns the validated reply", async () => {
    const calls: RecordedCall[] = [];
    const client = createCoachHaikuClient({
      enabled: true,
      endpoint: "https://proxy.example.test/coach",
      fetchFn: recordingFetch(calls, validReply()),
    });

    const reply = await client.requestGuidance(validClientRequest());

    expect(reply).toEqual({
      version: 1,
      intent: "protein-focus",
      message: VALID_MESSAGE,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://proxy.example.test/coach");
    expect(calls[0]?.method).toBe("POST");
    expect(JSON.parse(calls[0]?.body ?? "")).toEqual({
      version: 1,
      intent: "protein-focus",
      nutrition: validNutrition(),
    });
  });

  it("validates the request again before sending", async () => {
    const calls: RecordedCall[] = [];
    const client = createCoachHaikuClient({
      enabled: true,
      endpoint: "https://proxy.example.test/coach",
      fetchFn: recordingFetch(calls, validReply()),
    });
    const bad = {
      version: 1,
      intent: "protein-focus",
      nutrition: { ...validNutrition(), transcript: "dictated words" },
    } as unknown as CoachHaikuRequest;

    const error = await captureAsyncError(() => client.requestGuidance(bad));
    expect(error.code).toBe("invalid-request");
    expect(error.message).not.toContain("dictated");
    expect(calls).toHaveLength(0);
  });

  it("maps HTTP failures without reading or echoing error bodies", async () => {
    const cases: Array<{ status: number; code: CoachHaikuError["code"] }> = [
      { status: 401, code: "entitlement-required" },
      { status: 403, code: "entitlement-required" },
      { status: 429, code: "rate-limited" },
      { status: 500, code: "proxy-rejected" },
    ];
    for (const { status, code } of cases) {
      const client = createCoachHaikuClient({
        enabled: true,
        endpoint: "https://proxy.example.test/coach",
        fetchFn: async () => ({
          ok: false,
          status,
          json: async () => ({ detail: "secret error body" }),
        }),
      });
      const error = await captureAsyncError(() =>
        client.requestGuidance(validClientRequest()),
      );
      expect(error.code).toBe(code);
      expect(error.message).not.toContain("secret error body");
    }
  });

  it("maps network failures to request-failed without echoing the cause", async () => {
    const client = createCoachHaikuClient({
      enabled: true,
      endpoint: "https://proxy.example.test/coach",
      fetchFn: async () => {
        throw new Error("secret network detail");
      },
    });
    const error = await captureAsyncError(() =>
      client.requestGuidance(validClientRequest()),
    );
    expect(error.code).toBe("request-failed");
    expect(error.message).not.toContain("secret network detail");
  });

  it("rejects unreadable, mismatched, and banned-word replies", async () => {
    const badReplies: unknown[] = [
      { version: 1, intent: "meal-balance", message: VALID_MESSAGE },
      { version: 1, intent: "protein-focus", message: "This is guaranteed to work." },
      { version: 1, intent: "protein-focus", message: "EAT MORE TODAY" },
      { version: 1, intent: "protein-focus", message: "x".repeat(601) },
      { version: 1, intent: "protein-focus", message: "See https://example.test now" },
      { version: 1, intent: "protein-focus", message: VALID_MESSAGE, extra: 1 },
      { version: 1, intent: "protein-focus" },
      { version: 2, intent: "protein-focus", message: VALID_MESSAGE },
      "plain text reply",
      null,
    ];
    for (const reply of badReplies) {
      const client = createCoachHaikuClient({
        enabled: true,
        endpoint: "https://proxy.example.test/coach",
        fetchFn: async () => ({ ok: true, status: 200, json: async () => reply }),
      });
      const error = await captureAsyncError(() =>
        client.requestGuidance(validClientRequest()),
      );
      expect(error.code).toBe("invalid-response");
    }
  });

  it("rejects a reply whose body cannot be parsed", async () => {
    const client = createCoachHaikuClient({
      enabled: true,
      endpoint: "https://proxy.example.test/coach",
      fetchFn: async () => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new Error("secret parse detail");
        },
      }),
    });
    const error = await captureAsyncError(() =>
      client.requestGuidance(validClientRequest()),
    );
    expect(error.code).toBe("invalid-response");
    expect(error.message).not.toContain("secret parse detail");
  });
});

describe("coach proxy contract: payload validation", () => {
  it("accepts a valid payload and returns a fresh allowlisted copy", () => {
    const input = validProxyRequest();
    const result = validateCoachProxyRequest(input);

    expect(result).toEqual({ ok: true, request: validProxyRequest() });
    if (result.ok) {
      input.nutrition.proteinG = 1;
      expect(result.request.nutrition.proteinG).toBe(96);
    }
  });

  it("rejects text, identifiers, audio, workouts, and unknown fields", () => {
    const badPayloads: unknown[] = [
      { ...validProxyRequest(), message: "hello coach" },
      { ...validProxyRequest(), userId: "u-123" },
      { ...validProxyRequest(), deviceId: "d-123" },
      { ...validProxyRequest(), email: "a@example.test" },
      { version: 1, intent: "general-nutrition", nutrition: { ...validNutrition(), audio: "base64data" } },
      { version: 1, intent: "general-nutrition", nutrition: { ...validNutrition(), transcript: "dictated words" } },
      { version: 1, intent: "general-nutrition", nutrition: { ...validNutrition(), workouts: [] } },
      { version: 1, intent: "general-nutrition", nutrition: { ...validNutrition(), proteinPriority: true } },
      { version: 1, intent: "general-nutrition", nutrition: { ...validNutrition(), medication: "something" } },
      { ...validProxyRequest(), lines: ["two eggs"] },
      { ...validProxyRequest(), chatHistory: ["hi"] },
      { version: 1, intent: "free-chat", nutrition: validNutrition() },
      { version: 2, intent: "protein-focus", nutrition: validNutrition() },
      { version: 1, intent: "protein-focus", nutrition: { proteinG: "96" } },
      { version: 1, intent: "protein-focus", nutrition: { proteinG: Number.NaN } },
      { version: 1, intent: "protein-focus", nutrition: { fatG: -5 } },
      { version: 1, intent: "protein-focus", nutrition: { caloriesKcal: 99999 } },
      { version: 1, intent: "protein-focus", nutrition: {} },
      { version: 1, intent: "protein-focus", nutrition: { micros: { seleniumMcg: 10 } } },
      { version: 1, intent: "protein-focus", nutrition: [] },
      null,
      undefined,
      [],
      "payload",
    ];
    for (const bad of badPayloads) {
      expect(validateCoachProxyRequest(bad)).toEqual({
        ok: false,
        code: "invalid-payload",
      });
    }
  });

  it("keeps intents, micro keys, and banned words in parity with the client and copy", () => {
    expect([...COACH_PROXY_INTENTS]).toEqual([...COACH_HAIKU_INTENTS]);
    expect([...COACH_PROXY_MICRO_KEYS]).toEqual([...COACH_HAIKU_MICRO_KEYS]);
    expect([...COACH_PROXY_BANNED_WORDS]).toEqual([...BANNED_COACH_WORDS]);
  });

  it("validates model replies independently", () => {
    expect(
      validateCoachProxyReply(validReply("meal-balance"), "meal-balance"),
    ).toEqual({ version: 1, intent: "meal-balance", message: VALID_MESSAGE });
    expect(
      validateCoachProxyReply(
        { version: 1, intent: "protein-focus", message: "This is guaranteed to work." },
        "protein-focus",
      ),
    ).toBeNull();
    expect(
      validateCoachProxyReply(
        { version: 1, intent: "meal-balance", message: VALID_MESSAGE },
        "protein-focus",
      ),
    ).toBeNull();
  });
});

describe("coach proxy contract: handler", () => {
  it("calls the model with only the validated request and returns the reply", async () => {
    let captured: CoachProxyRequest | undefined;
    const deps = makeDeps({
      haikuCall: async (request) => {
        captured = request;
        return { version: 1, intent: request.intent, message: VALID_MESSAGE };
      },
    });

    const result = await handleCoachProxyRequest(validProxyRequest(), deps);

    expect(result).toEqual({
      ok: true,
      status: 200,
      reply: { version: 1, intent: "protein-focus", message: VALID_MESSAGE },
    });
    expect(captured).toEqual(validProxyRequest());
  });

  it("fails closed without entitlement and never calls the model or limiter", async () => {
    let haikuCalls = 0;
    let limiterCalls = 0;
    const deps = makeDeps({
      haikuCall: async () => {
        haikuCalls += 1;
        return validReply();
      },
      checkEntitlement: () => false,
      rateLimiter: {
        tryAcquire: () => {
          limiterCalls += 1;
          return true;
        },
      },
    });

    const result = await handleCoachProxyRequest(validProxyRequest(), deps);

    expect(result).toEqual({
      ok: false,
      status: 403,
      code: "entitlement-required",
      message: expect.any(String),
    });
    expect(haikuCalls).toBe(0);
    expect(limiterCalls).toBe(0);
  });

  it("fails closed when the entitlement check throws", async () => {
    const deps = makeDeps({
      checkEntitlement: () => {
        throw new Error("secret entitlement detail");
      },
    });

    const result = await handleCoachProxyRequest(validProxyRequest(), deps);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(403);
      expect(result.code).toBe("entitlement-required");
      expect(result.message).not.toContain("secret entitlement detail");
    }
  });

  it("rate-limits before calling the model", async () => {
    let haikuCalls = 0;
    const deps = makeDeps({
      haikuCall: async () => {
        haikuCalls += 1;
        return validReply();
      },
      rateLimiter: { tryAcquire: () => false },
    });

    const result = await handleCoachProxyRequest(validProxyRequest(), deps);

    expect(result).toEqual({
      ok: false,
      status: 429,
      code: "rate-limited",
      message: expect.any(String),
    });
    expect(haikuCalls).toBe(0);
  });

  it("rejects invalid payloads before calling the model", async () => {
    let haikuCalls = 0;
    const deps = makeDeps({
      haikuCall: async () => {
        haikuCalls += 1;
        return validReply();
      },
    });

    const badPayloads: unknown[] = [
      { version: 1, intent: "general-nutrition", nutrition: validNutrition(), message: "draft words" },
      { lines: ["two eggs and toast"] },
    ];
    for (const bad of badPayloads) {
      const result = await handleCoachProxyRequest(bad, deps);
      expect(result).toEqual({
        ok: false,
        status: 400,
        code: "invalid-payload",
        message: expect.any(String),
      });
    }
    expect(haikuCalls).toBe(0);
  });

  it("maps model failures without echoing error details", async () => {
    const deps = makeDeps({
      haikuCall: async () => {
        throw new Error("secret model detail");
      },
    });

    const result = await handleCoachProxyRequest(validProxyRequest(), deps);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(502);
      expect(result.code).toBe("model-failure");
    }
    expect(JSON.stringify(result)).not.toContain("secret model detail");
  });

  it("rejects banned-word and mismatched model replies without forwarding them", async () => {
    const replies: unknown[] = [
      { version: 1, intent: "protein-focus", message: "This is guaranteed to work." },
      { version: 1, intent: "meal-balance", message: VALID_MESSAGE },
      { version: 1, intent: "protein-focus", message: "EAT MORE TODAY" },
    ];
    for (const reply of replies) {
      const deps = makeDeps({ haikuCall: async () => reply });
      const result = await handleCoachProxyRequest(validProxyRequest(), deps);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.status).toBe(502);
        expect(result.code).toBe("invalid-model-response");
      }
      expect(JSON.stringify(result)).not.toContain("guaranteed to work");
      expect(JSON.stringify(result)).not.toContain(VALID_MESSAGE);
    }
  });

  it("fails closed on misconfigured deps instead of throwing", async () => {
    const result = await handleCoachProxyRequest(
      validProxyRequest(),
      {} as unknown as CoachProxyDeps,
    );
    expect(result).toEqual({
      ok: false,
      status: 500,
      code: "proxy-misconfigured",
      message: expect.any(String),
    });
  });
});

describe("fixed-window rate limiter", () => {
  it("allows up to the limit per window and resets after it", () => {
    let now = 1000;
    const limiter = createFixedWindowRateLimiter({
      limit: 2,
      windowMs: 1000,
      now: () => now,
    });

    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(false);

    now = 2000;
    expect(limiter.tryAcquire()).toBe(true);
  });

  it("rejects invalid configuration", () => {
    expect(() =>
      createFixedWindowRateLimiter({ limit: 0, windowMs: 1000 }),
    ).toThrow(RangeError);
    expect(() =>
      createFixedWindowRateLimiter({ limit: 1.5, windowMs: 1000 }),
    ).toThrow(RangeError);
    expect(() =>
      createFixedWindowRateLimiter({ limit: 1, windowMs: 0 }),
    ).toThrow(RangeError);
  });
});
