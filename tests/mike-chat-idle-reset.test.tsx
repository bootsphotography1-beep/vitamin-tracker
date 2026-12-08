/**
 * Mike chat resets after 30 minutes of inactivity.
 *
 * At exactly 30:00.000 (inclusive) the active thread ends; the next message
 * starts a brand-new empty thread that passes NO old messages and NO recipe
 * cards as context, and a reply still in flight from before the reset is
 * discarded. Diary entries, day notes and saved history are never deleted.
 */
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { writeStoredSession } from "../src/lib/supabaseAuth";
import { AppStateProvider } from "../src/state/AppStateContext";
import { MikeChatPage } from "../src/components/MikeChatPage";
import { todayKey } from "../src/lib/dates";
import { MIKE_CHAT_IDLE_MS } from "../src/lib/mikeChatSession";
import { getDayNote, loadNotesStore } from "../src/lib/mikeNotes";
import { defaultState, loadState, STORAGE_KEY } from "../src/lib/storage";

const askMikeMock = vi.fn();
vi.mock("../src/lib/mikeChat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/mikeChat")>();
  return { ...actual, askMike: (...args: unknown[]) => askMikeMock(...args) };
});

const MIN = 60_000;
/** 10:00 local on 8 Dec 2026: inside the founding-offer window, so Ask Mike is not gated. */
const START = new Date(2026, 11, 8, 10, 0, 0).getTime();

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
  return createElement(AuthProvider, null, createElement(AppStateProvider, null, ...children));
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

function click(el: Element | null) {
  expect(el).not.toBeNull();
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

/** Runs due timers and flushes promises without moving the clock. */
async function settle(rounds = 8) {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
      await Promise.resolve();
    });
  }
}

/** Moves the fake clock forward, firing whatever is due on the way. */
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await settle(2);
}

async function send(host: HTMLElement, text: string) {
  setValue(activeInput(host), text);
  pressEnter(activeInput(host));
  await settle();
}

function setDocumentHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
}

const reply = (text: string) => ({
  reply: text,
  suggestions: [],
  searchedOnline: false,
  usedAppleIntelligence: false,
  usedCloudAi: true,
  thoughts: [],
  thinkingMs: 5,
});

const CARD = {
  kind: "ai" as const,
  id: "greek-yogurt-bowl",
  title: "Greek yogurt bowl",
  prepMinutes: 5,
  ingredients: ["Greek yogurt", "berries"],
  steps: ["Spoon the yogurt into a bowl", "Top with berries"],
  sourceName: "Apple Intelligence" as const,
};

const replyWithCard = (text: string) => ({ ...reply(text), suggestions: [CARD] });

function earlierSection(host: HTMLElement) {
  return host.querySelector('[data-testid="mc-earlier"]');
}

/** Deliberate access: History > Today, earlier. */
function openEarlier(host: HTMLElement) {
  click(host.querySelector('[data-testid="mc-history-btn"]'));
  click(host.querySelector('[data-testid="mc-history-earlier"]'));
  return earlierSection(host)!;
}

/** What a returning person sees: no old message or card on screen. */
function expectFreshScreen(host: HTMLElement) {
  expect(earlierSection(host)).toBeNull();
  expect(host.querySelectorAll('[data-testid="mc-user-message"]')).toHaveLength(0);
  expect(host.querySelectorAll('[data-testid="mc-mike-message"]')).toHaveLength(0);
  expect(host.querySelectorAll(".mc-cards")).toHaveLength(0);
  expect(host.querySelector('[data-testid="mc-new-chat-divider"]')).toBeNull();
  expect(host.querySelector('[data-testid="mc-empty"]')).not.toBeNull();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  window.localStorage.clear();
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(defaultState()));
  writeStoredSession({
    accessToken: "local-test-session",
    refreshToken: "local-test-refresh",
    expiresAt: Date.now() + 86_400_000,
    user: { id: "user-test", email: "tester@example.com" },
  });
  askMikeMock.mockReset();
  askMikeMock.mockResolvedValue(reply("Mike's answer."));
});

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted = undefined;
  vi.useRealTimers();
  delete (document as unknown as { hidden?: unknown }).hidden;
  window.localStorage.clear();
  document.body.innerHTML = "";
});

