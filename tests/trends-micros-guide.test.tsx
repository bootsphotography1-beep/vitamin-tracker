// Moved out of mike-notes-ui.test.tsx when the notes page became the Round 14 chat.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AUTH_SESSION_KEY, writeStoredSession } from "../src/lib/supabaseAuth";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { NutrientsScreen } from "../src/components/NutrientsScreen";
import { addDays, todayKey } from "../src/lib/dates";
import { createSession, saveSessions } from "../src/lib/mikeChatHistory";
import {
  appendMikeReply,
  appendUserLine,
  clearMikeNotesConversation,
  emptyStore,
  formatNoteDateStamp,
  loadNotesStore,
  saveNotesStore,
} from "../src/lib/mikeNotes";
import { defaultState, loadState, STORAGE_KEY } from "../src/lib/storage";

const askMikeMock = vi.fn();
vi.mock("../src/lib/mikeChat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/mikeChat")>();
  return { ...actual, askMike: (...args: unknown[]) => askMikeMock(...args) };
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
  return host.querySelector<HTMLTextAreaElement>('[data-testid="note-active-line"] textarea')!;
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

describe("Trends · Vitamin guide and 7-day vitamin check", () => {
  it("sit inside the Micros detail page, unchanged", async () => {
    const host = mount(withProviders(createElement(NutrientsScreen)));
    // The unified Charts page has no tabs; the guide and the check moved into
    // the Micros detail page.
    expect(host.querySelector('[data-testid="stats-mode-tabs"]')).toBeNull();
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="charts-card-micros"]')!.click());
    act(() => document.body.querySelector<HTMLButtonElement>('[data-testid="charts-card-micros-details"]')!.click());
    await flush();
    const page = document.body.querySelector<HTMLElement>('[data-testid="micros-detail-page"]')!;
    expect(page).not.toBeNull();
    const guide = buttonByText(page, "Vitamin guide")!;
    const check = page.querySelector('[data-testid="weekly-supplement-progress"]')!;
    expect(guide).not.toBeNull();
    expect(check).not.toBeNull();
    expect(check.textContent).toContain("7-day vitamin check");
    expect(check.textContent).toMatch(/\d of \d+ days logged/);
    // Both come after the nutrients list.
    const table = page.querySelector('[data-testid="nutrient-table"]')!;
    expect(table.compareDocumentPosition(guide) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(table.compareDocumentPosition(check) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(guide.compareDocumentPosition(check) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    click(guide);
    expect(host.querySelector('[data-testid="probe"]')?.getAttribute("data-view")).toBe("education");
  });
});

