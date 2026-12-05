import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AUTH_SESSION_KEY, writeStoredSession } from "../src/lib/supabaseAuth";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { MikeNotesPage } from "../src/components/MikeNotesPage";
import { NutrientsScreen } from "../src/components/NutrientsScreen";
import { RecommendationsScreen } from "../src/components/RecommendationsScreen";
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

describe("Mike notes page · empty day", () => {
  it("shows the strip, date stamp, caret, placeholder and mic, with no chat UI", () => {
    const host = mount(withProviders(createElement(MikeNotesPage)));
    const today = todayKey();
    const chips = host.querySelectorAll<HTMLButtonElement>('[data-testid="note-day-strip"] button');
    expect(chips).toHaveLength(7);
    expect(chips[6].dataset.testid).toBe(`note-day-${today}`);
    expect(chips[6].getAttribute("aria-pressed")).toBe("true");
    expect(chips[0].dataset.testid).toBe(`note-day-${addDays(today, -6)}`);
    expect(Array.from(chips).every((chip) => chip.dataset.hasNote === "false")).toBe(true);

    expect(host.querySelector('[data-testid="note-date-stamp"]')?.textContent).toBe(formatNoteDateStamp(today));
    expect(activeInput(host).placeholder).toBe("Type what you ate, or ask Mike anything");
    expect(host.querySelector(".mike-note-caret")).not.toBeNull();
    expect(host.querySelector('[data-testid="note-mic"]')).not.toBeNull();

    for (const text of REMOVED_STRINGS) expect(host.textContent).not.toContain(text);
    expect(host.querySelector(".card, [class*='bubble'], .mike-ask-input, [data-testid='meal-ideas-section']")).toBeNull();
    expect(host.querySelector('[data-testid="note-logged"]')).toBeNull();
  });

  it("is what the Mike tab renders, without the old chat or the guides", () => {
    const host = mount(withProviders(createElement(RecommendationsScreen)));
    expect(host.querySelector('[data-testid="mike-notes-page"]')).not.toBeNull();
    for (const text of REMOVED_STRINGS) expect(host.textContent).not.toContain(text);
    expect(host.querySelector('[data-testid="weekly-supplement-progress"]')).toBeNull();
  });

  it("keeps its stylesheet free of rules and separator borders", () => {
    const css = readFileSync(resolve(process.cwd(), "src/styles/mike-notes.css"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).not.toContain("--mike-rule");
    expect(css).not.toMatch(/border(?:-(?:top|bottom|left|right))?\s*:\s*1px/);
    expect(css).not.toMatch(/outline\s*:\s*1px/);
  });
});

describe("Mike notes page · days", () => {
  it("opens an earlier day, marks days that have notes, and returns to today", () => {
    const today = todayKey();
    const earlier = addDays(today, -2);
    const store = emptyStore();
    store.migratedChatHistory = true;
    const line = appendUserLine(store, earlier, "oatmeal with blueberries and a coffee");
    appendMikeReply(store, earlier, "Few foods have much of it.", { replyToId: line.id });
    saveNotesStore(store);

    const host = mount(withProviders(createElement(MikeNotesPage)));
    expect(host.querySelector(`[data-testid="note-day-${earlier}"]`)?.getAttribute("data-has-note")).toBe("true");
    expect(host.querySelector(`[data-testid="note-day-${today}"]`)?.getAttribute("data-has-note")).toBe("false");
    expect(host.textContent).not.toContain("oatmeal with blueberries");

    click(host.querySelector(`[data-testid="note-day-${earlier}"]`));
    expect(host.querySelector('[data-testid="note-date-stamp"]')?.textContent).toBe(formatNoteDateStamp(earlier));
    expect(host.querySelector(`[data-testid="note-day-${earlier}"]`)?.getAttribute("aria-pressed")).toBe("true");
    const lines = Array.from(host.querySelectorAll<HTMLTextAreaElement>('[data-testid="note-user-line"] textarea'));
    expect(lines.map((el) => el.value)).toEqual(["oatmeal with blueberries and a coffee"]);
    expect(host.querySelector('[data-testid="note-mike-reply"]')?.textContent).toContain("Few foods have much of it.");

    click(host.querySelector(`[data-testid="note-day-${today}"]`));
    expect(host.querySelector('[data-testid="note-date-stamp"]')?.textContent).toBe(formatNoteDateStamp(today));
    expect(host.querySelector('[data-testid="note-user-line"]')).toBeNull();
  });

  it("brings legacy chat sessions in as lines on the day they happened", () => {
    const session = createSession();
    session.messages.push(
      { id: "u1", role: "user", text: "why is vitamin D always low for me?" },
      { id: "m1", role: "mike", text: "Few foods have much of it. Salmon, eggs and fortified milk help." },
    );
    saveSessions([session]);

    const host = mount(withProviders(createElement(MikeNotesPage)));
    expect(host.querySelector<HTMLTextAreaElement>('[data-testid="note-user-line"] textarea')?.value).toBe(
      "why is vitamin D always low for me?",
    );
    expect(host.querySelector('[data-testid="note-mike-reply"]')?.textContent).toContain("Salmon, eggs");
    expect(loadNotesStore().migratedChatHistory).toBe(true);
  });
});

describe("Mike notes page · food lines", () => {
  it("logs a food line, slides open the Logged drop-down, then collapses, edits and undoes", async () => {
    const host = mount(withProviders(createElement(MikeNotesPage)));
    await logBreakfast(host);

    const diary = loadState().state.diary;
    expect(diary).toHaveLength(2);
    expect(diary.every((entry) => entry.meal === "breakfast" && entry.date === todayKey())).toBe(true);

    const dropdown = host.querySelector('[data-testid="note-logged"]')!;
    expect(dropdown).not.toBeNull();
    expect(dropdown.className).toContain("is-appearing");
    expect(dropdown.textContent).toContain("Logged to Breakfast");
    expect(dropdown.textContent).toMatch(/\d[\d,]* kcal/);
    expect(dropdown.querySelectorAll('[data-testid="note-logged-item"]')).toHaveLength(2);
    expect(host.querySelector('[data-testid="note-day-' + todayKey() + '"]')?.getAttribute("data-has-note")).toBe("true");
    expect(host.querySelector('[data-testid="note-pulse"]')).toBeNull();
    expect(host.querySelector("[class*='spinner'], [role='progressbar']")).toBeNull();

    // Open on log; the header toggles it.
    const toggle = dropdown.querySelector<HTMLButtonElement>('[data-testid="note-logged-toggle"]')!;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(dropdown.querySelector(".mike-note-logged-body")?.getAttribute("aria-hidden")).toBe("true");
    click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    // Edit portions opens the existing portion editor on a logged entry.
    click(buttonByText(dropdown, "Edit portions"));
    const portionId = host.querySelector('[data-testid="probe"]')!.getAttribute("data-portion");
    expect(diary.map((entry) => entry.id)).toContain(portionId);

    // Undo removes exactly what the line logged.
    vi.useFakeTimers();
    click(buttonByText(dropdown, "Undo"));
    expect(dropdown.getAttribute("data-leaving")).toBe("true");
    expect(loadState().state.diary).toHaveLength(2);
    act(() => vi.advanceTimersByTime(240));
    expect(loadState().state.diary).toHaveLength(0);
    expect(host.querySelector('[data-testid="note-logged"]')).toBeNull();
    const logs = loadNotesStore().days[todayKey()].entries.filter((entry) => entry.kind === "log");
    expect(logs).toHaveLength(1);
    expect(logs[0].kind === "log" && logs[0].log.undone).toBe(true);
  });

  it("starts previously logged drop-downs collapsed when the page is revisited", async () => {
    const host = mount(withProviders(createElement(MikeNotesPage)));
    await logBreakfast(host);
    expect(host.querySelector('[data-testid="note-logged-toggle"]')?.getAttribute("aria-expanded")).toBe("true");

    // Switching to another day and back collapses it.
    const earlier = addDays(todayKey(), -1);
    click(host.querySelector(`[data-testid="note-day-${earlier}"]`));
    click(host.querySelector(`[data-testid="note-day-${todayKey()}"]`));
    const toggle = host.querySelector('[data-testid="note-logged-toggle"]')!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelector('[data-testid="note-logged"]')?.className).not.toContain("is-appearing");

    // So does mounting the page again.
    const again = mount(withProviders(createElement(MikeNotesPage)));
    expect(again.querySelector('[data-testid="note-logged-toggle"]')?.getAttribute("aria-expanded")).toBe("false");
    expect(again.querySelector('[data-testid="note-logged"]')?.textContent).toContain("Logged to Breakfast");
  });

  it("does not re-log when a line that already logged food is edited", async () => {
    const host = mount(withProviders(createElement(MikeNotesPage)));
    await logBreakfast(host);
    const idsBefore = loadState().state.diary.map((entry) => entry.id).sort();

    const line = host.querySelector<HTMLTextAreaElement>('[data-testid="note-user-line"] textarea')!;
    setValue(line, "I had 3 scrambled eggs and a banana for breakfast");
    blur(line);
    await flush(60);

    expect(loadState().state.diary.map((entry) => entry.id).sort()).toEqual(idsBefore);
    expect(askMikeMock).not.toHaveBeenCalled();
    const stored = loadNotesStore().days[todayKey()].entries.find((entry) => entry.kind === "user");
    expect(stored && stored.kind === "user" && stored.text).toBe("I had 3 scrambled eggs and a banana for breakfast");
    expect(host.querySelectorAll('[data-testid="note-logged"]')).toHaveLength(1);
  });

  it("asks \"Remove the logged food too?\" before deleting a line that logged food", async () => {
    const host = mount(withProviders(createElement(MikeNotesPage)));
    await logBreakfast(host);

    const line = host.querySelector<HTMLTextAreaElement>('[data-testid="note-user-line"] textarea')!;
    setValue(line, "");
    blur(line);
    const prompt = host.querySelector('[data-testid="note-delete-confirm"]')!;
    expect(prompt.textContent).toContain("Remove the logged food too?");
    expect(loadState().state.diary).toHaveLength(2);

    vi.useFakeTimers();
    click(buttonByText(prompt, "Remove food"));
    expect(loadState().state.diary).toHaveLength(2);
    act(() => vi.advanceTimersByTime(240));
    expect(loadState().state.diary).toHaveLength(0);
    expect(host.querySelector('[data-testid="note-user-line"]')).toBeNull();
    expect(host.querySelector('[data-testid="note-logged"]')).toBeNull();
    expect(host.querySelector('[data-testid="note-delete-confirm"]')).toBeNull();
    expect(loadNotesStore().days[todayKey()].entries).toHaveLength(0);
  });

  it("can delete the line and keep the logged food", async () => {
    const host = mount(withProviders(createElement(MikeNotesPage)));
    await logBreakfast(host);

    const line = host.querySelector<HTMLTextAreaElement>('[data-testid="note-user-line"] textarea')!;
    setValue(line, "");
    blur(line);
    vi.useFakeTimers();
    click(buttonByText(host.querySelector('[data-testid="note-delete-confirm"]')!, "Keep food"));
    act(() => vi.advanceTimersByTime(240));
    expect(loadState().state.diary).toHaveLength(2);
    expect(host.querySelector('[data-testid="note-user-line"]')).toBeNull();
    expect(host.querySelector('[data-testid="note-logged"]')).not.toBeNull();
  });

  it("deletes a plain line without asking", () => {
    const store = emptyStore();
    store.migratedChatHistory = true;
    appendUserLine(store, todayKey(), "is that enough protein?");
    saveNotesStore(store);
    const host = mount(withProviders(createElement(MikeNotesPage)));
    const line = host.querySelector<HTMLTextAreaElement>('[data-testid="note-user-line"] textarea')!;
    vi.useFakeTimers();
    setValue(line, "");
    blur(line);
    expect(host.querySelector('[data-testid="note-delete-confirm"]')).toBeNull();
    expect(line.value).toBe("");
    act(() => vi.advanceTimersByTime(240));
    expect(host.querySelector('[data-testid="note-user-line"]')).toBeNull();
  });
});

