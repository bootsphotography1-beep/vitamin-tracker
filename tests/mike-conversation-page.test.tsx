import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { writeStoredSession } from "../src/lib/supabaseAuth";
import { AppStateProvider } from "../src/state/AppStateContext";
import { MikeChatPage } from "../src/components/MikeChatPage";
import { DesktopMikeContext } from "../src/components/desktop/DesktopMike";
import { MikeMessageText, parseMikeMessage } from "../src/components/MikeMessageText";
import { MIKE_UNAVAILABLE_REPLY } from "../src/lib/mikeConversation";
import { appendMikeReply, appendUserLine, emptyStore, loadNotesStore, saveNotesStore } from "../src/lib/mikeNotes";
import { createSession, loadSessions, saveSessions } from "../src/lib/mikeChatHistory";
import { MIKE_CHAT_IDLE_MS } from "../src/lib/mikeChatSession";
import { defaultState, loadState, STORAGE_KEY } from "../src/lib/storage";
import { todayKey } from "../src/lib/dates";

import { afterEach as __logOnlyAfterEach, beforeEach as __logOnlyBeforeEach } from "vitest";
import { setMikeAnswersEnabled as __setMikeAnswers, setMikeRecipesEnabled as __setMikeRecipes } from "../src/lib/mikeFeatures";

// Mike's AI answers and recipe ideas are switched off in the app (logging only,
// owner 2026-12-09). This suite covers that dormant capability, so it turns
// both on for its own tests and back off afterwards.
__logOnlyBeforeEach(() => { __setMikeAnswers(true); __setMikeRecipes(true); });
__logOnlyAfterEach(() => { __setMikeAnswers(false); __setMikeRecipes(false); });


/**
 * The REAL chat page and desktop panel (real askMike, real note classifier)
 * against a fixture cloud whose replies differ from the prompts: Mike must
 * converse like a general assistant while the app actions keep working.
 */

const CLOUD = "https://proxy.example.test/mike-chat";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const EMAIL = "Subject: Heating repair\n\nHi Sam,\n\nThe heating has been out since Monday and it is getting cold.\nCould you send someone this week?\n\nThanks,\nAlex";
const SHORT_EMAIL = "Subject: Heating repair\n\nHi Sam,\nThe heating is out. Can you send someone this week?\n\nThanks, Alex";
const CODE_REPLY = "Here you go:\n\n```python\ndef reverse(text):\n    return text[::-1]\n```\n\nWhy it works:\n- slicing with a step of -1 walks backwards\n- it takes O(n) time\n\n1. Call `reverse(\"abc\")`\n2. Get **cba**";
const POEM = "Two eggs in a pan,\n   sunny as a plan,\na toast stands by,\ngolden, warm and shy.";

function scripted(prompt: string): string {
  if (/email/i.test(prompt)) return EMAIL;
  if (/shorter/i.test(prompt)) return SHORT_EMAIL;
  if (/capital of australia/i.test(prompt)) return "The capital of Australia is Canberra.";
  if (/12 people left/i.test(prompt)) return "28 people stayed (40 − 12 = 28).";
  if (/17\s*\*\s*23/.test(prompt)) return "17 × 23 = 391.";
  if (/python function/i.test(prompt)) return CODE_REPLY;
  if (/poem about two eggs/i.test(prompt)) return POEM;
  if (/days left/i.test(prompt)) return "That sounds like a tight deadline. Split it into three small chunks and start with the hardest.";
  return `Fixture reply to: ${prompt}`;
}

interface CloudCall { mode?: string; prompt: string; history: Array<{ role: string; text: string }>; candidateRecipes?: unknown }
let cloudCalls: CloudCall[] = [];
let cloudUp = true;

