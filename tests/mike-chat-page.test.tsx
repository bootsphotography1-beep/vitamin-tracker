import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AUTH_SESSION_KEY, writeStoredSession } from "../src/lib/supabaseAuth";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { MikeChatPage, portionText } from "../src/components/MikeChatPage";
import { RecommendationsScreen } from "../src/components/RecommendationsScreen";
import { addDays, getDayCutoffHour, todayKey } from "../src/lib/dates";
import * as nativeSpeech from "../src/lib/nativeSpeech";
import { createSession, saveSessions } from "../src/lib/mikeChatHistory";
import {
  appendMikeReply,
  appendUserLine,
  clearMikeNotesConversation,
  loadNotesStore,
  saveNotesStore,
} from "../src/lib/mikeNotes";
import { defaultState, loadState, STORAGE_KEY } from "../src/lib/storage";

import { afterEach as __logOnlyAfterEach, beforeEach as __logOnlyBeforeEach } from "vitest";
import { setMikeAnswersEnabled as __setMikeAnswers, setMikeRecipesEnabled as __setMikeRecipes } from "../src/lib/mikeFeatures";
import { setMealIdeasEnabled, setMikeMealPlanEnabled } from "../src/lib/mikeFeatures";

// Mike's AI answers and recipe ideas are switched off in the app (logging only,
// owner 2026-12-09). This suite covers that dormant capability, so it turns
// both on for its own tests and back off afterwards.
__logOnlyBeforeEach(() => { __setMikeAnswers(true); __setMikeRecipes(true); });
__logOnlyAfterEach(() => { __setMikeAnswers(false); __setMikeRecipes(false); });


const askMikeMock = vi.fn();
vi.mock("../src/lib/mikeChat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/mikeChat")>();
  return { ...actual, askMike: (...args: unknown[]) => askMikeMock(...args) };
});

it("shows the meal and time for dictation and logs to the edited destination", async () => {
  const stop = vi.fn().mockResolvedValue("I had a banana for dinner. What should I eat for breakfast?");
  const capture = vi.spyOn(nativeSpeech, "startSpeechCapture").mockResolvedValue({ stop, cancel: vi.fn() });
  try {
    const host = mount(withProviders(createElement(MikeChatPage)));
    const mic = host.querySelector('[data-testid="mc-mic"]');
    await act(async () => click(mic));
    await act(async () => click(mic));
    expect(stop).toHaveBeenCalledOnce();
    const mealPill = host.querySelector('[data-testid="mc-when"] [data-testid="ql-context-pill"]');
    expect(mealPill?.textContent).toContain("Dinner");
    click(mealPill);
    const sheet = document.querySelector('[data-testid="mc-when-sheet"]')!;
    click(sheet.querySelector('[data-meal="lunch"]'));
    click(sheet.querySelector('[aria-label="Previous day"]'));
    const time = sheet.querySelector('[data-testid="mc-when-time-input"]');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(time, "18:45");
      time!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    click(sheet.querySelector(".v7-when-done"));
    expect(mealPill?.textContent).toContain("Lunch");
    expect(host.querySelector('[data-testid="mc-when"] [data-testid="ql-time"]')?.textContent).toBe("Yesterday, 6:45 PM");
    pressEnter(activeInput(host));
    await flush(200);
    const [logged] = loadState().state.diary;
    expect(logged).toMatchObject({ meal: "lunch", date: addDays(todayKey(getDayCutoffHour()), -1) });
    expect(new Date(logged.addedAt).getHours()).toBe(18);
    expect(new Date(logged.addedAt).getMinutes()).toBe(45);
    expect(host.querySelector('[data-testid="mc-receipt"]')?.textContent).toContain("Logged to Lunch");
    expect(host.querySelector('[data-testid="mc-when"]')).toBeNull();
  } finally {
    capture.mockRestore();
  }
});

const REMOVED_STRINGS = ["Talk to Mike", "Chats (", "Continue chat", "Vitamin guide", "7-day vitamin check"];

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

