import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  localStorage.clear();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("gateway consent", () => {
  it("requires fresh consent for the expanded context while respecting prior refusals", async () => {
    vi.stubEnv("VITE_LLM_GATEWAY_URL", "https://gateway.test");
    const consent = await import("../src/lib/aiConsent");
    consent.setAiConsentDefaultForTests("unset");
    localStorage.setItem("mike:cloud-ai-consent:v1", "granted");
    expect(consent.getAiConsent()).toBe("unset");
    expect(await consent.requestAiConsent()).toBe(false);
    localStorage.setItem("mike:cloud-ai-consent:v1", "declined");
    expect(consent.getAiConsent()).toBe("declined");
    consent.setAiConsent("granted");
    expect(consent.getAiConsent()).toBe("granted");
    const { AI_SHEET_POINTS } = await import("../src/components/AiConsentSheet");
    const text = AI_SHEET_POINTS.join(" ");
    for (const detail of ["photos", "14 days", "manual weigh-ins", "Google Gemini", "Cloudflare Workers AI", "Apple Health"]) {
      expect(text).toContain(detail);
    }
  });
});
