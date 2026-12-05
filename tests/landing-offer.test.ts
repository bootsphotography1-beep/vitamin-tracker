import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Independent tests for landing/offer.js (the free-premium countdown banner).
 * The real script is evaluated against the real banner markup lifted out of
 * landing/index.html, with vitest's fake clock standing in for the calendar.
 */

const landingDir = path.resolve(process.cwd(), "landing");
const indexHtml = fs.readFileSync(path.join(landingDir, "index.html"), "utf8");
const offerSource = fs.readFileSync(path.join(landingDir, "offer.js"), "utf8");
const privacyHtml = fs.readFileSync(path.join(landingDir, "privacy.html"), "utf8");
const supportHtml = fs.readFileSync(path.join(landingDir, "support.html"), "utf8");

const bannerMarkup = indexHtml.match(/<aside\b[^>]*id="offer-banner"[^>]*>[\s\S]*?<\/aside>/)?.[0];
if (!bannerMarkup) throw new Error("could not find #offer-banner markup in landing/index.html");

// Mirrors landing/config.js: 11:59 pm Pacific on Dec 20, 2026 = 2026-12-21T07:59:59Z.
const OFFER_DEADLINE = "2026-12-20T23:59:59-08:00";
const PACIFIC_NOON_DEC5 = "2026-12-05T20:00:00Z";

type Event = { name: string; props?: unknown; options?: unknown };
type OfferWindow = Window & {
  MIKE_BETA_CONFIG?: { offerDeadline: string };
  mikeAnalytics?: {
    capture: (name: string, props?: unknown, options?: unknown) => void;
    register: (...args: unknown[]) => void;
  };
};

const win = window as OfferWindow;
let captured: Event[];

function buildDom(clearStorage = true) {
  document.body.innerHTML = [
    '<a class="skip-signup" href="#beta-signup-card">Skip to the TestFlight beta</a>',
    bannerMarkup,
    '<div id="beta-signup-card" tabindex="-1"></div>',
  ].join("");
  // happy-dom keeps classList state separate from the class attribute, so clear both.
  document.documentElement.classList.remove("offer-open");
  document.documentElement.className = "";
  document.documentElement.style.removeProperty("--offer-h");
  if (clearStorage) sessionStorage.clear();
  win.MIKE_BETA_CONFIG = { offerDeadline: OFFER_DEADLINE };
  captured = [];
  win.mikeAnalytics = {
    capture: (name, props, options) => captured.push({ name, props, options }),
    register: () => {},
  };
}

function loadOffer() {
  // offer.js is a plain browser script: evaluate it in the happy-dom window.
  new Function(offerSource)();
}

function banner() {
  const el = document.getElementById("offer-banner");
  if (!el) throw new Error("#offer-banner missing");
  return el;
}

function copy() {
  return banner().querySelector(".offer-count")?.textContent?.replace(/\s+/g, " ").trim();
}

function shownEvents() {
  return captured.filter((e) => e.name === "offer_banner_shown");
}

describe("landing/offer.js — the free premium countdown banner", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    buildDom();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("dec 5: fifteen days left, visible, open, and reported once", () => {
    vi.setSystemTime(new Date(PACIFIC_NOON_DEC5));
    loadOffer();
    vi.advanceTimersByTime(600);

    expect(banner().hidden).toBe(false);
    expect(copy()).toBe("15 days left to claim free premium, forever.");
    expect(document.documentElement.classList.contains("offer-open")).toBe(true);
    expect(shownEvents()).toEqual([
      { name: "offer_banner_shown", props: { days_left: 15 }, options: undefined },
    ]);
  });

  it("dec 19: the count is singular — 1 day left", () => {
    vi.setSystemTime(new Date("2026-12-19T20:00:00Z"));
    loadOffer();
    vi.advanceTimersByTime(600);

    expect(copy()).toBe("1 day left to claim free premium, forever.");
    expect(shownEvents()[0]?.props).toEqual({ days_left: 1 });
  });

  it("dec 20: the last day says so", () => {
    vi.setSystemTime(new Date("2026-12-20T20:00:00Z"));
    loadOffer();
    vi.advanceTimersByTime(600);

    expect(copy()).toBe("Last day to claim free premium, forever.");
    expect(shownEvents()[0]?.props).toEqual({ days_left: 0 });
  });

  it("dec 21: the deadline has passed, so nothing is shown or reported", () => {
    vi.setSystemTime(new Date("2026-12-21T20:00:00Z"));
    loadOffer();
    vi.advanceTimersByTime(700);

    expect(banner().hidden).toBe(true);
    expect(captured).toEqual([]);
    expect(document.documentElement.classList.contains("offer-open")).toBe(false);
  });

  it("waits 600 ms before revealing the banner", () => {
    vi.setSystemTime(new Date(PACIFIC_NOON_DEC5));
    loadOffer();

    expect(banner().hidden).toBe(true);
    vi.advanceTimersByTime(599);
    expect(banner().hidden).toBe(true);
    expect(shownEvents()).toEqual([]);

    vi.advanceTimersByTime(1);
    expect(banner().hidden).toBe(false);
    expect(shownEvents()).toHaveLength(1);
  });

  it("closes on Dismiss, remembers it for the session, and never reappears", () => {
    vi.setSystemTime(new Date(PACIFIC_NOON_DEC5));
    loadOffer();
    vi.advanceTimersByTime(600);

    document.getElementById("offer-close")?.click();
    expect(sessionStorage.getItem("mike-offer-dismissed")).toBe("1");
    expect(captured.some((e) => e.name === "offer_banner_dismissed")).toBe(true);
    expect(banner().classList.contains("is-in")).toBe(false);
    expect(document.documentElement.classList.contains("offer-open")).toBe(false);

    vi.advanceTimersByTime(600);
    expect(banner().hidden).toBe(true);

    // Same sessionStorage, brand-new DOM and a fresh run of the script.
    buildDom(false);
    expect(sessionStorage.getItem("mike-offer-dismissed")).toBe("1");
    loadOffer();
    vi.advanceTimersByTime(700);
    expect(banner().hidden).toBe(true);
    expect(captured).toEqual([]);
  });

  it("refreshes the copy at the next minute, crossing midnight into the last day", () => {
    vi.setSystemTime(new Date("2026-12-19T20:00:00Z"));
    loadOffer();
    vi.advanceTimersByTime(600);
    expect(copy()).toBe("1 day left to claim free premium, forever.");

    vi.setSystemTime(new Date("2026-12-20T08:00:00Z")); // Dec 20, 00:00 Pacific
    vi.advanceTimersByTime(60_000); // the 60 s refresh interval fires
    expect(copy()).toBe("Last day to claim free premium, forever.");
  });

  it("still shows when sessionStorage is blocked", () => {
    vi.spyOn(sessionStorage, "getItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    vi.setSystemTime(new Date(PACIFIC_NOON_DEC5));

    expect(() => {
      loadOffer();
      vi.advanceTimersByTime(600);
    }).not.toThrow();
    expect(banner().hidden).toBe(false);
    expect(copy()).toBe("15 days left to claim free premium, forever.");
  });
});

describe("legal copy", () => {
  it("privacy §9 names the banner, and neither legal page leaks its DOM id", () => {
    expect(privacyHtml).toContain("whether you tapped or closed the free premium banner");
    expect(privacyHtml).not.toContain("offer-banner");
    expect(supportHtml).not.toContain("offer-banner");
  });
});