function Probe() {
  const { state, dispatch } = useAppState();
  return createElement(
    "div",
    { "data-testid": "probe", "data-view": state.view, "data-signin-mode": state.signinMode, "data-portion": state.portion?.entryId ?? "" },
    createElement("button", {
      type: "button",
      "data-testid": "probe-ask",
      onClick: () => dispatch({ type: "openMikeChat", prompt: "How do I use a food scale?" }),
    }),
  );
}

function withProviders(...children: ReactNode[]) {
  return createElement(AuthProvider, null, createElement(AppStateProvider, null, ...children, createElement(Probe)));
}

const sleep = (ms: number) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

async function flush(ms = 40) {
  await act(async () => {
    await sleep(ms);
  });
}

function activeInput(host: HTMLElement) {
  return host.querySelector<HTMLTextAreaElement>('[data-testid="mc-input"]')!;
}

function setValue(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function pressEnter(el: HTMLElement) {
  act(() => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
}

function blur(el: HTMLElement) {
  act(() => {
    el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
}

function click(el: Element | null) {
  expect(el).not.toBeNull();
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}



async function logBreakfast(host: HTMLElement) {
  setValue(activeInput(host), "I had 2 scrambled eggs and a banana for breakfast");
  pressEnter(activeInput(host));
  await flush(60);
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  window.localStorage.clear();
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(defaultState()));
  // Talking to Mike needs an account; most tests here exercise the chat, so they run signed in (a local session).
  writeStoredSession({ accessToken: "local-test-session", refreshToken: "local-test-refresh", expiresAt: Date.now() + 86_400_000, user: { id: "user-test", email: "tester@example.com" } });
  askMikeMock.mockReset();
});

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted = undefined;
  vi.useRealTimers();
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  window.localStorage.clear();
  document.body.innerHTML = "";
});


const reply = (text: string) => ({ reply: text, suggestions: [], searchedOnline: false, usedAppleIntelligence: false, usedCloudAi: true, thoughts: [], thinkingMs: 5 });

async function send(host: HTMLElement, text: string, wait = 80) {
  setValue(activeInput(host), text);
  pressEnter(activeInput(host));
  await flush(wait);
}

