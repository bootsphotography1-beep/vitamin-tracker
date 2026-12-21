import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { writeStoredSession } from "../src/lib/supabaseAuth";
import { AppStateProvider } from "../src/state/AppStateContext";
import { DesktopMikeContext, type MikeAsk } from "../src/components/desktop/DesktopMike";
import { FOODS } from "../src/data/foods";
import { getDayCutoffHour, todayKey } from "../src/lib/dates";
import { MIKE_CHAT_IDLE_MS, currentChatEpoch } from "../src/lib/mikeChatSession";
import { defaultState, STORAGE_KEY, type DiaryEntry } from "../src/lib/storage";

/* The docked Ask Mike thread ends after 30 minutes of inactivity. Every test
 * uses the injected `ask` stub (the real askMike is never reached) and a faked
 * clock, so "exactly 30:00.000" is a real boundary and not a real-time race. */

const MIN = 60_000;
/** Local noon, before the founding-offer deadline, so the free gate is open. */
const START = new Date(2026, 11, 8, 12, 0, 0).getTime();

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

function unmount() {
  act(() => mounted?.root.unmount());
  mounted = undefined;
}

function withProviders(...children: ReactNode[]) {
  return createElement(AuthProvider, null, createElement(PremiumProvider, null, createElement(AppStateProvider, null, ...children)));
}