function installCloud() {
  cloudCalls = [];
  cloudUp = true;
  vi.stubEnv("VITE_RECIPE_AI_URL", CLOUD);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: string }) => {
    if (String(url) !== CLOUD) throw new Error("offline");
    const body = JSON.parse(init?.body ?? "{}") as CloudCall;
    if (!cloudUp) return new Response("{}", { status: 503 });
    if (body.mode === "converse") {
      cloudCalls.push(body);
      return new Response(JSON.stringify({ reply: scripted(body.prompt), wantsRecipes: false, mode: "converse" }), { status: 200 });
    }
    // The recipe coach is not the subject here: fail it so local cards answer.
    return new Response("{}", { status: 503 });
  }));
}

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

const sleep = (ms: number) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
async function flush(ms = 40) {
  await act(async () => { await sleep(ms); });
}

function setValue(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function pressEnter(el: HTMLElement) {
  act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
}
const input = (host: HTMLElement) => host.querySelector<HTMLTextAreaElement>('[data-testid="mc-input"]')!;

/** Type a line, press Enter, and wait until the reply (or reply card) lands. */
async function send(host: HTMLElement, text: string) {
  setValue(input(host), text);
  pressEnter(input(host));
  for (let i = 0; i < 120; i += 1) {
    await flush(25);
    if (!host.querySelector('[data-testid="mc-thinking"]')) break;
  }
  await flush(60);
}
const mikeMessages = (host: HTMLElement) => Array.from(host.querySelectorAll<HTMLElement>('[data-testid="mc-mike-message"]'));
const lastMike = (host: HTMLElement) => mikeMessages(host).at(-1)!;
const diaryCount = () => loadState().state.diary.length;
const cardCount = (host: HTMLElement) => host.querySelectorAll(".mc-card").length;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(defaultState()));
  writeStoredSession({ accessToken: "local-test-session", refreshToken: "local-test-refresh", expiresAt: Date.now() + 86_400_000, user: { id: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", email: "tester@example.com" } });
  // Ask Mike is Premium-only (Fin, 2026-12-20): give this signed-in tester a grandfathered mike_pro row.
  localStorage.setItem("mike:entitlements:v1", JSON.stringify({ userId: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", rows: [{ entitlement_id: "mike_pro", status: "active", source: "grandfathered", expires_at: null }], fetchedAt: Date.now() }));
  installCloud();
});

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  document.body.innerHTML = "";
  window.localStorage.clear();
});

describe("Mike chat page · general conversation", () => {
  it("converses across a multi-turn thread, keeps app actions, and never writes the diary for ordinary lines", async () => {
    const host = mount(withProviders(createElement(MikeChatPage)));

    // 1. Write a short email with the person's context.
    await send(host, "Write a short email to my landlord Sam: the heating has been out since Monday");
    expect(cloudCalls).toHaveLength(1);
    expect(cloudCalls[0]).toMatchObject({ mode: "converse", history: [] });
    expect(cloudCalls[0]).not.toHaveProperty("candidateRecipes");
    expect(lastMike(host).textContent).toContain("Hi Sam,");
    expect(lastMike(host).textContent).toContain("Thanks,\nAlex");

    // 2. Revise it: the provider receives the previous draft, newlines intact, roles correct.
    await send(host, "make it shorter");
    expect(cloudCalls).toHaveLength(2);
    expect(cloudCalls[1]!.history).toEqual([
      { role: "user", text: "Write a short email to my landlord Sam: the heating has been out since Monday" },
      { role: "assistant", text: EMAIL },
    ]);
    expect(lastMike(host).textContent).toContain("The heating is out.");

    // 3. Topic switch.
    await send(host, "unrelated: what's the capital of Australia?");
    expect(lastMike(host).textContent).toContain("Canberra");
    expect(cloudCalls[2]!.history.map((turn) => turn.role)).toEqual(["user", "assistant", "user", "assistant"]);

    // 4. Word problem and arithmetic: plain numbers reach the screen.
    await send(host, "If 12 people left a room of 40, how many stayed?");
    expect(lastMike(host).textContent).toContain("28 people stayed");
    await send(host, "17*23");
    expect(lastMike(host).textContent).toContain("391");
    expect(cloudCalls).toHaveLength(5);

    // 5. Code renders as <pre><code> with indentation, and the list as <li>.
    await send(host, "write me a python function to reverse a string");
    const rich = lastMike(host);
    const code = rich.querySelector("pre code");
    expect(code?.textContent).toBe("def reverse(text):\n    return text[::-1]");
    expect(rich.querySelectorAll("li").length).toBeGreaterThanOrEqual(4);
    expect(rich.querySelector("strong")?.textContent).toBe("cba");
    expect(rich.querySelector("ol")).not.toBeNull();
    expect(rich.innerHTML).not.toContain("<script");

    expect(diaryCount()).toBe(0);
    expect(cardCount(host)).toBe(0);
    const callsBeforeApp = cloudCalls.length;

    // 6. Explicit app asks keep working inside the same thread, with no converse call.
    await send(host, "how much protein is in my diary today");
    expect(lastMike(host).textContent).toContain("No foods logged yet today");
    await send(host, "dinner ideas");
    expect(cardCount(host)).toBeGreaterThan(0);
    expect(cloudCalls).toHaveLength(callsBeforeApp);

    // 7. Ordinary lines with food words, amounts or "left": no diary entry, no new cards.
    await send(host, "I have 3 days left to finish this");
    expect(lastMike(host).textContent).toContain("tight deadline");
    await send(host, "Write a poem about two eggs and a toast");
    expect(lastMike(host).textContent).toContain("sunny as a plan");
    expect(lastMike(host).querySelector("pre")).toBeNull();
    await send(host, "If 12 people left a room of 40, how many stayed?");
    expect(lastMike(host).textContent).toContain("28 people stayed");
    expect(diaryCount()).toBe(0);
    expect(cardCount(host)).toBe(0);
    expect(host.querySelector('[data-testid="mc-receipt"]')).toBeNull();
    expect(cloudCalls.map((call) => call.prompt).slice(-3)).toEqual([
      "I have 3 days left to finish this",
      "Write a poem about two eggs and a toast",
      "If 12 people left a room of 40, how many stayed?",
    ]);

    // 8. A meal report with a question logs first, then answers from the diary.
    await send(host, "I had two eggs, how much protein is that?");
    expect(diaryCount()).toBeGreaterThan(0);
    expect(host.querySelector('[data-testid="mc-receipt"]')?.textContent).toContain("Logged to");
    expect(lastMike(host).textContent).toMatch(/protein/i);
    expect(cloudCalls.map((call) => call.prompt)).not.toContain("how much protein is that?");
  }, 60_000);

  it("keeps a terse follow-up in the general thread (thanks, now in French)", async () => {
    const host = mount(withProviders(createElement(MikeChatPage)));
    await send(host, "write a short email to my landlord");
    await send(host, "now in French");
    await send(host, "thanks");
    expect(cloudCalls.map((call) => call.prompt)).toEqual(["write a short email to my landlord", "now in French", "thanks"]);
    expect(diaryCount()).toBe(0);
  }, 30_000);

  it("shows the plain unavailable reply when the cloud cannot answer", async () => {
    cloudUp = false;
    const host = mount(withProviders(createElement(MikeChatPage)));
    await send(host, "write a short poem about rain");
    expect(lastMike(host).textContent).toBe(MIKE_UNAVAILABLE_REPLY);
    expect(lastMike(host).textContent).not.toMatch(/tell me one thing you ate/i);
  }, 30_000);

  it("starts the first line after the 30-minute idle reset with an empty provider history", async () => {
    const host = mount(withProviders(createElement(MikeChatPage)));
    await send(host, "write a short email to my landlord");
    await send(host, "make it shorter");
    expect(cloudCalls[1]!.history).toHaveLength(2);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + MIKE_CHAT_IDLE_MS + 1000);
    await send(host, "what is the capital of Australia?");
    vi.useRealTimers();
    expect(cloudCalls.at(-1)!.prompt).toBe("what is the capital of Australia?");
    expect(cloudCalls.at(-1)!.history).toEqual([]);
  }, 30_000);
});

describe("Desktop Mike panel · general conversation", () => {
  it("sends a general task as mode converse and renders code and lists as elements", async () => {
    const host = mount(withProviders(createElement(DesktopMikeContext, { online: true, cloudAvailable: true })));
    const field = host.querySelector<HTMLTextAreaElement>("#dmk-ask-input")!;
    const ask = async (text: string) => {
      setValue(field, text);
      pressEnter(field);
      await flush(150);
    };
    await ask("write a short email to my landlord");
    await ask("make it shorter");
    expect(cloudCalls).toHaveLength(2);
    expect(cloudCalls[1]!.history).toEqual([
      { role: "user", text: "write a short email to my landlord" },
      { role: "assistant", text: EMAIL },
    ]);
    await ask("write me a python function to reverse a string");
    const bubble = Array.from(host.querySelectorAll<HTMLElement>('[data-role="mike"]')).at(-1)!;
    expect(bubble.querySelector("pre code")?.textContent).toBe("def reverse(text):\n    return text[::-1]");
    expect(bubble.querySelectorAll("li").length).toBeGreaterThanOrEqual(4);
    await ask("If 12 people left a room of 40, how many stayed?");
    expect(host.textContent).toContain("28 people stayed");
    expect(loadState().state.diary).toHaveLength(0);
  }, 30_000);
});

describe("persisted conversation text", () => {
  it("round-trips a multi-line poem and indented code through the notes store", () => {
    const date = todayKey();
    const store = emptyStore();
    const user = appendUserLine(store, date, "write a poem and code");
    const reply = `${POEM}\n\n\`\`\`python\ndef f(x):\n    if x:\n        return 1\n\`\`\``;
    appendMikeReply(store, date, reply, { replyToId: user.id });
    saveNotesStore(store);
    const loaded = loadNotesStore();
    const mike = loaded.days[date]!.entries.find((entry) => entry.kind === "mike") as { text: string };
    expect(mike.text).toBe(reply);
  });

  it("round-trips the same text through saved chat sessions", () => {
    const reply = `${POEM}\n\n\`\`\`python\ndef f(x):\n    if x:\n        return 1\n\`\`\``;
    const session = createSession();
    session.messages = [
      { id: "u1", role: "user", text: "write a poem and code" },
      { id: "m1", role: "mike", text: reply },
    ];
    saveSessions([session]);
    expect(loadSessions()[0]!.messages.map((message) => message.text)).toEqual(["write a poem and code", reply]);
  });
});

describe("MikeMessageText", () => {
  const render = (text: string) => {
    const host = mount(createElement(MikeMessageText, { text, className: "t" }));
    return host;
  };

  it("renders paragraphs, bullets, numbered lists, fences, inline code and bold safely", () => {
    const host = render("Intro line\nsecond line\n\n- a\n* b\n\n3. c\n4. d\n\n```js\nlet a = '<b>';\n  a++\n```\nUse `x` and **y**. <img src=x onerror=alert(1)>");
    expect(host.querySelectorAll("ul li")).toHaveLength(2);
    expect(host.querySelector("ol")?.getAttribute("start")).toBe("3");
    expect(host.querySelector("pre code")?.textContent).toBe("let a = '<b>';\n  a++");
    expect(host.querySelector("code.mike-inline-code")?.textContent).toBe("x");
    expect(host.querySelector("strong")?.textContent).toBe("y");
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector("p")?.textContent).toBe("Intro line\nsecond line");
  });

  it("renders an unclosed fence (a reply still streaming) as code", () => {
    const host = render("Here:\n```python\nprint(1)\n  print(2)");
    expect(host.querySelector("pre code")?.textContent).toBe("print(1)\n  print(2)");
  });

  it("keeps plain prose as one paragraph with the exact text", () => {
    const host = render("Magnesium helps your muscles.\nEat nuts.");
    expect(host.querySelectorAll("p")).toHaveLength(1);
    expect(host.querySelector("p")?.textContent).toBe("Magnesium helps your muscles.\nEat nuts.");
    expect(parseMikeMessage("")).toEqual([]);
  });
});
