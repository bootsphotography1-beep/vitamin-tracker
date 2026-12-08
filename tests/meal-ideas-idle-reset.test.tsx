import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { MealIdeasSection } from "../src/components/MealIdeasSection";
import { useNutritionProfile } from "../src/components/reference/useNutritionProfile";
import { computeTotals } from "../src/lib/nutrition";
import {
  createSession,
  loadActiveSessionId,
  loadSessions,
  saveActiveSessionId,
  saveSessions,
  type MikeChatSession,
} from "../src/lib/mikeChatHistory";
import { MIKE_CHAT_IDLE_MS } from "../src/lib/mikeChatSession";

/* The recipe chat inside MealIdeasSection ends a session after 30 minutes of
 * inactivity: a brand-new empty session becomes active, and the old one stays
 * saved and openable from the drawer. askMike is stubbed so no network, no
 * Apple Intelligence and no recipe source is involved. */

const askMikeSpy = vi.fn();
vi.mock("../src/lib/mikeChat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/mikeChat")>();
  return { ...actual, askMike: (...args: unknown[]) => askMikeSpy(...args) };
});

const MIN = 60_000;
/** Local noon, before the founding-offer deadline. */
const START = new Date(2026, 11, 8, 12, 0, 0).getTime();
const OLD_ID = "chat-old";
/** A curated card the old thread carried, so a leaked context is visible. */
const OLD_RECIPE_ID = "crispy-lemon-garlic-tofu-broccoli-bowl";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Panel() {
  const { profile } = useNutritionProfile();
  return createElement(MealIdeasSection, { profile, getChatContext });
}

/** A fixed, dependency-free context: this suite is about the session, not the day. */
const getChatContext = () => ({
  foodNames: [] as string[],
  totals: computeTotals([], () => undefined).totals,
  targets: null,
  lowNutrients: [] as never[],
  dayContext: [] as string[],
});

