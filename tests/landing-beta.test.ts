// @vitest-environment happy-dom
import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

const LANDING_DIR = path.resolve(process.cwd(), "landing");
const RAW_HTML = fs.readFileSync(path.join(LANDING_DIR, "index.html"), "utf8");
const BODY_MATCH = RAW_HTML.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
const SANITIZED_BODY = (BODY_MATCH ? BODY_MATCH[1] : RAW_HTML).replace(
  /<script\b[^>]*>[\s\S]*?<\/script>/gi,
  "",
);
const APP_JS = fs.readFileSync(path.join(LANDING_DIR, "app.js"), "utf8");
const DEMO_JS = fs.readFileSync(path.join(LANDING_DIR, "demo.js"), "utf8");

function mountLanding(endpoint = "https://ojnrfctypjfnvhslguuu.supabase.co/functions/v1/testflight-signup") {
  document.body.innerHTML = SANITIZED_BODY;
  sessionStorage.clear();
  (window as unknown as Record<string, unknown>).MIKE_BETA_CONFIG = {
    endpoint,
    posthogKey: "",
    testflightAppStoreUrl: "https://apps.apple.com/app/testflight/id899247664",
  };
  new Function(APP_JS)();
  new Function(DEMO_JS)();
}

describe("landing/ TestFlight email gate", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows a validation error for an invalid email without calling fetch", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    mountLanding();

    const form = document.getElementById("beta-form") as HTMLFormElement;
    const input = document.getElementById("beta-email") as HTMLInputElement;
    const errorEl = document.getElementById("beta-error") as HTMLElement;

    input.value = "not-an-email";
    form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    await Promise.resolve();

    expect(errorEl.hidden).toBe(false);
    expect(errorEl.textContent).toContain("valid email");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("unlocks and persists the instant TestFlight public link after a valid signup", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          mode: "instant",
          alreadySignedUp: false,
          testflightUrl: "https://testflight.apple.com/join/LiveCode99",
          email: "tester@example.com",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    mountLanding();

    const form = document.getElementById("beta-form") as HTMLFormElement;
    const input = document.getElementById("beta-email") as HTMLInputElement;
    const unlockedEl = document.getElementById("beta-unlocked") as HTMLElement;
    const openLink = document.getElementById("open-testflight-link") as HTMLAnchorElement;

    input.value = "Tester@Example.com";
    form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));

    await vi.waitFor(() => {
      expect(unlockedEl.hidden).toBe(false);
    });

    expect(form.hidden).toBe(true);
    expect(openLink.hidden).toBe(false);
    expect(openLink.href).toBe("https://testflight.apple.com/join/LiveCode99");
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Re-mounting restores the unlocked state from sessionStorage
    const saved = sessionStorage.getItem("mike_beta_unlock_v1");
    expect(saved).toContain("LiveCode99");
  });

  it("renders the clean waitlist state when TESTFLIGHT_PUBLIC_URL is not configured yet", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          mode: "waitlist",
          alreadySignedUp: false,
          testflightUrl: null,
          email: "waitlist@example.com",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    mountLanding();

    const form = document.getElementById("beta-form") as HTMLFormElement;
    const input = document.getElementById("beta-email") as HTMLInputElement;
    const unlockedEl = document.getElementById("beta-unlocked") as HTMLElement;
    const openLink = document.getElementById("open-testflight-link") as HTMLAnchorElement;
    const titleEl = document.getElementById("unlock-title") as HTMLElement;

    input.value = "waitlist@example.com";
    form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));

    await vi.waitFor(() => {
      expect(unlockedEl.hidden).toBe(false);
    });

    expect(titleEl.textContent).toContain("beta list");
    expect(openLink.hidden).toBe(true);
  });

  it("carries a logged lunch into Today and the Ask Mike reply, then resets the demo", () => {
    vi.useFakeTimers();
    mountLanding();

    const scoreEl = document.getElementById("sim-score") as HTMLElement;
    const logLunch = document.querySelector<HTMLButtonElement>('[data-add-food="bowl"]')!;
    const askMike = document.querySelector<HTMLButtonElement>('[data-show-view="ask"]')!;
    const lunchQuestion = document.querySelector<HTMLButtonElement>('[data-ask="change"]')!;

    expect(document.querySelectorAll("#sim-ring-segments rect")).toHaveLength(28);
    expect(scoreEl.textContent).toBe("9");
    logLunch.click();
    expect(document.getElementById("panel-today")?.hidden).toBe(false);
    expect(scoreEl.textContent).toBe("34");
    expect(document.getElementById("demo-last-meal")?.textContent).toBe("Salmon bowl logged");
    expect(document.querySelector('[data-macro="0"]')?.textContent).toBe("1,098 kcal");

    askMike.click();
    lunchQuestion.click();
    const reply = document.getElementById("sim-chat-reply");
    expect(document.getElementById("demo-question")?.textContent).toBe("What changed at lunch?");
    expect(reply?.textContent).toBe("Thinking…");
    vi.advanceTimersByTime(1499);
    expect(reply?.textContent).toBe("Thinking…");
    vi.advanceTimersByTime(1);
    expect(reply?.textContent).toContain("from 9 to 34");
    expect(document.getElementById("beta-form")?.hidden).toBe(false);

    document.getElementById("demo-reset")?.click();
    expect(scoreEl.textContent).toBe("9");
    expect(document.getElementById("panel-log")?.hidden).toBe(false);
  });

  it("replies to the latest prompt and drops the pending reply when the demo resets", () => {
    vi.useFakeTimers();
    mountLanding();

    document.querySelector<HTMLButtonElement>('[data-add-food="bowl"]')!.click();
    document.querySelector<HTMLButtonElement>('[data-show-view="ask"]')!.click();
    const lowPrompt = document.querySelector<HTMLButtonElement>('[data-ask="low"]')!;
    const nextPrompt = document.querySelector<HTMLButtonElement>('[data-ask="next"]')!;
    const reply = document.getElementById("sim-chat-reply");

    lowPrompt.click();
    vi.advanceTimersByTime(1000);
    nextPrompt.click();
    vi.advanceTimersByTime(500);
    expect(reply?.textContent).toBe("Thinking…");
    vi.advanceTimersByTime(1000);
    expect(reply?.textContent).toContain("Try adding");

    lowPrompt.click();
    document.getElementById("demo-reset")?.click();
    vi.advanceTimersByTime(1500);
    expect(reply?.textContent).toBe("Pick a question about your sample diary.");
    expect(document.getElementById("demo-question")?.hidden).toBe(true);
  });

  it("filters the sample USDA foods and logs a result from the sample barcode", () => {
    mountLanding();

    document.querySelector<HTMLButtonElement>('[data-log-mode="usda"]')!.click();
    const search = document.querySelector<HTMLInputElement>("#demo-search")!;
    search.value = "  Atlantic salmon ";
    search.dispatchEvent(new Event("input"));
    expect(document.querySelector<HTMLElement>('[data-add-food="salmon"]')?.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>('[data-add-food="spinach"]')?.hidden).toBe(true);

    document.querySelector<HTMLButtonElement>('[data-log-mode="barcode"]')!.click();
    const yogurt = document.querySelector<HTMLButtonElement>('[data-add-food="yogurt"]')!;
    expect(yogurt.hidden).toBe(true);
    document.getElementById("demo-scan")?.click();
    expect(yogurt.hidden).toBe(false);
    yogurt.click();
    expect(document.getElementById("demo-last-meal")?.textContent).toBe("Blueberry Greek yogurt logged");
  });
});