describe("Mike notes page · questions and unclear lines", () => {
  it("shows a three-dot pulse while reading, then streams Mike's reply word by word", async () => {
    let release!: (value: { reply: string }) => void;
    askMikeMock.mockReturnValue(new Promise((resolveAsk) => { release = resolveAsk; }));
    const host = mount(withProviders(createElement(MikeNotesPage)));

    setValue(activeInput(host), "is that enough protein?");
    pressEnter(activeInput(host));
    await flush(10);

    const pulse = host.querySelector('[data-testid="note-pulse"]')!;
    expect(pulse).not.toBeNull();
    expect(pulse.querySelectorAll(".mike-note-pulse-dot")).toHaveLength(3);
    expect(host.querySelector("[class*='spinner'], [role='progressbar'], svg[class*='spin']")).toBeNull();
    expect(activeInput(host).value).toBe("");

    const reply = "About 19 g so far. A yogurt or a glass of milk gets you past 25 g.";
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await act(async () => {
      release({ reply });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(host.querySelector('[data-testid="note-pulse"]')).toBeNull();
    const mike = host.querySelector('[data-testid="note-mike-reply"]')!;
    expect(mike.querySelector(".mike-note-glyph")).not.toBeNull();

    // The reply is already saved in the day's note; only its display streams.
    const saved = loadNotesStore().days[todayKey()].entries.find((entry) => entry.kind === "mike");
    expect(saved && saved.kind === "mike" && saved.text).toBe(reply);

    act(() => { vi.advanceTimersByTime(100); });
    const partial = mike.querySelector(".mike-note-text")!.textContent!;
    expect(partial.length).toBeGreaterThan(0);
    expect(partial.length).toBeLessThan(reply.length);
    expect(reply.startsWith(partial.trim())).toBe(true);

    act(() => { vi.advanceTimersByTime(3000); });
    expect(mike.querySelector(".mike-note-text")!.textContent).toBe(reply);
    expect(askMikeMock).toHaveBeenCalledTimes(1);
    expect(askMikeMock.mock.calls[0][0].prompt).toBe("is that enough protein?");
  });

  it("answers an unclear line with one short follow-up question", async () => {
    const host = mount(withProviders(createElement(MikeNotesPage)));
    setValue(activeInput(host), "eggs");
    pressEnter(activeInput(host));
    await flush(250); // the short question streams in too

    const reply = host.querySelector('[data-testid="note-mike-reply"]')!;
    expect(reply.getAttribute("data-clarification")).toBe("true");
    expect(reply.textContent).toBe("How many eggs?");
    expect(askMikeMock).not.toHaveBeenCalled();
    expect(loadState().state.diary).toHaveLength(0);
    const saved = loadNotesStore().days[todayKey()].entries.find((entry) => entry.kind === "mike");
    expect(saved && saved.kind === "mike" && saved.isClarification).toBe(true);
  });

  it("answers a question handed over from elsewhere (food scale guide) on today's page", async () => {
    askMikeMock.mockResolvedValue({ reply: "Put the bowl on, then tare." });
    const host = mount(withProviders(createElement(MikeNotesPage)));
    click(host.querySelector('[data-testid="probe-ask"]'));
    await flush(60);
    expect(askMikeMock).toHaveBeenCalledTimes(1);
    expect(host.querySelector<HTMLTextAreaElement>('[data-testid="note-user-line"] textarea')?.value).toBe(
      "How do I use a food scale?",
    );
  });
});

describe("Mike notes page · per-day draft", () => {
  it("keeps an unfinished draft on Today, shows a clean line on an earlier day, and restores it on return", () => {
    const host = mount(withProviders(createElement(MikeNotesPage)));
    const today = todayKey();
    const earlier = addDays(today, -2);
    setValue(activeInput(host), "half a bowl of oats");
    expect(activeInput(host).value).toBe("half a bowl of oats");

    click(host.querySelector(`[data-testid="note-day-${earlier}"]`));
    expect(activeInput(host).value).toBe("");
    setValue(activeInput(host), "earlier draft");
    expect(activeInput(host).value).toBe("earlier draft");

    click(host.querySelector(`[data-testid="note-day-${today}"]`));
    expect(activeInput(host).value).toBe("half a bowl of oats");

    click(host.querySelector(`[data-testid="note-day-${earlier}"]`));
    expect(activeInput(host).value).toBe("earlier draft");
  });
});

describe("Mike notes page · dictation", () => {
  it("dictates into the active line with the existing speech plugin", async () => {
    let emit: ((data: { text?: string; isFinal?: boolean }) => void) | undefined;
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      Plugins: {
        MikeSpeech: {
          availability: vi.fn(async () => ({ available: true, onDeviceSupported: true, speechStatus: "authorized", micStatus: "granted" })),
          startListening: vi.fn(async () => ({ started: true, onDevice: true })),
          stopListening: vi.fn(async () => ({ text: "2 scrambled eggs and a banana" })),
          cancelListening: vi.fn(async () => ({ cancelled: true })),
          addListener: vi.fn((event: string, cb: (data: { text?: string; isFinal?: boolean }) => void) => {
            if (event === "transcript") emit = cb;
            return { remove: vi.fn() };
          }),
        },
      },
    };
    const host = mount(withProviders(createElement(MikeNotesPage)));
    const mic = host.querySelector<HTMLButtonElement>('[data-testid="note-mic"]')!;
    await act(async () => {
      mic.click();
      await sleep(15);
    });
    expect(mic.getAttribute("aria-pressed")).toBe("true");
    act(() => emit?.({ text: "2 scrambled", isFinal: false }));
    expect(activeInput(host).value).toBe("2 scrambled");

    await act(async () => {
      mic.click();
      await sleep(15);
    });
    expect(mic.getAttribute("aria-pressed")).toBe("false");
    expect(activeInput(host).value).toBe("2 scrambled eggs and a banana");
  });

  it("explains quietly when dictation is unavailable", async () => {
    const host = mount(withProviders(createElement(MikeNotesPage)));
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="note-mic"]')!.click();
      await sleep(15);
    });
    expect(host.querySelector(".mike-note-hint")).not.toBeNull();
    expect(host.querySelector('[data-testid="note-mic"]')?.getAttribute("aria-pressed")).toBe("false");
  });
});

