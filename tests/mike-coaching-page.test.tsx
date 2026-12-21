import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { AUTH_SESSION_KEY, writeStoredSession } from "../src/lib/supabaseAuth";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { MikeChatPage } from "../src/components/MikeChatPage";
import { defaultState, loadState, STORAGE_KEY } from "../src/lib/storage";

import { afterEach as __logOnlyAfterEach, beforeEach as __logOnlyBeforeEach } from "vitest";
import { setMikeAnswersEnabled as __setMikeAnswers, setMikeRecipesEnabled as __setMikeRecipes } from "../src/lib/mikeFeatures";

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
  return createElement(AuthProvider, null, createElement(PremiumProvider, null, createElement(AppStateProvider, null, ...children, createElement(Probe))));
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

function buttonByText(scope: ParentNode, text: string) {
  return Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.trim() === text) ?? null;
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
  writeStoredSession({ accessToken: "local-test-session", refreshToken: "local-test-refresh", expiresAt: Date.now() + 86_400_000, user: { id: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", email: "tester@example.com" } });
  // Ask Mike is Premium-only (Fin, 2026-12-20): give this signed-in tester a grandfathered mike_pro row.
  localStorage.setItem("mike:entitlements:v1", JSON.stringify({ userId: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", rows: [{ entitlement_id: "mike_pro", status: "active", source: "grandfathered", expires_at: null }], fetchedAt: Date.now() }));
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


describe("Mike chat · coaching by default and explicit diary side effects", () => {
  it("sends coaching talk to Mike and writes nothing to the diary", async () => {
    askMikeMock.mockResolvedValue(reply("That is common. Does it happen most days?"));
    const host = mount(withProviders(createElement(MikeChatPage)));
    for (const line of [
      "I keep skipping lunch when work gets busy",
      "should I just skip dinner?",
      "I have to go straight to work.",
      "I just want to talk about something",
    ]) {
      await send(host, line, 120);
    }
    expect(askMikeMock).toHaveBeenCalledTimes(4);
    expect(loadState().state.diary).toHaveLength(0);
    expect(host.querySelector('[data-testid="mc-receipt"]')).toBeNull();
  });

  it("sends a stated allergy and loose meal words to Mike, with no portion question and no diary write", async () => {
    askMikeMock.mockResolvedValue(reply("Thanks for telling me."));
    const host = mount(withProviders(createElement(MikeChatPage)));
    for (const line of ["I'm allergic to eggs", "Do I need to eat breakfast?", "no idea", "because I feel fat"]) {
      await send(host, line, 120);
    }
    expect(askMikeMock).toHaveBeenCalledTimes(4);
    expect(askMikeMock.mock.calls.map(([params]) => (params as { prompt: string }).prompt)).toEqual([
      "I'm allergic to eggs", "Do I need to eat breakfast?", "no idea", "because I feel fat",
    ]);
    // The allergy statement reaches later turns through the open thread's history.
    const later = askMikeMock.mock.calls[3][0] as { history: Array<{ role: string; text: string }> };
    expect(later.history.some((turn) => turn.role === "user" && /allergic to eggs/.test(turn.text))).toBe(true);
    expect(host.textContent).not.toMatch(/How many I/i);
    expect(loadState().state.diary).toHaveLength(0);
    expect(host.querySelector('[data-testid="mc-receipt"]')).toBeNull();
  });

  it("never logs negation, hypotheticals or intentions as food", async () => {
    askMikeMock.mockResolvedValue(reply("Got it."));
    const host = mount(withProviders(createElement(MikeChatPage)));
    for (const line of ["I didn’t eat two eggs", "I could pack two eggs", "I’m trying to eat more eggs and toast"]) {
      await send(host, line, 120);
    }
    expect(askMikeMock).toHaveBeenCalledTimes(3);
    expect(loadState().state.diary).toHaveLength(0);
    expect(host.querySelector('[data-testid="mc-receipt"]')).toBeNull();
  });

  it("keeps a short answer to Mike's coaching question in the conversation, then still logs explicit food", async () => {
    askMikeMock
      .mockResolvedValueOnce(reply("That is common. When do you usually get hungry?"))
      .mockResolvedValue(reply("Mornings, got it. Does that happen before work?"));
    const host = mount(withProviders(createElement(MikeChatPage)));
    await send(host, "I keep skipping lunch when work gets busy", 150);
    await send(host, "Mornings.", 150);
    expect(askMikeMock).toHaveBeenCalledTimes(2);
    expect(loadState().state.diary).toHaveLength(0);
    // Mike's own question is part of the history the next answer sees.
    const history = askMikeMock.mock.calls[1][0].history as Array<{ role: string; text: string }>;
    expect(history.at(-1)).toMatchObject({ role: "mike", text: expect.stringContaining("When do you usually get hungry?") });
    await send(host, "Yes", 150);
    expect(askMikeMock).toHaveBeenCalledTimes(3);
    expect(loadState().state.diary).toHaveLength(0);
    await send(host, "log two eggs", 200);
    expect(askMikeMock).toHaveBeenCalledTimes(3);
    expect(loadState().state.diary.length).toBeGreaterThan(0);
    expect(host.querySelector('[data-testid="mc-receipt"]')?.textContent).toContain("Logged to");
  });

  it("still logs an explicit food report", async () => {
    const host = mount(withProviders(createElement(MikeChatPage)));
    await send(host, "I had two eggs", 200);
    expect(loadState().state.diary.length).toBeGreaterThan(0);
    expect(askMikeMock).not.toHaveBeenCalled();
  });
});