describe("Mike chat idle reset (30 minutes)", () => {
  it("keeps the thread alive one millisecond before the boundary and still passes its history", async () => {
    askMikeMock.mockResolvedValueOnce(reply("Greek yogurt with berries."));
    const host = mount(withProviders(createElement(MikeChatPage)));
    await send(host, "What should I eat?");
    expect(askMikeMock).toHaveBeenCalledTimes(1);

    // 29:59.999 after the last message: still the same thread.
    await advance(MIKE_CHAT_IDLE_MS - 1);
    expect(earlierSection(host)).toBeNull();
    expect(host.querySelectorAll('[data-testid="mc-user-message"]')).toHaveLength(1);

    await send(host, "And for dinner?");
    expect(askMikeMock).toHaveBeenCalledTimes(2);
    const params = askMikeMock.mock.calls[1]![0];
    expect(params.history).toEqual([
      { role: "user", text: "What should I eat?" },
      { role: "mike", text: "Greek yogurt with berries." },
    ]);
    // Nothing moved to the finished conversation: it is still one live thread.
    expect(earlierSection(host)).toBeNull();
  });

  it("ends the thread at exactly 30:00 on an open page and shows a fresh conversation", async () => {
    askMikeMock.mockResolvedValueOnce(reply("Greek yogurt with berries."));
    const host = mount(withProviders(createElement(MikeChatPage)));
    await send(host, "What should I eat?");
    await advance(2_000);
    expect(host.querySelectorAll('[data-testid="mc-mike-message"]')).toHaveLength(1);
    expect(earlierSection(host)).toBeNull();

    await advance(MIKE_CHAT_IDLE_MS);

    // Nothing of the old conversation is on screen; the intro is back.
    expectFreshScreen(host);
    expect(host.textContent).not.toContain("Greek yogurt with berries.");

    click(host.querySelector('[data-testid="mc-history-btn"]'));
    const previews = [...host.querySelectorAll(".mc-history-preview")].map((row) => row.textContent);
    expect(previews.slice(0, 2)).toEqual(["New chat", "What should I eat?"]);
    click(host.querySelector('[data-testid="mc-history-earlier"]'));
    const earlier = earlierSection(host)!;
    expect(earlier).not.toBeNull();
    expect(earlier.getAttribute("aria-label")).toBe("Earlier conversation");
    expect(earlier.querySelectorAll('[data-testid="mc-user-message"]')).toHaveLength(1);
    expect(earlier.querySelector('[data-testid="mc-mike-message"]')?.textContent).toContain("Greek yogurt with berries.");
    // It can be hidden again.
    click(host.querySelector('[data-testid="mc-earlier-hide"]'));
    expectFreshScreen(host);
  });

  it("resets when the page is reopened (visibilitychange) after 31 minutes", async () => {
    askMikeMock.mockResolvedValueOnce(reply("Greek yogurt with berries."));
    const host = mount(withProviders(createElement(MikeChatPage)));
    await send(host, "What should I eat?");
    await advance(2_000);

    // Reopen without letting the boundary timer run: the resume path must do it.
    vi.setSystemTime(START + 31 * MIN);
    setDocumentHidden(false);
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await settle();

    expectFreshScreen(host);
    expect(openEarlier(host).querySelectorAll('[data-testid="mc-user-message"]')).toHaveLength(1);
  });

  it("passes no old messages and no old recipe cards to the next send", async () => {
    askMikeMock.mockResolvedValueOnce(replyWithCard("Here is one idea."));
    const host = mount(withProviders(createElement(MikeChatPage)));
    await send(host, "What should I eat?");
    await advance(2_000);
    // Baseline: the old thread shows a recipe card.
    expect(host.querySelectorAll(".mc-cards")).toHaveLength(1);

    vi.setSystemTime(START + 31 * MIN);
    await send(host, "What about breakfast?");
    expect(askMikeMock).toHaveBeenCalledTimes(2);
    const params = askMikeMock.mock.calls[1]![0];
    expect(params.history).toEqual([]);
    expect(params.previousSuggestions).toEqual([]);
    expect(params.previousRecipeIds).toEqual([]);

    await advance(2_000);
    // The old thread's cards and messages are not on screen any more; only the
    // new thread's own question shows.
    expect(host.querySelectorAll(".mc-cards")).toHaveLength(0);
    expect(earlierSection(host)).toBeNull();
    expect(host.textContent).not.toContain("Here is one idea.");
    expect(host.querySelectorAll('[data-testid="mc-user-message"]')).toHaveLength(1);
    expect(openEarlier(host).querySelectorAll('[data-testid="mc-mike-message"]')).toHaveLength(1);
    expect(host.querySelector('[data-testid="mc-empty"]')).toBeNull();
  });

  it("discards a reply that was still in flight when the boundary hit", async () => {
    let releaseStale: (value: unknown) => void = () => {};
    const stale = new Promise((resolveStale) => { releaseStale = resolveStale; });
    askMikeMock.mockImplementationOnce(() => stale);
    askMikeMock.mockResolvedValue(reply("Fresh answer."));
    const host = mount(withProviders(createElement(MikeChatPage)));

    await send(host, "What should I eat?");
    expect(askMikeMock).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="mc-thinking"]')).not.toBeNull();

    // The idle boundary arrives while Mike is still answering.
    await advance(MIKE_CHAT_IDLE_MS);
    expect(host.querySelector('[data-testid="mc-thinking"]')).toBeNull();

    await act(async () => {
      releaseStale(reply("Stale answer."));
      await Promise.resolve();
    });
    await settle();

    // Nothing from the finished thread leaked into the new one.
    expect(host.textContent).not.toContain("Stale answer.");
    expect(host.querySelectorAll('[data-testid="mc-mike-message"]')).toHaveLength(0);
    expect(getDayNote(loadNotesStore(), todayKey()).entries).toHaveLength(1);

    // The composer is usable straight away and the new thread is clean.
    await send(host, "New question?");
    expect(askMikeMock).toHaveBeenCalledTimes(2);
    expect(askMikeMock.mock.calls[1]![0].history).toEqual([]);
    await advance(2_000);
    expect(host.querySelector('[data-testid="mc-mike-message"]')?.textContent).toContain("Fresh answer.");
    expect(host.textContent).not.toContain("Stale answer.");
    expect(openEarlier(host).querySelectorAll('[data-testid="mc-user-message"]')).toHaveLength(1);
  });

  it("never deletes diary entries, day notes or saved history", async () => {
    const host = mount(withProviders(createElement(MikeChatPage)));
    await send(host, "I had 2 scrambled eggs and a banana for breakfast");
    await advance(500);
    expect(loadState().state.diary).toHaveLength(2);
    const before = getDayNote(loadNotesStore(), todayKey()).entries.length;
    expect(before).toBeGreaterThan(0);

    await advance(MIKE_CHAT_IDLE_MS);

    // Food stays logged and the note is intact: only the thread ended.
    expect(loadState().state.diary).toHaveLength(2);
    expect(getDayNote(loadNotesStore(), todayKey()).entries).toHaveLength(before);
    expectFreshScreen(host);

    // Saved history still lists the conversation and opens it on request.
    click(host.querySelector('[data-testid="mc-history-btn"]'));
    const today = host.querySelector(".mc-history-row.is-current")!;
    expect(today.textContent).toContain("New chat");
    expect(host.querySelector('[data-testid="mc-history-earlier"]')?.textContent).toContain("I had 2 scrambled eggs");
    click(host.querySelector('[data-testid="mc-history-earlier"]'));
    const earlier = earlierSection(host)!;
    expect(earlier.querySelectorAll('[data-testid="mc-user-message"]')).toHaveLength(1);
    expect(earlier.querySelector('[data-testid="mc-receipt"]')?.textContent).toContain("Logged to Breakfast");
  });

  it("resets at exactly 30:00.000 after the last message even when the reply was slow", async () => {
    askMikeMock.mockImplementationOnce(() => new Promise((resolve) => {
      setTimeout(() => resolve(reply("Slow answer.")), 8_000);
    }));
    const host = mount(withProviders(createElement(MikeChatPage)));
    await send(host, "What should I eat?");
    await advance(8_000); // the reply lands: it is now the last message
    await advance(1_000); // let it finish streaming in
    expect(host.textContent).toContain("Slow answer.");
    const entries = getDayNote(loadNotesStore(), todayKey()).entries;
    const repliedAt = entries[entries.length - 1]!.createdAt;

    await advance(repliedAt + MIKE_CHAT_IDLE_MS - 1 - Date.now());
    expect(host.textContent).toContain("Slow answer.");
    await advance(1); // exactly 30:00.000 after the reply
    expectFreshScreen(host);
  });

  it("keeps a re-armed timer on the real clock after an unrelated commit", async () => {
    const host = mount(withProviders(createElement(MikeChatPage)));
    await send(host, "I had a banana for breakfast");
    await advance(500);
    await advance(10 * MIN); // time passes with no re-render
    // Undo the logged food: this commits the note and re-arms the timer.
    const undo = host.querySelector('[data-testid="mc-undo"]');
    if (undo) click(undo);
    const lastAt = Math.max(...getDayNote(loadNotesStore(), todayKey()).entries.map((entry) => entry.createdAt));
    await advance(lastAt + MIKE_CHAT_IDLE_MS - Date.now());
    expectFreshScreen(host);
  });

  it("does not treat an old question from before the reset as the question the new first line answers", async () => {
    askMikeMock.mockResolvedValueOnce(reply("Anything else I can help with?"));
    const host = mount(withProviders(createElement(MikeChatPage)));
    await send(host, "What should I eat?");
    await advance(2_000);

    vi.setSystemTime(START + 31 * MIN);
    await send(host, "banana");
    await advance(500);
    // The old question is not the new thread's context, so the bare word is not
    // sent to Mike as an answer to it.
    expect(askMikeMock).toHaveBeenCalledTimes(1);
  });

  it("hides the earlier conversation again when a message is sent", async () => {
    const host = mount(withProviders(createElement(MikeChatPage)));
    await send(host, "What should I eat?");
    await advance(2_000);
    await advance(MIKE_CHAT_IDLE_MS);
    await send(host, "Second question?");
    await advance(2_000);
    openEarlier(host);
    expect(earlierSection(host)).not.toBeNull();

    await send(host, "Third question?");
    await advance(2_000);
    expect(earlierSection(host)).toBeNull();
  });
});
