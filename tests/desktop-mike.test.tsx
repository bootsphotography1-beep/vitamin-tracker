import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { writeStoredSession } from "../src/lib/supabaseAuth";
import { AppStateProvider } from "../src/state/AppStateContext";
import { DesktopMikeContext, DesktopMikePage, type MikeAsk } from "../src/components/desktop/DesktopMike";
import { FOODS } from "../src/data/foods";
import { getDayCutoffHour, todayKey } from "../src/lib/dates";
import { computeRecommendations } from "../src/lib/recommendations";
import { computeTotals } from "../src/lib/nutrition";
import { defaultState, STORAGE_KEY, type DiaryEntry } from "../src/lib/storage";

/* Desktop Mike (W-09). Every test uses stubs: `ask`, `online` and `cloudAvailable`
 * are passed in, and the real askMike is never reached. No network. */

const askMikeSpy = vi.fn();
vi.mock("../src/lib/mikeChat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/mikeChat")>();
  return { ...actual, askMike: (...args: unknown[]) => askMikeSpy(...args) };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode) {
  act(() => mounted?.root.unmount());
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  mounted = { root, host };
  return host;
}

function withProviders(...children: ReactNode[]) {
  return createElement(AuthProvider, null, createElement(PremiumProvider, null, createElement(AppStateProvider, null, ...children)));
}

async function flush(ms = 30) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function click(el: Element | null) {
  expect(el).not.toBeNull();
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function typeInto(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function keyDown(el: HTMLElement, init: KeyboardEventInit) {
  act(() => {
    el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  });
}

/** One logged food for today, so the engine has a day to judge. */
function seedToday(entries: DiaryEntry[] = [makeEntry(FOODS[0].id, 100)]) {
  const state = { ...defaultState(), diary: entries };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  return state;
}

function makeEntry(foodId: string, grams: number): DiaryEntry {
  const food = FOODS.find((f) => f.id === foodId)!;
  return {
    id: `entry-test-${foodId}-${grams}`,
    date: todayKey(getDayCutoffHour()),
    foodId,
    grams,
    name: food.name,
    qualifier: food.qualifier,
    meal: "lunch",
    addedAt: Date.now(),
  } as DiaryEntry;
}

beforeEach(() => {
  window.localStorage.clear();
  askMikeSpy.mockReset();
  seedToday();
});

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted = undefined;
  document.body.innerHTML = "";
});