/** Microtask-only flush: fake timers mean a real `setTimeout` would never fire. */
async function settle(times = 10) {
  await act(async () => {
    for (let index = 0; index < times; index += 1) await Promise.resolve();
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

/** Type a question and press Enter, then let the gate and the reply settle. */
async function ask(host: HTMLElement, text: string) {
  const input = host.querySelector<HTMLTextAreaElement>("#dmk-ask-input")!;
  typeInto(input, text);
  keyDown(input, { key: "Enter" });
  await settle();
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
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

function ctx(props: Partial<Parameters<typeof DesktopMikeContext>[0]> = {}) {
  return withProviders(createElement(DesktopMikeContext, { online: true, cloudAvailable: true, ...props }));
}

function bubbles(host: HTMLElement, role: "user" | "mike") {
  return Array.from(host.querySelectorAll<HTMLElement>(`[data-role="${role}"]`));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(START));
  window.localStorage.clear();
  const state = { ...defaultState(), diary: [makeEntry(FOODS[0].id, 100)] };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  // Signed in: guests get the sign-up card instead of a composer.
  writeStoredSession({
    accessToken: "local-test-session",
    refreshToken: "local-test-refresh",
    expiresAt: Date.now() + 86_400_000,
    user: { id: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", email: "tester@example.com" },
  });
  // Ask Mike is Premium-only (Fin, 2026-12-20): give this signed-in tester a grandfathered mike_pro row.
  localStorage.setItem("mike:entitlements:v1", JSON.stringify({ userId: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", rows: [{ entitlement_id: "mike_pro", status: "active", source: "grandfathered", expires_at: null }], fetchedAt: Date.now() }));
});

afterEach(() => {
  unmount();
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("DesktopMikeContext · 30-minute idle reset", () => {
  it("still has the thread and passes its history at 29:59.999", async () => {
    const askFn = vi.fn<MikeAsk>(async () => ({ reply: "First answer." }));
    const host = mount(ctx({ ask: askFn }));

    await ask(host, "First question");
    expect(askFn).toHaveBeenCalledTimes(1);
    expect(bubbles(host, "user")).toHaveLength(1);
    expect(bubbles(host, "mike")).toHaveLength(1);

    advance(MIKE_CHAT_IDLE_MS - 1);
    expect(bubbles(host, "user")).toHaveLength(1);
    expect(bubbles(host, "mike")).toHaveLength(1);

    await ask(host, "Second question");
    expect(askFn).toHaveBeenCalledTimes(2);
    expect(askFn.mock.calls[1]![0].history).toEqual([
      { role: "user", text: "First question" },
      { role: "mike", text: "First answer." },
    ]);
  });

  it("ends the thread at exactly 30:00.000, one millisecond after 29:59.999", async () => {
    const askFn = vi.fn<MikeAsk>(async () => ({ reply: "First answer." }));
    const host = mount(ctx({ ask: askFn }));

    await ask(host, "First question");
    advance(MIKE_CHAT_IDLE_MS - 1);
    expect(bubbles(host, "user")).toHaveLength(1);
    expect(bubbles(host, "mike")).toHaveLength(1);

    advance(1);
    expect(bubbles(host, "user")).toHaveLength(0);
    expect(bubbles(host, "mike")).toHaveLength(0);
    expect(host.querySelector('[data-testid="dmk-thread"]')?.textContent).toContain("Ask about today’s log");
    // Nothing is asked again: the reset only ends the thread.
    expect(askFn).toHaveBeenCalledTimes(1);
  });

  it("re-arms on every message, so the window runs from the newest turn", async () => {
    const askFn = vi.fn<MikeAsk>(async () => ({ reply: "Answer." }));
    const host = mount(ctx({ ask: askFn }));

    await ask(host, "First question");
    advance(MIKE_CHAT_IDLE_MS - 1);
    // A second turn 29:59.999 after the first re-arms the window.
    await ask(host, "Second question");
    advance(MIKE_CHAT_IDLE_MS - 1);
    expect(bubbles(host, "user")).toHaveLength(2);
    expect(bubbles(host, "mike")).toHaveLength(2);

    advance(1);
    expect(bubbles(host, "user")).toHaveLength(0);
  });

  it("resets on resume: the tab becomes visible again 31 minutes later", async () => {
    const askFn = vi.fn<MikeAsk>(async () => ({ reply: "First answer." }));
    const host = mount(ctx({ ask: askFn }));

    await ask(host, "First question");
    // A throttled or hidden tab never ran its timer: the clock moved alone.
    vi.setSystemTime(new Date(START + 31 * MIN));
    expect(bubbles(host, "user")).toHaveLength(1);

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(bubbles(host, "user")).toHaveLength(0);
    expect(bubbles(host, "mike")).toHaveLength(0);
  });

  it("resets on resume: the window is focused again 31 minutes later", async () => {
    const askFn = vi.fn<MikeAsk>(async () => ({ reply: "First answer." }));
    const host = mount(ctx({ ask: askFn }));

    await ask(host, "First question");
    vi.setSystemTime(new Date(START + 31 * MIN));

    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(bubbles(host, "user")).toHaveLength(0);
    expect(bubbles(host, "mike")).toHaveLength(0);
  });

  it("sending after expiry passes an empty history and starts a fresh thread", async () => {
    const askFn = vi.fn<MikeAsk>(async () => ({ reply: "Answer." }));
    const host = mount(ctx({ ask: askFn }));

    await ask(host, "First question");
    vi.setSystemTime(new Date(START + 31 * MIN));

    await ask(host, "Second question");
    expect(askFn).toHaveBeenCalledTimes(2);
    expect(askFn.mock.calls[1]![0].history).toEqual([]);
    // Only the new thread is on screen.
    expect(bubbles(host, "user")).toHaveLength(1);
    expect(bubbles(host, "user")[0]!.textContent).toContain("Second question");
    expect(bubbles(host, "mike")).toHaveLength(1);
  });

  it("discards a reply that was still pending at the boundary", async () => {
    let release = (_answer: { reply: string }) => {};
    const late = new Promise<{ reply: string }>((resolve) => {
      release = resolve;
    });
    const askFn = vi.fn<MikeAsk>(({ prompt }) =>
      prompt === "First question" ? late : Promise.resolve({ reply: "Second answer." }));
    const host = mount(ctx({ ask: askFn }));

    const input = host.querySelector<HTMLTextAreaElement>("#dmk-ask-input")!;
    typeInto(input, "First question");
    keyDown(input, { key: "Enter" });
    await settle();
    expect(askFn).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("Mike is thinking");

    // 30:00.000 since the question: the thread ends with the reply in flight.
    advance(MIKE_CHAT_IDLE_MS);
    await act(async () => {
      release({ reply: "Late answer." });
      await Promise.resolve();
    });
    expect(host.textContent).not.toContain("Late answer.");
    expect(bubbles(host, "mike")).toHaveLength(0);
    // The composer is usable again and nothing leaks into the next thread.
    expect(host.textContent).not.toContain("Mike is thinking");
    expect(host.querySelector<HTMLTextAreaElement>("#dmk-ask-input")!.disabled).toBe(false);

    await ask(host, "Second question");
    expect(askFn).toHaveBeenCalledTimes(2);
    expect(askFn.mock.calls[1]![0].history).toEqual([]);
    expect(host.textContent).toContain("Second answer.");
    expect(host.textContent).not.toContain("Late answer.");
    expect(bubbles(host, "user")).toHaveLength(1);
    expect(bubbles(host, "mike")).toHaveLength(1);
  });

  it("clears the idle timer on unmount", async () => {
    const askFn = vi.fn<MikeAsk>(async () => ({ reply: "Answer." }));
    const host = mount(ctx({ ask: askFn }));
    await ask(host, "First question");

    const epochBefore = currentChatEpoch();
    unmount();
    advance(MIKE_CHAT_IDLE_MS);
    // The cleared timer never ran beginFreshThread.
    expect(currentChatEpoch()).toBe(epochBefore);
    expect(askFn).toHaveBeenCalledTimes(1);
  });

  it("deletes nothing: the diary is exactly as it was", async () => {
    const askFn = vi.fn<MikeAsk>(async () => ({ reply: "Answer." }));
    const host = mount(ctx({ ask: askFn }));
    await ask(host, "First question");

    const before = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as { diary?: unknown[] };
    advance(MIKE_CHAT_IDLE_MS);
    const after = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as { diary?: unknown[] };
    expect(after.diary).toEqual(before.diary);
    expect((after.diary ?? []).length).toBe(1);
  });
});
