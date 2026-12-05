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

function mountLanding(endpoint = "https://ojnrfctypjfnvhslguuu.supabase.co/functions/v1/testflight-signup") {
  document.body.innerHTML = SANITIZED_BODY;
  sessionStorage.clear();
  (window as unknown as Record<string, unknown>).MIKE_BETA_CONFIG = {
    endpoint,
    posthogKey: "",
    testflightAppStoreUrl: "https://apps.apple.com/app/testflight/id899247664",
  };
  new Function(APP_JS)();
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

  it("after joining, says you're on the list and offers TestFlight from the App Store, never the beta link", async () => {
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

    input.value = "Tester@Example.com";
    form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));

    await vi.waitFor(() => {
      expect(unlockedEl.hidden).toBe(false);
    });

    expect(form.hidden).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(document.getElementById("unlock-title")!.textContent).toBe("You’re on the list.");
    expect(unlockedEl.textContent).toContain("We’ll let you know when the first public beta is available.");
    const install = Array.from(unlockedEl.querySelectorAll("a")).filter((a) => !a.hidden);
    expect(install.map((a) => [a.textContent, a.href])).toEqual([["Install TestFlight", "https://apps.apple.com/app/testflight/id899247664"]]);
    // the beta's join link, and the old copy and change-email controls, are gone
    expect(document.querySelector('a[href*="testflight.apple.com"]')).toBeNull();
    expect(unlockedEl.querySelectorAll("button")).toHaveLength(0);
    expect(document.body.innerHTML).not.toContain("LiveCode99");

    // the tab remembers the signup, but not the link
    const saved = sessionStorage.getItem("mike_beta_unlock_v1")!;
    expect(saved).toContain("tester@example.com");
    expect(saved).not.toContain("LiveCode99");
  });

  it("shows the same confirmation without a TestFlight link, and knows when you were already on the list", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          mode: "waitlist",
          alreadySignedUp: true,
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

    input.value = "waitlist@example.com";
    form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));

    await vi.waitFor(() => {
      expect(unlockedEl.hidden).toBe(false);
    });

    expect(document.getElementById("unlock-title")!.textContent).toBe("You’re already on the list.");
    expect(unlockedEl.textContent).toContain("We’ll let you know when the first public beta is available.");
    expect(document.getElementById("testflight-appstore-link")!.textContent).toBe("Install TestFlight");
  });

  it("fills the TestFlight tile's bar as the signup progresses", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          mode: "waitlist",
          alreadySignedUp: false,
          testflightUrl: null,
          email: "bar@example.com",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    mountLanding();

    const tile = document.querySelector<HTMLElement>("[data-tile]")!;
    const form = document.getElementById("beta-form") as HTMLFormElement;
    const input = document.getElementById("beta-email") as HTMLInputElement;
    const fill = () => tile.style.getPropertyValue("--tile-fill");

    expect(tile.contains(form)).toBe(true);
    expect(fill()).toBe("");
    input.value = "bar@exam";
    input.dispatchEvent(new Event("input"));
    expect(fill()).toBe("0%");
    input.value = "bar@example.com";
    input.dispatchEvent(new Event("input"));
    expect(fill()).toBe("50%");

    form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    await vi.waitFor(() => {
      expect(fill()).toBe("100%");
    });
  });

  it("has no browser demo and a single TestFlight signup at the end of the page", () => {
    mountLanding();

    expect(document.getElementById("mike-demo")).toBeNull();
    expect(document.getElementById("interactive")).toBeNull();
    expect(document.querySelectorAll("form")).toHaveLength(1);
    const main = document.querySelector("main")!;
    const lastSection = Array.from(main.children).filter((element) => element.tagName === "SECTION").at(-1)!;
    expect(lastSection.querySelector("#beta-form")).not.toBeNull();
    expect(Array.from(document.querySelectorAll("a, button")).filter((el) => /testflight/i.test(el.textContent ?? "") && !el.closest("#beta-signup-card") && !el.classList.contains("skip-signup"))).toHaveLength(0);
  });
});