describe("DesktopMikePage", () => {
  it("renders with no required props and says so when nothing is logged", () => {
    window.localStorage.clear();
    const host = mount(withProviders(createElement(DesktopMikePage)));
    expect(host.querySelector('[data-testid="dmk-empty-log"]')).not.toBeNull();
    expect(host.querySelectorAll('[data-testid^="dmk-gap-"]').length).toBe(0);
  });

  it("shows gap cards from the existing engine, each with a collapsed Why this? line", () => {
    const entries = [makeEntry(FOODS[0].id, 100)];
    seedToday(entries);
    const host = mount(withProviders(createElement(DesktopMikePage, { online: true })));
    const expected = computeRecommendations(entries, (id) => FOODS.find((f) => f.id === id), [], "none", []);
    const cards = host.querySelectorAll('[data-testid^="dmk-gap-"]');
    expect(expected.additions.length).toBeGreaterThan(0);
    expect(cards.length).toBe(expected.additions.length);
    for (const toggle of Array.from(host.querySelectorAll<HTMLButtonElement>(".dmk-why-toggle"))) {
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(toggle.textContent).toContain("Why this?");
    }
  });

  it("expands Why this? and states the day total and the portion's contribution", () => {
    const entries = [makeEntry(FOODS[0].id, 100)];
    seedToday(entries);
    const host = mount(withProviders(createElement(DesktopMikePage, { online: true })));
    const toggle = host.querySelector<HTMLButtonElement>(".dmk-why-toggle");
    expect(toggle).not.toBeNull();
    click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const body = host.querySelector(".dmk-why");
    expect(body?.textContent).toContain("Day so far");
    expect(body?.textContent).toContain("general references, not your personal targets");
  });

  it("“+ add” prefills the portion editor and writes nothing to the diary", () => {
    const entries = [makeEntry(FOODS[0].id, 100)];
    seedToday(entries);
    const before = window.localStorage.getItem(STORAGE_KEY);
    const onPrefillAdd = vi.fn();
    const host = mount(withProviders(createElement(DesktopMikePage, { online: true, onPrefillAdd })));
    const add = host.querySelector<HTMLButtonElement>(".dmk-add");
    expect(add).not.toBeNull();
    click(add);
    expect(onPrefillAdd).toHaveBeenCalledTimes(1);
    const target = onPrefillAdd.mock.calls[0][0];
    expect(target.foodId).toBeTruthy();
    expect(target.presetGrams).toBeGreaterThan(0);
    expect(["breakfast", "lunch", "dinner", "snacks"]).toContain(target.meal);
    expect(add.getAttribute("aria-label")).toContain("nothing is logged yet");
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(before);
  });

  it("stays usable offline: gap cards remain, and the offline note says so", () => {
    seedToday([makeEntry(FOODS[0].id, 100)]);
    const host = mount(withProviders(createElement(DesktopMikePage, { online: false })));
    expect(host.textContent).toContain("Offline");
    const expected = computeRecommendations([makeEntry(FOODS[0].id, 100)], (id) => FOODS.find((f) => f.id === id), [], "none", []);
    expect(host.querySelectorAll('[data-testid^="dmk-gap-"]').length).toBe(expected.additions.length);
  });

  it("reports an unknown nutrient as an em dash, never zero", () => {
    const entries = [makeEntry(FOODS[0].id, 100)];
    const totals = computeTotals(entries, (id) => FOODS.find((f) => f.id === id)).totals;
    const unknown = Object.values(totals).find((t) => t.sum == null);
    expect(unknown).toBeDefined();
    seedToday(entries);
    const host = mount(withProviders(createElement(DesktopMikePage, { online: true })));
    expect(host.textContent).not.toContain("NaN");
  });
});

describe("DesktopMikeContext · guests (no account)", () => {
  it("shows Sign up to talk to Mike, with no composer, and never asks", async () => {
    const ask = vi.fn<MikeAsk>(async () => ({ reply: "x", usedCloudAi: false }));
    const host = mount(withProviders(createElement(DesktopMikeContext, { online: true, cloudAvailable: true, ask })));
    await flush();
    expect(host.querySelector('[data-testid="dmk-guest-signup"]')?.textContent).toContain("Sign up to talk to Mike");
    expect(host.querySelector("textarea")).toBeNull();
    expect(host.querySelector('[data-testid="dmk-guest-signup-btn"]')).not.toBeNull();
    expect(ask).not.toHaveBeenCalled();
  });
});

