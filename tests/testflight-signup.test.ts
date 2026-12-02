import { describe, expect, it, beforeEach, vi } from "vitest";
import {
  handleRequest,
  normalizeEmail,
  resetRateLimiter,
  validateTestFlightUrl,
  type Env,
} from "../supabase/functions/testflight-signup/index";

const BASE_ENV: Env = {
  SUPABASE_URL: "https://ojnrfctypjfnvhslguuu.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-secret-test",
  TESTFLIGHT_PUBLIC_URL: "https://testflight.apple.com/join/AbCdEf12",
  TESTFLIGHT_ALLOWED_ORIGINS: "https://mike-beta.pages.dev",
};

function makeRequest(body: unknown, headers: Record<string, string> = {}, method = "POST") {
  return new Request("https://ojnrfctypjfnvhslguuu.supabase.co/functions/v1/testflight-signup", {
    method,
    headers: {
      "content-type": "application/json",
      origin: "https://mike-beta.pages.dev",
      "x-real-ip": "203.0.113.10",
      ...headers,
    },
    body: method === "POST" ? JSON.stringify(body) : undefined,
  });
}

describe("testflight-signup Edge Function", () => {
  beforeEach(() => {
    resetRateLimiter();
  });

  it("normalizes valid emails and rejects invalid ones", () => {
    expect(normalizeEmail("  Alex.User+beta@Example.COM ")).toBe("alex.user+beta@example.com");
    expect(normalizeEmail("")).toBeNull();
    expect(normalizeEmail("not-an-email")).toBeNull();
    expect(normalizeEmail("missing@tld")).toBeNull();
    expect(normalizeEmail("spaces in@email.com")).toBeNull();
    expect(normalizeEmail(`${"a".repeat(250)}@example.com`)).toBeNull();
  });

  it("validates only https://testflight.apple.com URLs", () => {
    expect(validateTestFlightUrl("https://testflight.apple.com/join/XyZ123")).toBe(
      "https://testflight.apple.com/join/XyZ123",
    );
    expect(validateTestFlightUrl("http://testflight.apple.com/join/XyZ123")).toBeNull();
    expect(validateTestFlightUrl("https://evil.example.com/join/XyZ123")).toBeNull();
    expect(validateTestFlightUrl(undefined)).toBeNull();
  });

  it("handles CORS preflight cleanly", async () => {
    const req = new Request("https://example.com/functions/v1/testflight-signup", {
      method: "OPTIONS",
      headers: { origin: "https://mike-beta.pages.dev" },
    });
    const res = await handleRequest(req, { env: BASE_ENV });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://mike-beta.pages.dev");
  });

  it("saves a new email and immediately reveals the TestFlight link", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 201 }));

    const res = await handleRequest(
      makeRequest({
        email: "Jane@Example.com",
        utmSource: "x",
        utmCampaign: "launch-v11",
        referrer: "https://x.com/",
      }),
      { env: BASE_ENV, fetch: fetchMock, now: () => Date.UTC(2026, 11, 1, 12, 0, 0) },
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      ok: true,
      mode: "instant",
      alreadySignedUp: false,
      testflightUrl: "https://testflight.apple.com/join/AbCdEf12",
      email: "jane@example.com",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://ojnrfctypjfnvhslguuu.supabase.co/rest/v1/testflight_signups");
    expect(init.method).toBe("POST");
    const inserted = JSON.parse(init.body as string);
    expect(inserted.email).toBe("jane@example.com");
    expect(inserted.utm_source).toBe("x");
    expect(inserted.utm_campaign).toBe("launch-v11");
    expect(inserted.status).toBe("unlocked");
  });

  it("treats duplicate emails gracefully and still returns the TestFlight link", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: "23505" }), { status: 409 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const res = await handleRequest(makeRequest({ email: "repeat@example.com" }), {
      env: BASE_ENV,
      fetch: fetchMock,
    });

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.alreadySignedUp).toBe(true);
    expect(json.testflightUrl).toBe("https://testflight.apple.com/join/AbCdEf12");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].method).toBe("PATCH");
  });

  it("falls back to waitlist mode when TESTFLIGHT_PUBLIC_URL is not configured yet", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 201 }));
    const envWithoutLink: Env = { ...BASE_ENV, TESTFLIGHT_PUBLIC_URL: undefined };

    const res = await handleRequest(makeRequest({ email: "early@example.com" }), {
      env: envWithoutLink,
      fetch: fetchMock,
    });

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      ok: true,
      mode: "waitlist",
      alreadySignedUp: false,
      testflightUrl: null,
      email: "early@example.com",
    });
    const inserted = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(inserted.status).toBe("waitlisted");
  });

  it("silently traps honeypot bot submissions without saving or leaking the TestFlight URL", async () => {
    const fetchMock = vi.fn();

    const res = await handleRequest(
      makeRequest({ email: "bot@spam.example", company: "SpamCorp LLC" }),
      { env: BASE_ENV, fetch: fetchMock },
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.testflightUrl).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects invalid emails with 400 and does not leak the TestFlight URL", async () => {
    const fetchMock = vi.fn();

    const res = await handleRequest(makeRequest({ email: "nope" }), {
      env: BASE_ENV,
      fetch: fetchMock,
    });

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("invalid_email");
    expect(json.testflightUrl).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("enforces per-IP rate limiting", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 201 }));
    const tightEnv: Env = { ...BASE_ENV, TESTFLIGHT_RATE_LIMIT: "2" };

    const r1 = await handleRequest(makeRequest({ email: "a@example.com" }), {
      env: tightEnv,
      fetch: fetchMock,
    });
    const r2 = await handleRequest(makeRequest({ email: "b@example.com" }), {
      env: tightEnv,
      fetch: fetchMock,
    });
    const r3 = await handleRequest(makeRequest({ email: "c@example.com" }), {
      env: tightEnv,
      fetch: fetchMock,
    });

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    const json = await r3.json();
    expect(json.error).toBe("rate_limited");
  });
});