describe("Trends · Vitamin guide and 7-day vitamin check", () => {
  it("sit at the bottom of Trends, unchanged", () => {
    const host = mount(withProviders(createElement(NutrientsScreen)));
    const tabs = host.querySelector('[data-testid="stats-mode-tabs"]')!;
    const guide = buttonByText(host, "Vitamin guide")!;
    const check = host.querySelector('[data-testid="weekly-supplement-progress"]')!;
    expect(guide).not.toBeNull();
    expect(check).not.toBeNull();
    expect(check.textContent).toContain("7-day vitamin check");
    expect(check.textContent).toMatch(/\d of \d+ days logged/);
    // Both come after every tab panel.
    for (const panel of Array.from(host.querySelectorAll('[role="tabpanel"]'))) {
      expect(panel.compareDocumentPosition(guide) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(panel.compareDocumentPosition(check) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(tabs.compareDocumentPosition(guide) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(guide.compareDocumentPosition(check) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    click(guide);
    expect(host.querySelector('[data-testid="probe"]')?.getAttribute("data-view")).toBe("education");
  });
});

describe("Mike notes: long lines wrap like a document", () => {
  it("sizes the active line from a hidden copy of its text, so it grows instead of scrolling sideways", () => {
    const host = mount(withProviders(createElement(MikeNotesPage)));
    const input = activeInput(host);
    const grow = input.parentElement!;
    expect(grow.classList.contains("mike-note-grow")).toBe(true);
    // Empty: the copy holds the placeholder, so the empty line is as tall as its hint.
    expect(grow.dataset.value).toContain("Type what you ate, or ask Mike anything");
    const long = "I had two scrambled eggs with cheddar, a slice of sourdough toast with butter, a banana and a large oat milk latte";
    setValue(input, long);
    expect(grow.dataset.value).toBe(`${long} `);
    // No JS height pinning that could freeze the field at one row.
    expect(input.style.height).toBe("");
  });

  it("wraps in CSS: the grow box and the textarea share one grid cell with pre-wrap text", () => {
    const css = readFileSync(resolve(__dirname, "../src/styles/mike-notes.css"), "utf8");
    expect(css).toMatch(/\.mike-note-grow\s*\{[^}]*display:\s*grid/);
    expect(css).toMatch(/\.mike-note-grow::after\s*\{[^}]*content:\s*attr\(data-value\)/);
    expect(css).toMatch(/\.mike-note-grow::after\s*\{[^}]*white-space:\s*pre-wrap/);
    expect(css).toMatch(/\.mike-note-grow > \.mike-note-input\s*\{[^}]*grid-area:\s*1 \/ 1/);
  });
});

describe("Mike notes page · leaving the Mike tab wipes the conversation", () => {
  function wipe() {
    act(() => clearMikeNotesConversation());
  }

  it("drops the typed line, the Logged card, the draft and the stored notes, but keeps the diary", async () => {
    const host = mount(withProviders(createElement(MikeNotesPage)));
    await logBreakfast(host);
    setValue(activeInput(host), "unfinished draft");
    expect(host.querySelector('[data-testid="note-user-line"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="note-logged"]')).not.toBeNull();
    const diaryBefore = loadState().state.diary.map((entry) => entry.id).sort();
    expect(diaryBefore).toHaveLength(2);

    wipe();

    expect(host.querySelector('[data-testid="note-user-line"]')).toBeNull();
    expect(host.querySelector('[data-testid="note-mike-reply"]')).toBeNull();
    expect(host.querySelector('[data-testid="note-logged"]')).toBeNull();
    expect(activeInput(host).value).toBe("");
    expect(host.querySelector(`[data-testid="note-day-${todayKey()}"]`)?.getAttribute("data-has-note")).toBe("false");
    expect(loadNotesStore()).toEqual({ version: 1, migratedChatHistory: true, days: {} });
    expect(loadState().state.diary.map((entry) => entry.id).sort()).toEqual(diaryBefore);

    // Coming back (a fresh mount) opens on a clean page, with the diary still logged.
    const again = mount(withProviders(createElement(MikeNotesPage)));
    expect(again.querySelector('[data-testid="note-user-line"]')).toBeNull();
    expect(again.querySelector('[data-testid="note-logged"]')).toBeNull();
    expect(loadState().state.diary).toHaveLength(2);
  });

  it("forgets the day that was picked, so the next visit opens on today", () => {
    const host = mount(withProviders(createElement(MikeNotesPage)));
    const earlier = addDays(todayKey(), -2);
    click(host.querySelector(`[data-testid="note-day-${earlier}"]`));
    expect(host.querySelector(`[data-testid="note-day-${earlier}"]`)?.getAttribute("aria-pressed")).toBe("true");
    wipe();
    const again = mount(withProviders(createElement(MikeNotesPage)));
    expect(again.querySelector(`[data-testid="note-day-${todayKey()}"]`)?.getAttribute("aria-pressed")).toBe("true");
  });

  it("a Mike reply that arrives after the wipe is never written", async () => {
    let release!: (value: { reply: string }) => void;
    askMikeMock.mockReturnValue(new Promise((resolveAsk) => { release = resolveAsk; }));
    const host = mount(withProviders(createElement(MikeNotesPage)));
    setValue(activeInput(host), "is that enough protein?");
    pressEnter(activeInput(host));
    await flush(10);
    expect(host.querySelector('[data-testid="note-pulse"]')).not.toBeNull();

    wipe();
    expect(host.querySelector('[data-testid="note-pulse"]')).toBeNull();
    await act(async () => {
      release({ reply: "Late answer." });
      await Promise.resolve();
      await Promise.resolve();
    });
    await flush(60);

    expect(host.textContent).not.toContain("Late answer.");
    expect(host.querySelector('[data-testid="note-user-line"]')).toBeNull();
    expect(loadNotesStore().days).toEqual({});
  });

  it("food that resolves after the wipe is not logged and leaves no card", async () => {
    // Offline lookups answer on a later tick; the wipe lands before they do.
    const host = mount(withProviders(createElement(MikeNotesPage)));
    setValue(activeInput(host), "I had 2 scrambled eggs and a banana for breakfast");
    pressEnter(activeInput(host));
    wipe();
    await flush(120);

    expect(loadState().state.diary).toHaveLength(0);
    expect(host.querySelector('[data-testid="note-logged"]')).toBeNull();
    expect(loadNotesStore().days).toEqual({});
  });

  it("a pending Undo still takes its food out of the diary, but the old note is not written back", async () => {
    const host = mount(withProviders(createElement(MikeNotesPage)));
    await logBreakfast(host);
    expect(loadState().state.diary).toHaveLength(2);

    vi.useFakeTimers();
    click(buttonByText(host.querySelector('[data-testid="note-logged"]')!, "Undo"));
    expect(loadState().state.diary).toHaveLength(2);
    wipe();
    act(() => vi.advanceTimersByTime(500));

    expect(loadState().state.diary).toHaveLength(0);
    expect(loadNotesStore()).toEqual({ version: 1, migratedChatHistory: true, days: {} });
  });

  it("a page that unmounts after the wipe (a swipe still settling) cannot write the old notes back", async () => {
    const host = mount(withProviders(createElement(MikeNotesPage)));
    await logBreakfast(host);
    vi.useFakeTimers();
    click(buttonByText(host.querySelector('[data-testid="note-logged"]')!, "Undo"));
    wipe();
    act(() => mounted?.root.unmount());
    mounted = undefined;
    act(() => vi.advanceTimersByTime(500));
    expect(loadNotesStore().days).toEqual({});
    expect(host.isConnected).toBe(true);
  });

  it("keeps the migration flag so the old recipe chat does not come back", () => {
    const session = createSession();
    session.messages.push({ id: "u1", role: "user", text: "lunch ideas" });
    saveSessions([session]);
    const host = mount(withProviders(createElement(MikeNotesPage)));
    expect(host.querySelector<HTMLTextAreaElement>('[data-testid="note-user-line"] textarea')?.value).toBe("lunch ideas");
    wipe();
    saveSessions([session]);
    const again = mount(withProviders(createElement(MikeNotesPage)));
    expect(again.querySelector('[data-testid="note-user-line"]')).toBeNull();
  });
});

describe("Mike notes page · guests (no account)", () => {
  beforeEach(() => {
    window.localStorage.removeItem(AUTH_SESSION_KEY);
  });

  const probe = (host: HTMLElement) => host.querySelector('[data-testid="probe"]')!;

  async function waitForText(host: HTMLElement, selector: string, text: string) {
    for (let i = 0; i < 60; i += 1) {
      if ((host.querySelector(selector)?.textContent ?? "").includes(text)) return;
      await flush(50);
    }
    throw new Error(`"${text}" never appeared in ${selector}`);
  }

  it("leads with Sign up to talk to Mike, and Sign up opens account creation", async () => {
    const host = mount(withProviders(createElement(MikeNotesPage)));
    await flush();
    const card = host.querySelector('[data-testid="mike-guest-signup"]');
    expect(card).not.toBeNull();
    expect(card!.textContent).toContain("Sign up to talk to Mike");
    click(host.querySelector('[data-testid="mike-guest-signup-btn"]'));
    expect(probe(host).getAttribute("data-view")).toBe("signin");
    expect(probe(host).getAttribute("data-signin-mode")).toBe("signup");
  });

  it("offers Sign in to people who already have an account", async () => {
    const host = mount(withProviders(createElement(MikeNotesPage)));
    await flush();
    click(host.querySelector('[data-testid="mike-guest-signin-btn"]'));
    expect(probe(host).getAttribute("data-view")).toBe("signin");
    expect(probe(host).getAttribute("data-signin-mode")).toBe("signin");
  });

  it("answers a guest's question with the sign-up invite and never asks Mike", async () => {
    const host = mount(withProviders(createElement(MikeNotesPage)));
    await flush();
    setValue(activeInput(host), "what should I eat for dinner?");
    pressEnter(activeInput(host));
    await waitForText(host, '[data-testid="note-mike-reply"]', "I'll log it.");
    expect(askMikeMock).not.toHaveBeenCalled();
    expect(host.querySelectorAll('[data-testid="note-mike-reply"]')).toHaveLength(1);
    expect(host.querySelector('[data-testid="note-mike-reply"]')!.textContent).toContain("Sign up for a free account to talk to me.");
    click(host.querySelector('[data-testid="note-reply-signup"]'));
    expect(probe(host).getAttribute("data-view")).toBe("signin");
    expect(probe(host).getAttribute("data-signin-mode")).toBe("signup");
  });

  it("still logs food a guest types, without asking Mike", async () => {
    const host = mount(withProviders(createElement(MikeNotesPage)));
    await flush();
    await logBreakfast(host);
    expect(host.querySelector('[data-testid="note-logged-toggle"]')).not.toBeNull();
    expect(askMikeMock).not.toHaveBeenCalled();
    expect(loadState().state.diary.filter((entry) => entry.meal === "breakfast")).toHaveLength(2);
  });

  it("shows no guest card once signed in", async () => {
    writeStoredSession({ accessToken: "local-test-session", refreshToken: "local-test-refresh", expiresAt: Date.now() + 86_400_000, user: { id: "user-test", email: "tester@example.com" } });
    const host = mount(withProviders(createElement(MikeNotesPage)));
    await flush();
    expect(host.querySelector('[data-testid="mike-guest-signup"]')).toBeNull();
  });
});