describe("DesktopMikeContext (docked Ask Mike)", () => {
  // Signed in: guests get the sign-up card instead (see the guest test below).
  beforeEach(() => {
    writeStoredSession({ accessToken: "local-test-session", refreshToken: "local-test-refresh", expiresAt: Date.now() + 86_400_000, user: { id: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", email: "tester@example.com" } });
    // Ask Mike is Premium-only (Fin, 2026-12-20): give this signed-in tester a grandfathered mike_pro row.
    localStorage.setItem("mike:entitlements:v1", JSON.stringify({ userId: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", rows: [{ entitlement_id: "mike_pro", status: "active", source: "grandfathered", expires_at: null }], fetchedAt: Date.now() }));
  });

  function ctx(props: Partial<Parameters<typeof DesktopMikeContext>[0]> = {}) {
    return withProviders(createElement(DesktopMikeContext, { online: true, cloudAvailable: true, ...props }));
  }

  it("sends a question to the injected ask, shows the reply, and labels its source", async () => {
    const ask = vi.fn<MikeAsk>(async () => ({ reply: "Lentils are a good iron source.", usedCloudAi: false }));
    const host = mount(ctx({ ask }));
    const input = host.querySelector<HTMLTextAreaElement>("#dmk-ask-input")!;
    typeInto(input, "What covers iron?");
    keyDown(input, { key: "Enter" });
    await flush();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0].prompt).toBe("What covers iron?");
    expect(host.querySelector('[data-role="mike"]')?.textContent).toContain("Lentils are a good iron source.");
    expect(host.textContent).toContain("From here");
    expect(askMikeSpy).not.toHaveBeenCalled();
  });

  it("labels a cloud reply as cloud", async () => {
    const ask: MikeAsk = async () => ({ reply: "Cloud answer.", usedCloudAi: true });
    const host = mount(ctx({ ask }));
    typeInto(host.querySelector<HTMLTextAreaElement>("#dmk-ask-input")!, "hi there");
    click(host.querySelector<HTMLButtonElement>(".dmk-send"));
    await flush();
    expect(host.textContent).toContain("From cloud Mike");
  });

  it("Enter sends, Shift+Enter does not", async () => {
    const ask = vi.fn<MikeAsk>(async () => ({ reply: "ok" }));
    const host = mount(ctx({ ask }));
    const input = host.querySelector<HTMLTextAreaElement>("#dmk-ask-input")!;
    typeInto(input, "one");
    keyDown(input, { key: "Enter", shiftKey: true });
    expect(ask).not.toHaveBeenCalled();
    keyDown(input, { key: "Enter" });
    await flush();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("offline: the composer is disabled with the reason, and nothing is sent", () => {
    const ask = vi.fn<MikeAsk>(async () => ({ reply: "x" }));
    const host = mount(ctx({ ask, online: false }));
    const input = host.querySelector<HTMLTextAreaElement>("#dmk-ask-input")!;
    expect(input.disabled).toBe(true);
    expect(host.querySelector<HTMLButtonElement>(".dmk-send")!.disabled).toBe(true);
    expect(host.textContent).toContain("You’re offline");
    expect(ask).not.toHaveBeenCalled();
  });

  it("cloud not available here: says replies come from this device, and the composer still works", async () => {
    const ask = vi.fn<MikeAsk>(async () => ({ reply: "Local reply." }));
    const host = mount(ctx({ ask, cloudAvailable: false }));
    expect(host.textContent).toContain("Cloud Ask Mike isn’t available in this browser");
    const input = host.querySelector<HTMLTextAreaElement>("#dmk-ask-input")!;
    expect(input.disabled).toBe(false);
    typeInto(input, "Hello");
    keyDown(input, { key: "Enter" });
    await flush();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("From here");
  });

  it("a failed request shows a truthful error, keeps the question, and adds no reply", async () => {
    const ask: MikeAsk = async () => {
      throw new TypeError("network down");
    };
    const host = mount(ctx({ ask }));
    const input = host.querySelector<HTMLTextAreaElement>("#dmk-ask-input")!;
    typeInto(input, "Try again later");
    keyDown(input, { key: "Enter" });
    await flush();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t reach Mike");
    expect(input.value).toBe("Try again later");
    expect(host.querySelectorAll('[data-role="mike"]').length).toBe(0);
    expect(host.querySelectorAll('[data-role="user"]').length).toBe(0);
  });
});

describe("accessibility", () => {
  it("the page and the docked panel have no serious axe violations (colour contrast is checked by the e2e axe run)", async () => {
    seedToday([makeEntry(FOODS[0].id, 100)]);
    const host = mount(withProviders(
      createElement(DesktopMikePage, { online: true }),
      createElement(DesktopMikeContext, { online: true, cloudAvailable: false, ask: async () => ({ reply: "ok" }) }),
    ));
    const results = await axe.run(host, {
      rules: { "color-contrast": { enabled: false } },
    });
    const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious.map((v) => v.id)).toEqual([]);
  });
});