function mount(node: ReturnType<typeof createElement>) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  return {
    host,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

function withProviders(node: ReturnType<typeof createElement>) {
  return createElement(
    AuthProvider,
    null,
    createElement(AppStateProvider, null, createElement(ReminderProvider, null, node)),
  );
}

/** Microtask-only flush: fake timers mean a real `setTimeout` never fires. */
async function settle(times = 10) {
  await act(async () => {
    for (let index = 0; index < times; index += 1) await Promise.resolve();
  });
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function seedSavedChat(updatedAt: number): MikeChatSession {
  const session = createSession();
  session.id = OLD_ID;
  session.title = "Old chat";
  session.createdAt = updatedAt;
  session.updatedAt = updatedAt;
  session.messages = [
    { id: "u1", role: "user", text: "Old question", lookingFor: "anything" },
    {
      id: "m1",
      role: "mike",
      text: "Old answer",
      lookingFor: "anything",
      suggestions: [{ kind: "curated", recipeId: OLD_RECIPE_ID }],
    },
  ];
  saveSessions([session]);
  saveActiveSessionId(session.id);
  return session;
}

function chat() {
  return document.querySelector<HTMLElement>('[data-testid="mike-chat-fullscreen"]')!;
}

function turns(role: "user" | "mike") {
  return Array.from(chat().querySelectorAll<HTMLElement>(`.mike-ask-msg--${role}`));
}

function typeInto(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Type into the composer (the resting one opens the full-screen chat) and send. */
async function send(host: HTMLElement, text: string) {
  const scope = document.querySelector('[data-testid="mike-chat-fullscreen"]')
    ?? host.querySelector('[data-testid="ask-mike-recipes"]');
  const input = scope!.querySelector<HTMLTextAreaElement>(".mike-ask-input")!;
  typeInto(input, text);
  const overlay = chat();
  await act(async () => {
    overlay.querySelector<HTMLButtonElement>(".mike-ask-submit")!.click();
    for (let index = 0; index < 10; index += 1) await Promise.resolve();
  });
}

function reply(text: string) {
  return {
    reply: text,
    suggestions: [],
    searchedOnline: false,
    thoughts: [],
    thinkingMs: 0,
  };
}

let mounted: ReturnType<typeof mount> | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(START));
  window.localStorage.clear();
  askMikeSpy.mockReset();
  askMikeSpy.mockImplementation(async () => reply("Fresh answer."));
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("MealIdeasSection · 30-minute idle reset", () => {
  it("keeps the active chat and its context at 29:59.999", async () => {
    seedSavedChat(START);
    mounted = mount(withProviders(createElement(Panel)));
    const host = mounted.host;

    await send(host, "Give me a dinner idea with tofu");
    expect(askMikeSpy).toHaveBeenCalledTimes(1);
    expect(askMikeSpy.mock.calls[0]![0].history).toHaveLength(2);
    expect(askMikeSpy.mock.calls[0]![0].previousRecipeIds).toContain(OLD_RECIPE_ID);
    expect(loadActiveSessionId()).toBe(OLD_ID);

    advance(MIKE_CHAT_IDLE_MS - 1);
    expect(turns("user").length).toBeGreaterThanOrEqual(2);
    expect(loadActiveSessionId()).toBe(OLD_ID);
  });

  it("starts a brand-new session at exactly 30:00.000 and keeps the old one saved", async () => {
    seedSavedChat(START);
    mounted = mount(withProviders(createElement(Panel)));
    const host = mounted.host;

    await send(host, "Give me a dinner idea with tofu");
    advance(MIKE_CHAT_IDLE_MS - 1);
    expect(loadActiveSessionId()).toBe(OLD_ID);

    advance(1);
    expect(loadActiveSessionId()).not.toBe(OLD_ID);
    expect(turns("user")).toHaveLength(0);
    expect(turns("mike")).toHaveLength(0);
    // Nothing was deleted: the old chat is still saved, message for message
    // (its two seeded turns plus the question and reply it answered).
    const saved = loadSessions();
    expect(saved.map((session) => session.id)).toContain(OLD_ID);
    expect(saved.find((session) => session.id === OLD_ID)!.messages).toHaveLength(4);
    expect(askMikeSpy).toHaveBeenCalledTimes(1);
  });

  it("resets on resume: mounting 31 minutes later", async () => {
    seedSavedChat(START);
    vi.setSystemTime(new Date(START + 31 * MIN));
    mounted = mount(withProviders(createElement(Panel)));

    expect(loadActiveSessionId()).not.toBe(OLD_ID);
    expect(mounted.host.querySelector('[data-testid="mike-chat-continue"]')).toBeNull();
    expect(loadSessions().map((session) => session.id)).toContain(OLD_ID);
  });

  it("resets on resume: the tab becomes visible again 31 minutes later", async () => {
    seedSavedChat(START);
    mounted = mount(withProviders(createElement(Panel)));
    expect(loadActiveSessionId()).toBe(OLD_ID);

    vi.setSystemTime(new Date(START + 31 * MIN));
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(loadActiveSessionId()).not.toBe(OLD_ID);
    expect(loadSessions().map((session) => session.id)).toContain(OLD_ID);
  });

  it("resets on resume: the window is focused again 31 minutes later", async () => {
    seedSavedChat(START);
    mounted = mount(withProviders(createElement(Panel)));

    vi.setSystemTime(new Date(START + 31 * MIN));
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(loadActiveSessionId()).not.toBe(OLD_ID);
    expect(loadSessions().map((session) => session.id)).toContain(OLD_ID);
  });

  it("sending after expiry passes no old message, card or previous recipe id", async () => {
    seedSavedChat(START);
    mounted = mount(withProviders(createElement(Panel)));
    const host = mounted.host;

    vi.setSystemTime(new Date(START + 31 * MIN));
    await send(host, "Give me a dinner idea with tofu");

    expect(askMikeSpy).toHaveBeenCalledTimes(1);
    const params = askMikeSpy.mock.calls[0]![0];
    expect(params.history).toEqual([]);
    expect(params.previousRecipeIds).toEqual([]);
    expect(params.previousSuggestions).toEqual([]);
    expect(params.previousLookingFor).toBeUndefined();
    // The question landed in a new session; the old one is untouched.
    expect(loadActiveSessionId()).not.toBe(OLD_ID);
    const saved = loadSessions();
    expect(saved.find((session) => session.id === OLD_ID)!.messages).toHaveLength(2);
    expect(saved.find((session) => session.id === loadActiveSessionId())!.messages).toHaveLength(2);
  });

  it("discards a reply that was still pending at the boundary", async () => {
    seedSavedChat(START);
    let release = (_value: ReturnType<typeof reply>) => {};
    const late = new Promise<ReturnType<typeof reply>>((resolve) => {
      release = resolve;
    });
    askMikeSpy.mockImplementation(() => late);

    mounted = mount(withProviders(createElement(Panel)));
    const host = mounted.host;
    await send(host, "Give me a dinner idea with tofu");
    expect(askMikeSpy).toHaveBeenCalledTimes(1);

    advance(MIKE_CHAT_IDLE_MS);
    expect(loadActiveSessionId()).not.toBe(OLD_ID);

    await act(async () => {
      release(reply("Late answer."));
      for (let index = 0; index < 10; index += 1) await Promise.resolve();
    });
    expect(chat().textContent).not.toContain("Late answer.");
    expect(turns("mike")).toHaveLength(0);
    // The pending reply never reached the old session either: it kept only the
    // two seeded turns and the question that was asked.
    expect(loadSessions().find((session) => session.id === OLD_ID)!.messages).toHaveLength(3);

    // The next question starts the new thread with no old context.
    askMikeSpy.mockImplementation(async () => reply("Second answer."));
    await send(host, "Something else for dinner");
    expect(askMikeSpy).toHaveBeenCalledTimes(2);
    expect(askMikeSpy.mock.calls[1]![0].history).toEqual([]);
    expect(chat().textContent).toContain("Second answer.");
    expect(chat().textContent).not.toContain("Late answer.");
  });

  it("a saved chat opened from the drawer stays readable, and sending from it starts a new thread", async () => {
    seedSavedChat(START);
    mounted = mount(withProviders(createElement(Panel)));
    const host = mounted.host;

    // The thread expires and the reset takes the active pointer away.
    advance(MIKE_CHAT_IDLE_MS);
    expect(loadActiveSessionId()).not.toBe(OLD_ID);

    // Open the history drawer and pick the old chat again.
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="mike-chat-history-toggle"]')!.click();
    });
    const row = document.querySelector<HTMLButtonElement>(`[data-testid="mike-chat-session-${OLD_ID}"]`);
    expect(row).not.toBeNull();
    act(() => row!.click());
    expect(loadActiveSessionId()).toBe(OLD_ID);
    expect(chat().textContent).toContain("Old question");

    // Reading it does not end it, even after another idle window.
    advance(MIKE_CHAT_IDLE_MS);
    expect(chat().textContent).toContain("Old question");

    // Sending from an expired chat still starts a brand-new thread.
    await send(host, "Give me a dinner idea with tofu");
    expect(askMikeSpy).toHaveBeenCalledTimes(1);
    expect(askMikeSpy.mock.calls[0]![0].history).toEqual([]);
    expect(loadActiveSessionId()).not.toBe(OLD_ID);
    expect(loadSessions().find((session) => session.id === OLD_ID)!.messages).toHaveLength(2);
  });
});