describe("Mike notes", () => {
  it("opens a blank note with one writing area and dictation", () => {
    const host = mount(withProviders(createElement(MikeChatPage)));
    expect(host.querySelector('[data-testid="mc-empty"]')).not.toBeNull();
    expect(host.querySelectorAll("textarea")).toHaveLength(1);
    expect(host.querySelector('[data-testid="mc-mic"]')).not.toBeNull();
    expect(activeInput(host).getAttribute("placeholder")).toBe("Message Mike");
    expect(host.querySelector('[data-testid="mc-history-btn"]')).toBeNull();
    // A notes page (owner, 2026-12-09): no type bar and no send button; return files the line.
    expect(host.querySelector('[data-testid="mc-send"]')).toBeNull();
    expect(host.querySelector(".mc-composer")).toBeNull();
    expect(host.querySelector('[data-testid="note-day-strip"]')).toBeNull();
  });

  it("is what the Mike tab renders", () => {
    const host = mount(withProviders(createElement(RecommendationsScreen)));
    expect(host.querySelector('[data-testid="mike-chat-page"]')).not.toBeNull();
    // The weekly meal-plan tab stays hidden even with recipes back on.
    expect(host.querySelector('[data-testid="eat-better-mode-tabs"]')).toBeNull();
  });

  it("logs a food message as a one-line receipt, and Undo takes it back", async () => {
    const host = mount(withProviders(createElement(MikeChatPage)));
    await send(host, "I had 2 scrambled eggs and a banana for breakfast");
    expect(loadState().state.diary).toHaveLength(2);
    expect(host.querySelectorAll('[data-testid="mc-user-message"]')).toHaveLength(1);
    const receipt = host.querySelector('[data-testid="mc-receipt"]')!;
    expect(receipt.textContent).toContain("Logged to Breakfast");
    expect(receipt.textContent).toMatch(/\d+ kcal/);
    expect(askMikeMock).not.toHaveBeenCalled();
    click(host.querySelector('[data-testid="mc-receipt-undo"]'));
    await flush();
    expect(loadState().state.diary).toHaveLength(0);
    expect(host.querySelector('[data-testid="mc-receipt"]')).toBeNull();
  });

  it("answers chat about the conversation instead of logging food (\"that wasn't a question tho\")", async () => {
    askMikeMock.mockResolvedValue(reply("Got it, that was a comment, not a question."));
    const host = mount(withProviders(createElement(MikeChatPage)));
    await send(host, "that wasn't a question tho", 200);
    expect(loadState().state.diary).toHaveLength(0);
    expect(askMikeMock).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="mc-receipt"]')).toBeNull();
  });

  it("asks Mike with today's context and shows his reply as plain text", async () => {
    askMikeMock.mockResolvedValue(reply("Try Greek yogurt with berries."));
    const host = mount(withProviders(createElement(MikeChatPage)));
    await send(host, "I'm hungry, what should I eat?", 600);
    expect(askMikeMock).toHaveBeenCalledTimes(1);
    const params = askMikeMock.mock.calls[0][0];
    expect(params.prompt).toBe("I'm hungry, what should I eat?");
    expect(params.context).toBeTruthy();
    // With no profile set, Mike still knows the calories left: the same
    // 2,000 kcal general reference that Today shows.
    expect(params.context.targets?.energy).toBe(2000);
    const mike = host.querySelector('[data-testid="mc-mike-message"]')!;
    expect(mike.textContent).toContain("Try Greek yogurt with berries.");
    expect(mike.querySelector(".mc-user-bubble")).toBeNull();
  });

  it("Clear note clears the writing area and keeps the logged food", async () => {
    const host = mount(withProviders(createElement(MikeChatPage)));
    await send(host, "I had 2 scrambled eggs and a banana for breakfast");
    click(host.querySelector('[data-testid="mc-new-chat"]'));
    await flush();
    expect(host.querySelectorAll('[data-testid="mc-user-message"]')).toHaveLength(0);
    expect(host.querySelector('[data-testid="mc-empty"]')).not.toBeNull();
    expect(loadState().state.diary).toHaveLength(2);
    expect(loadNotesStore().days[todayKey()]).toBeUndefined();
  });

  it("replaces the latest reply and its cards while retaining context for a follow-up", async () => {
    askMikeMock.mockResolvedValueOnce({
      ...reply("First answer."),
      suggestions: [{
        kind: "online", id: "first-card", title: "Salmon bowl", image: "", category: "Dinner",
        ingredients: ["Salmon", "Rice"], steps: [], sourceUrl: "https://recipes.example/salmon",
        sourceName: "Test recipes", nutritionBasis: "published", estimatedCalories: 990,
      }],
    }).mockResolvedValueOnce(reply("Second answer."));
    const host = mount(withProviders(createElement(MikeChatPage)));
    await send(host, "Give me a 1k cal meal");
    expect(host.querySelector('[data-testid="mc-recipe-first-card"]')).not.toBeNull();
    await send(host, "How many calories do I have left?");
    expect(host.querySelectorAll('[data-testid="mc-mike-message"]')).toHaveLength(1);
    expect(host.querySelector('[data-testid="mc-mike-message"]')?.textContent).toBe("Second answer.");
    expect(host.querySelector('[data-testid="mc-recipe-first-card"]')).toBeNull();
    expect(host.querySelectorAll('[data-testid="mc-user-message"]')).toHaveLength(1);
    expect(askMikeMock.mock.calls[1][0].history).toContainEqual({ role: "mike", text: "First answer." });
  });

  it("hides saved meal ideas and the plan tab while keeping Ask Mike and saved cards", () => {
    const date = todayKey(getDayCutoffHour());
    const store = loadNotesStore();
    const line = appendUserLine(store, date, "What should I make for dinner?");
    appendMikeReply(store, date, "Here’s an option.", { replyToId: line.id, suggestions: [{
      kind: "online", id: "saved-card", title: "Salmon bowl", ingredients: ["Salmon", "Rice"], steps: [],
      sourceUrl: "https://recipes.example/salmon", sourceName: "Test recipes",
      nutritionBasis: "published", estimatedCalories: 500,
    }] });
    saveNotesStore(store);
    setMikeMealPlanEnabled(true);
    try {
      const on = mount(withProviders(createElement(RecommendationsScreen)));
      expect(on.querySelector('[data-testid="mc-recipe-saved-card"]')).not.toBeNull();
      expect(on.querySelector('[data-testid="eat-better-tab-plan"]')).not.toBeNull();

      setMealIdeasEnabled(false);
      const off = mount(withProviders(createElement(RecommendationsScreen)));
      expect(off.querySelector('[data-testid="mc-recipe-saved-card"]')).toBeNull();
      expect(off.querySelector('[role="tablist"], [role="tabpanel"]')).toBeNull();
      expect(off.querySelector('[data-testid="mc-input"]')).not.toBeNull();
      expect(off.textContent).toContain("Here’s an option.");
      expect(loadNotesStore().days[date].latestRecipes?.cards[0]).toMatchObject({ id: "saved-card" });
    } finally {
      setMikeMealPlanEnabled(false);
    }
  });

  it("keeps the chat when the page is opened again", async () => {
    const host = mount(withProviders(createElement(MikeChatPage)));
    await send(host, "I had 2 scrambled eggs and a banana for breakfast");
    const again = mount(withProviders(createElement(MikeChatPage)));
    expect(again.querySelector('[data-testid="mc-receipt"]')).not.toBeNull();
    expect(host).not.toBe(again);
  });

  it("answers a question handed over from elsewhere", async () => {
    askMikeMock.mockResolvedValue(reply("Put the bowl on the scale and press tare."));
    const host = mount(withProviders(createElement(MikeChatPage)));
    click(host.querySelector('[data-testid="probe-ask"]'));
    await flush(400);
    expect(host.querySelector('[data-testid="mc-user-message"]')?.textContent).toBe("How do I use a food scale?");
  });

  it("keeps its stylesheet free of rule-token borders", () => {
    const css = readFileSync(resolve(process.cwd(), "src/styles/mike-chat.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).not.toMatch(/--mike-rule/);
    // The dock steps aside while the keyboard is up on the Mike tab.
    expect(css).toMatch(/html\.kb-open \.phone-shell\[data-route="recommendations"\] \.phone-bottom/);
  });
});

describe("Mike chat · signed out (owner, 2026-12-07: guests get AI Mike)", () => {
  beforeEach(() => {
    window.localStorage.removeItem(AUTH_SESSION_KEY);
  });

  it("gives signed-out people the full chat, with no sign-up wall", async () => {
    askMikeMock.mockResolvedValue(reply("Keep it light tonight: a small yogurt."));
    const host = mount(withProviders(createElement(MikeChatPage)));
    await flush();
    expect(host.querySelector('[data-testid="mike-guest-signup"]')).toBeNull();
    expect(host.querySelector('[data-testid="mc-input"]')).not.toBeNull();
    await send(host, "I'm hungry", 600);
    expect(askMikeMock).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="mc-mike-message"]')?.textContent).toContain("Keep it light tonight");
  });
});

describe("receipt portions", () => {
  it("never repeats the count ('1 1 slice')", () => {
    expect(portionText(1, "1 slice (43 g)")).toBe("1 slice (43 g)");
    expect(portionText(2, "1 slice (43 g)")).toBe("2 slice (43 g)");
    expect(portionText(2, "large egg")).toBe("2 large egg");
    expect(portionText(100, "g")).toBe("100 g");
  });
});
