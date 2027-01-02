/**
 * Cloud AI consent (App Review 5.1.2(i)): nothing reaches the third-party AI
 * before the person says yes, "Don't allow" keeps Mike on the device, and the
 * answer can be changed in More › Privacy.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AI_CONSENT_DECLINED,
  AI_CONSENT_KEY,
  PRIVACY_POLICY_URL,
  getAiConsent,
  getPhotoConsent,
  registerAiConsentAsker,
  requestAiConsent,
  setAiConsent,
  setAiConsentDefaultForTests,
  setPhotoConsent,
} from "../src/lib/aiConsent";
import { aiRoute, consentedAiRoute } from "../src/lib/mikeRecipeAssistant";
import { askMikeConversation } from "../src/lib/mikeConversation";
import { analyzeNutritionLabelPhoto, cloudLabelOcrAvailable } from "../src/lib/labelOcr";
import { analyzePhotoWithGemini, cloudVisionAvailable } from "../src/lib/geminiVision";
import { parseAndResolveVoiceLog } from "../src/lib/voiceFoodLog";
import { AiConsentHost } from "../src/components/AiConsentSheet";
import { PrivacyPanel } from "../src/components/PrivacyPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROUTE = "https://proxy.example.test/mike-chat";

function fetchSpy() {
  const spy = vi.fn(async () => new Response(JSON.stringify({ reply: "ok" }), {
    status: 200,
    headers: { "content-type": "application/json" },
  }));
  vi.stubGlobal("fetch", spy);
  return spy;
}

beforeEach(() => {
  // App builds start unasked; the suite-wide test default is "granted".
  setAiConsentDefaultForTests("unset");
  vi.stubEnv("VITE_RECIPE_AI_URL", ROUTE);
});

afterEach(() => {
  setAiConsentDefaultForTests("granted");
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("consent state", () => {
  it("starts unasked and never sends without a consent sheet to ask", async () => {
    expect(getAiConsent()).toBe("unset");
    expect(await requestAiConsent()).toBe(false);
    expect(await consentedAiRoute()).toBeNull();
    // Still unasked: the person was never shown the question.
    expect(window.localStorage.getItem(AI_CONSENT_KEY)).toBeNull();
  });

  it("asks once for concurrent requests and remembers a yes", async () => {
    const ask = vi.fn(async () => true);
    const unregister = registerAiConsentAsker(ask);
    const [a, b] = await Promise.all([requestAiConsent(), requestAiConsent()]);
    expect([a, b]).toEqual([true, true]);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(getAiConsent()).toBe("granted");
    expect(await requestAiConsent()).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    unregister();
  });

  it("asks about meal photos on their own, once; a no keeps the earlier yes to food text", async () => {
    window.localStorage.setItem(AI_CONSENT_KEY, "granted");
    const ask = vi.fn(async (_topic: string) => false);
    const unregister = registerAiConsentAsker(ask);
    expect(await requestAiConsent("foodLog")).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    expect(await requestAiConsent("mealPhoto")).toBe(false);
    expect(getAiConsent()).toBe("granted");
    expect(getPhotoConsent()).toBe("declined");
    expect(await requestAiConsent("mealPhoto")).toBe(false);
    expect(ask.mock.calls).toEqual([["photo"]]);
    setPhotoConsent("granted");
    expect(await requestAiConsent("mealPhoto")).toBe(true);
    unregister();
  });

  it("remembers a no and does not ask again", async () => {
    const ask = vi.fn(async () => false);
    const unregister = registerAiConsentAsker(ask);
    expect(await requestAiConsent()).toBe(false);
    expect(getAiConsent()).toBe("declined");
    expect(await requestAiConsent()).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
    unregister();
  });

  it("reports AI features unavailable once declined, without asking", () => {
    expect(aiRoute()).not.toBeNull();
    expect(cloudLabelOcrAvailable()).toBe(true);
    expect(cloudVisionAvailable()).toBe(true);
    setAiConsent("declined");
    expect(aiRoute()).toBeNull();
    expect(cloudLabelOcrAvailable()).toBe(false);
    expect(cloudVisionAvailable()).toBe(false);
  });
});

describe("nothing reaches the AI without consent", () => {
  it("Ask Mike stays on the device when declined", async () => {
    const spy = fetchSpy();
    registerAiConsentAsker(async () => false);
    const reply = await askMikeConversation({ prompt: "what should I eat?", diet: "none", exclusions: [] } as never);
    expect(reply).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it("logging by text or voice parses on the device when declined", async () => {
    const spy = fetchSpy();
    setAiConsent("declined");
    await parseAndResolveVoiceLog("two eggs and toast", { now: new Date(2026, 11, 9, 8, 0) });
    expect(spy).not.toHaveBeenCalled();
  });

  it("label reading and photo scans refuse to upload when declined", async () => {
    const spy = fetchSpy();
    setAiConsent("declined");
    await expect(analyzeNutritionLabelPhoto("data:image/jpeg;base64,AAAA")).rejects.toThrow("not_configured");
    await expect(analyzePhotoWithGemini({ mimeType: "image/jpeg", data: "AAAA" }, "lunch")).rejects.toThrow("not_configured");
    expect(spy).not.toHaveBeenCalled();
  });

  it("an unconfirmed upload stays on device without a saved grant", async () => {
    const spy = fetchSpy();
    registerAiConsentAsker(async () => false);
    await expect(analyzeNutritionLabelPhoto("data:image/jpeg;base64,AAAA")).rejects.toThrow(AI_CONSENT_DECLINED);
    expect(spy).not.toHaveBeenCalled();
  });

  it("food logs never summon the sheet, and the final camera action authorizes only those prepared photos", async () => {
    const spy = fetchSpy();
    const ask = vi.fn(async () => true);
    registerAiConsentAsker(ask);
    await parseAndResolveVoiceLog("two eggs and toast");
    expect(spy).not.toHaveBeenCalled();
    const front = "data:image/jpeg;base64,BBBB";
    await analyzeNutritionLabelPhoto("data:image/jpeg;base64,AAAA", "012345678905", undefined, { front });
    expect(spy).toHaveBeenCalledTimes(1);
    const [, options] = spy.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(options.body))).toMatchObject({ image: { data: "AAAA" }, front: { data: "BBBB" } });
    expect(ask).not.toHaveBeenCalled();
    expect(getAiConsent()).toBe("unset");
    setAiConsent("declined");
    await expect(analyzeNutritionLabelPhoto(front, undefined, undefined, { front })).rejects.toThrow("not_configured");
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("sends only after Allow", async () => {
    const spy = fetchSpy();
    registerAiConsentAsker(async () => true);
    await askMikeConversation({ prompt: "what should I eat?", diet: "none", exclusions: [] } as never);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(String((spy.mock.calls[0] as unknown[])[0])).toBe(ROUTE);
  });
});

describe("consent sheet and More › Privacy", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("shows the provider and what is sent before the first request, and Allow sends", async () => {
    act(() => root.render(createElement(AiConsentHost)));
    expect(host.querySelector("[data-testid='ai-consent-sheet']")).toBeNull();

    let answer: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      answer = requestAiConsent();
    });
    const sheet = host.querySelector("[data-testid='ai-consent-sheet']");
    expect(sheet).not.toBeNull();
    // Short on purpose: a headline, three points, two buttons, one note.
    expect(sheet?.querySelectorAll("h2")).toHaveLength(1);
    const points = Array.from(sheet?.querySelectorAll("li") ?? []).map((li) => li.textContent ?? "");
    expect(points).toHaveLength(3);
    // What is sent, who gets it, and how Google may use it (free Gemini tier).
    // Mike only logs food: no day summary, chat or recipes reach Gemini.
    expect(points[0]).toMatch(/only the food you type or say to log/i);
    expect(points[0]).not.toMatch(/photo/i);
    expect(sheet?.textContent).not.toMatch(/summary|recipe|chat/i);
    expect(points[1]).toContain("Google Gemini");
    expect(points[1]).toMatch(/never your name, email, diary or health data/i);
    expect(points[2]).toMatch(/Google may use it to improve its products/);
    expect(points[2]).toMatch(/people reviewing it/);
    expect(sheet?.querySelectorAll("button")).toHaveLength(2);
    expect(host.querySelector("[data-testid='ai-consent-allow']")?.textContent).toBe("Allow");
    expect(host.querySelector("[data-testid='ai-consent-decline']")?.textContent).toBe("Don’t allow");
    expect(sheet?.textContent).toContain("Profile › Privacy");
    expect(sheet?.querySelector("a")?.getAttribute("href")).toBe(PRIVACY_POLICY_URL);

    await act(async () => {
      (host.querySelector("[data-testid='ai-consent-allow']") as HTMLButtonElement).click();
    });
    expect(await answer).toBe(true);
    expect(getAiConsent()).toBe("granted");
    expect(host.querySelector("[data-testid='ai-consent-sheet']")).toBeNull();
  });

  it("Don't allow keeps cloud AI off", async () => {
    act(() => root.render(createElement(AiConsentHost)));
    let answer: Promise<boolean> = Promise.resolve(true);
    await act(async () => {
      answer = requestAiConsent();
    });
    await act(async () => {
      (host.querySelector("[data-testid='ai-consent-decline']") as HTMLButtonElement).click();
    });
    expect(await answer).toBe(false);
    expect(getAiConsent()).toBe("declined");
  });

  it("the Privacy switch revokes and restores consent and links the policy", () => {
    setAiConsent("granted");
    act(() => root.render(createElement(PrivacyPanel, { onBack: () => {} })));
    const toggle = host.querySelector("[data-testid='ai-consent-toggle']") as HTMLButtonElement;
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    act(() => toggle.click());
    expect(getAiConsent()).toBe("declined");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    act(() => toggle.click());
    expect(getAiConsent()).toBe("granted");
    expect(host.querySelector("[data-testid='privacy-policy-link']")?.getAttribute("href")).toBe(PRIVACY_POLICY_URL);
    expect(host.textContent).toContain("doesn’t track you");
    expect(host.textContent).toContain("free Gemini tier");
    expect(host.textContent).toContain("free Gemini tier: Google may use it to improve its products, which can include people reviewing it.");
  });
});
