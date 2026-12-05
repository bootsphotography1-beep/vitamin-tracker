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

const CONFIG = {
  testflightPublicUrl: "https://testflight.apple.com/join/dR94PvbB",
  testflightAppStoreUrl: "https://apps.apple.com/app/testflight/id899247664",
  posthogKey: "",
};

type BetaWindow = Window & {
  MIKE_BETA_CONFIG?: Record<string, unknown>;
  mikeAnalytics?: { capture: (...args: unknown[]) => void };
};

/* Mount the page as written, without running app.js. */
function mountHtml() {
  document.body.innerHTML = SANITIZED_BODY;
  sessionStorage.clear();
}

/* Run app.js the way the page does, after the config script has set MIKE_BETA_CONFIG. */
function runApp(config: Record<string, unknown> = CONFIG) {
  (window as unknown as BetaWindow).MIKE_BETA_CONFIG = config;
  new Function(APP_JS)();
}

function mountLanding(config: Record<string, unknown> = CONFIG) {
  mountHtml();
  runApp(config);
}

describe("landing/ TestFlight beta links", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    delete (window as unknown as BetaWindow).mikeAnalytics;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the join link in the page itself, before app.js runs", () => {
    mountHtml();

    const join = document.getElementById("testflight-join-link") as HTMLAnchorElement;
    expect(join).not.toBeNull();
    expect(join.getAttribute("href")).toBe("https://testflight.apple.com/join/dR94PvbB");
    expect(join.textContent).toBe("Join the TestFlight beta");
    expect(document.getElementById("beta-signup-card")!.contains(join)).toBe(true);
    expect(document.getElementById("beta-signup-card")!.style.getPropertyValue("--tile-fill")).toBe("100%");
  });

  it("has no email gate anywhere on the page, including in noscript", () => {
    mountHtml();

    expect(document.querySelector('input[type="email"]')).toBeNull();
    for (const id of ["beta-form", "beta-email", "beta-company", "beta-unlocked", "beta-error"]) {
      expect(document.getElementById(id)).toBeNull();
    }
    expect(document.querySelectorAll("form")).toHaveLength(0);
    expect(RAW_HTML).not.toMatch(/beta-form|beta-email|beta-company|type=["']email/i);
    for (const block of RAW_HTML.match(/<noscript[^>]*>[\s\S]*?<\/noscript>/gi) ?? []) {
      expect(block).not.toMatch(/email|waitlist|sign up/i);
    }
    for (const node of Array.from(document.querySelectorAll("noscript"))) {
      expect(node.textContent).not.toMatch(/email|waitlist|sign up/i);
    }
  });

  it("takes both link hrefs from config when app.js runs", () => {
    const config = {
      testflightPublicUrl: "https://testflight.apple.com/join/CONFIG_INVITE",
      testflightAppStoreUrl: "https://apps.apple.com/app/testflight/idCONFIGAPP",
      posthogKey: "",
    };
    mountLanding(config);

    expect(document.getElementById("testflight-join-link")!.getAttribute("href")).toBe(config.testflightPublicUrl);
    expect(document.getElementById("testflight-appstore-link")!.getAttribute("href")).toBe(config.testflightAppStoreUrl);
  });

  it("reports each link click by name, and does not throw when analytics is absent", () => {
    const capture = vi.fn();
    (window as unknown as BetaWindow).mikeAnalytics = { capture };
    mountLanding();

    document.getElementById("testflight-join-link")!.click();
    document.getElementById("testflight-appstore-link")!.click();

    expect(capture).toHaveBeenCalledTimes(2);
    expect(capture).toHaveBeenCalledWith("beta_testflight_join_clicked", {}, { instant: true, beacon: true });
    expect(capture).toHaveBeenCalledWith("beta_testflight_install_clicked", {}, { instant: true, beacon: true });

    delete (window as unknown as BetaWindow).mikeAnalytics;
    mountLanding();
    expect(() => document.getElementById("testflight-join-link")!.click()).not.toThrow();
    expect(() => document.getElementById("testflight-appstore-link")!.click()).not.toThrow();
  });

  it("never calls fetch or writes to sessionStorage, on load or on click", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const setSpy = vi.spyOn(Storage.prototype, "setItem");
    mountLanding();

    document.getElementById("testflight-join-link")!.click();
    document.getElementById("testflight-appstore-link")!.click();
    await Promise.resolve();

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(setSpy).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
  });

  it("has no browser demo and one TestFlight call to action at the end of the page", () => {
    mountLanding();

    expect(document.getElementById("mike-demo")).toBeNull();
    expect(document.getElementById("interactive")).toBeNull();
    expect(document.querySelectorAll("form")).toHaveLength(0);
    const main = document.querySelector("main")!;
    const lastSection = Array.from(main.children).filter((element) => element.tagName === "SECTION").at(-1)!;
    expect(lastSection.querySelector("#testflight-join-link")).not.toBeNull();
    expect(Array.from(document.querySelectorAll("a, button")).filter((el) => /testflight/i.test(el.textContent ?? "") && !el.closest("#beta-signup-card") && !el.classList.contains("skip-signup"))).toHaveLength(0);
    expect(document.getElementById("beta-signup-card")!.style.getPropertyValue("--tile-fill")).toBe("100%");
  });
});
