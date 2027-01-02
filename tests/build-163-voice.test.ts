import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setGatewayTextEnabled } from "../src/lib/mikeFeatures";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { auditClientBundle, restrictClientEnv } from "../scripts/client-bundle-guard";
import { takeVoiceSlot, VOICE_LIMIT_MESSAGE } from "../src/lib/voiceQuota";
import { startSpeechCapture } from "../src/lib/nativeSpeech";
import { parseAndResolveVoiceLog } from "../src/lib/voiceFoodLog";
import { typeLog } from "../src/lib/llmGateway";
import { AUTH_SESSION_KEY } from "../src/lib/supabaseAuth";
import { handleRequest, resetGuestRateLimiter, resetUserRateLimiter } from "../supabase/functions/mike-chat/index";
import { parseVoiceLogResult } from "../supabase/functions/mike-chat/foodLogParser";

beforeEach(() => {
  setGatewayTextEnabled(true); // Off in the app for now: the gateway serves photos only.
  localStorage.clear();
  resetGuestRateLimiter();
  resetUserRateLimiter();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("Speak to Log", () => {
  it("allows ten starts per rolling minute and never double charges capture and parsing", async () => {
    const now = Date.now();
    for (let i = 0; i < 10; i++) expect(takeVoiceSlot("capture", now)).toBe(true);
    expect(takeVoiceSlot("capture", now + 59_999)).toBe(false);
    await expect(startSpeechCapture({ onPartial() {}, onFinal() {}, onError() {} })).rejects.toThrow(VOICE_LIMIT_MESSAGE);
    expect(takeVoiceSlot("cloud", now)).toBe(true);
    expect(takeVoiceSlot("capture", now + 60_000)).toBe(true);
  });

  it("shares the client quota between both cloud parsers, even on concurrent requests", async () => {
    vi.stubEnv("VITE_RECIPE_AI_URL", "https://parser.invalid");
    vi.stubEnv("VITE_LLM_GATEWAY_URL", "https://gateway.invalid");
    localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify({
      accessToken: "test", refreshToken: "test", expiresAt: Date.now() + 3_600_000,
      user: { id: "user-1", email: "person@example.test" },
    }));
    const fetcher = vi.fn(async () => Response.json({ foods: [], exercises: [] }));
    vi.stubGlobal("fetch", fetcher);
    await Promise.all(Array.from({ length: 10 }, () => typeLog("toast")));
    await expect(typeLog("toast")).rejects.toMatchObject({ status: 429 });
    await expect(parseAndResolveVoiceLog("toast")).resolves.toMatchObject({ reply: VOICE_LIMIT_MESSAGE });
    expect(fetcher).toHaveBeenCalledTimes(10);
  });

  it.each([["verified", 19, 429], [null, 10, 429], ["verified", null, 503], [null, "0", 503]] as const)(
    "checks the server quota before Gemini for %s, retry value %s", async (owner, retry, status) => {
      const fetcher = vi.fn(async (url: string | URL | Request) =>
        String(url).endsWith("/auth/v1/user") ? Response.json({ id: owner }) : Response.json(retry));
      const response = await handleRequest(new Request("https://test.invalid", {
        method: "POST",
        headers: { apikey: "public", "content-type": "application/json", ...(owner ? { authorization: "Bearer test" } : {}) },
        body: JSON.stringify({ kind: "voice_log", prompt: "two eggs", currentHour: 9, userId: "ignored" }),
      }), {
        env: { SUPABASE_URL: "https://test.invalid", SUPABASE_ANON_KEY: "public", SUPABASE_SERVICE_ROLE_KEY: "mock",
          MIKE_AI_ALLOW_GUEST: "true", MIKE_AI_PROVIDER: "gemini", MIKE_AI_API_KEY: "mock" },
        fetch: fetcher,
      });
      expect(response.status).toBe(status);
      expect(response.headers.get("retry-after")).toBe(status === 429 ? String(retry) : null);
      expect(fetcher).toHaveBeenLastCalledWith("https://test.invalid/rest/v1/rpc/take_voice_log_slot",
        expect.objectContaining({ body: JSON.stringify({ p_owner: owner }), redirect: "error" }));
    });

  it("bounds each model response to fifteen items", () => {
    const items = Array.from({ length: 50 }, () => ({ query: "egg", estimatedGrams: 60 }));
    expect(parseVoiceLogResult(JSON.stringify({ intent: "log_food", items })).items).toHaveLength(15);
  });
});

describe("client build guard", () => {
  it("rejects nonpublic SDK values and prefix collisions", () => {
    expect(() => restrictClientEnv({ VITE_SUPABASE_ANON_KEY: "private" })).toThrow();
    expect(() => restrictClientEnv({ VITE_POSTHOG_KEY_PRIVATE: "private" })).toThrow();
    expect(() => restrictClientEnv({ VITE_REVENUECAT_IOS_API_KEY: "private" })).toThrow();
  });
  it("blocks opaque server bindings in static assets without printing them", () => {
    const dir = mkdtempSync(join(tmpdir(), "mike-bundle-"));
    try {
      const marker = "synthetic-opaque-marker";
      writeFileSync(join(dir, "asset.js"), marker);
      expect(() => auditClientBundle(dir, { USDA_API_KEY: marker })).toThrow(/^Possible secret in client output\. Build blocked\. No matched values printed\.$/);
    } finally { rmSync(dir, { recursive: true }); }
  });
});
