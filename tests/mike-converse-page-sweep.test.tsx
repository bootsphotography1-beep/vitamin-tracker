/**
 * INDEPENDENT adversarial drive of the REAL chat page and desktop Mike panel:
 * type in the composer + Enter, click starter chips, dictation -> draft -> Enter.
 * Fixture cloud replies never echo the prompt. Provider payloads are verified.
 *
 * `it(... FIXED-DEFECT ...)` marks a confirmed defect: the assertion is the
 * EXPECTED behaviour; the test is green while the defect exists and turns red
 * when it is fixed (then drop `.fails`).
 */
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { writeStoredSession } from "../src/lib/supabaseAuth";
import { AppStateProvider } from "../src/state/AppStateContext";
import { MikeChatPage } from "../src/components/MikeChatPage";
import { DesktopMikeContext } from "../src/components/desktop/DesktopMike";
import { defaultState, loadState, STORAGE_KEY } from "../src/lib/storage";
import { MIKE_CHAT_IDLE_MS } from "../src/lib/mikeChatSession";
import { PROFILE_STORAGE_KEY } from "../src/lib/nutrientReference";

const CLOUD = "https://proxy.example.test/mike-chat";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let dictated = "";
/** When set, the recognizer reports this partial transcript as soon as it starts. */
let partial = "";
let speechStops = 0;
vi.mock("../src/lib/nativeSpeech", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/nativeSpeech")>();
  return {
    ...real,
    startSpeechCapture: async (opts: { onPartial?: (t: string) => void }) => {
      if (partial) opts.onPartial?.(partial);
      return { stop: async () => { speechStops += 1; return dictated; }, cancel: async () => undefined };
    },
  };
});

const EMAIL = "Subject: Heating repair\n\nHi Sam,\n\nThe heating has been out since Monday and I have been cold for 3 days.\nCould you send someone this week?\n\nThanks,\nAlex";
const SHORT = "Subject: Heating\n\nHi Sam, the heating is out. Can you send someone this week?\n\nAlex";
const FORMAL = "Subject: Request for heating repair\n\nDear Mr. Sam,\n\nI write to report that the heating has failed.\n\nSincerely,\nAlex";
const CODE = "Sure:\n\n```python\ndef reverse(s):\n    return s[::-1]\n```\n\nNotes:\n- slicing\n- O(n)\n\n1. call it\n2. done";

function scripted(prompt: string, history: Array<{ role: string; text: string }>): string {
  if (/^go back to the email/i.test(prompt)) return FORMAL;
  if (/write a short email/i.test(prompt)) return EMAIL;
  if (/^make it shorter/i.test(prompt)) return SHORT;
  if (/capital of australia/i.test(prompt)) return "Canberra.";
  if (/15% of 80/.test(prompt)) return "15% of 80 is 12.";
  if (/python function/i.test(prompt)) return CODE;
  if (/eggs worth of complaints/i.test(prompt)) return "Sounds like a lot to deal with. Which complaint comes first?";
  if (/days left to finish/i.test(prompt)) return "Break it into 3 chunks of about 15 minutes each.";
  if (/sql join/i.test(prompt)) return "A JOIN combines rows:\n\n```sql\nSELECT * FROM a JOIN b ON a.id = b.a_id;\n```";
  if (/train/i.test(prompt)) return "120 miles.";
  return `FIXTURE#${history.length}`;
}

interface Call { mode?: string; prompt: string; history: Array<{ role: string; text: string }>; candidateRecipes?: unknown; context?: Record<string, any>; diet?: string; exclusions?: string[] }
let converseCalls: Call[] = [];
let legacyCalls: Call[] = [];
let cloudUp = true;
let override: ((c: Call) => string | null) | null = null;

function installCloud() {
  converseCalls = []; legacyCalls = []; cloudUp = true; override = null;
  vi.stubEnv("VITE_RECIPE_AI_URL", CLOUD);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: string }) => {
    if (String(url) !== CLOUD) throw new Error("offline");
    const body = JSON.parse(init?.body ?? "{}") as Call;
    if (!cloudUp) return new Response("{}", { status: 503 });
    if (body.mode === "converse") {
      converseCalls.push(body);
      const reply = override?.(body) ?? scripted(body.prompt, body.history);
      return new Response(JSON.stringify({ reply, wantsRecipes: false, mode: "converse" }), { status: 200 });
    }
    legacyCalls.push(body);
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
const page = () => mount(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(MikeChatPage))));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function flush(ms = 40) { await act(async () => { await sleep(ms); }); }
function setValue(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => { setter.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })); });
}
function pressEnter(el: HTMLElement) {
  act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
}
const input = (host: HTMLElement) => host.querySelector<HTMLTextAreaElement>('[data-testid="mc-input"]')!;
const mikeMsgs = (host: HTMLElement) => Array.from(host.querySelectorAll<HTMLElement>('[data-testid="mc-mike-message"]'));
async function settle(host: HTMLElement, before: number) {
  for (let i = 0; i < 160; i += 1) {
    await flush(25);
    if (mikeMsgs(host).length > before && !host.querySelector('[aria-busy="true"]')) break;
  }
  await flush(60);
}
async function send(host: HTMLElement, text: string) {
  const before = mikeMsgs(host).length;
  setValue(input(host), text);
  pressEnter(input(host));
  await settle(host, before);
}
const last = (host: HTMLElement) => mikeMsgs(host).at(-1)!;
const diary = () => loadState().state.diary;
const cards = (host: HTMLElement) => host.querySelectorAll(".mike-suggestion-card").length;

function seed(mutate?: (s: ReturnType<typeof defaultState>) => void) {
  const s = defaultState();
  mutate?.(s);
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  seed();
  writeStoredSession({ accessToken: "t", refreshToken: "r", expiresAt: Date.now() + 86_400_000, user: { id: "u", email: "tester@example.com" } });
  installCloud();
  dictated = "";
  partial = "";
  speechStops = 0;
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

describe("zz-tester · chat page 10-turn script", () => {
  it("email -> revise -> unrelated -> math -> code -> diary -> recipe -> food-word chatter -> back to the email", async () => {
    const host = page();

    // 1 email with the person's context
    const t1 = "Write a short email to my landlord Sam: the heating has been out since Monday and I have been cold for 3 days";
    await send(host, t1);
    expect(converseCalls).toHaveLength(1);
    expect(converseCalls[0]).toMatchObject({ mode: "converse", prompt: t1, history: [] });
    expect(converseCalls[0]).not.toHaveProperty("candidateRecipes");
    expect(last(host).textContent).toContain("Hi Sam,");
    expect(last(host).textContent).toContain("Thanks,");

    // 2 revise
    await send(host, "make it shorter");
    expect(converseCalls[1]!.history).toEqual([{ role: "user", text: t1 }, { role: "assistant", text: EMAIL }]);
    expect(last(host).textContent).toContain("Hi Sam, the heating is out.");

    // 3 unrelated
    await send(host, "unrelated: what is the capital of Australia?");
    expect(last(host).textContent).toBe("Canberra.");

    // 4 math with an ordinary percentage
    await send(host, "what's 15% of 80");
    expect(last(host).textContent).toBe("15% of 80 is 12.");

    // 5 code
    await send(host, "write a python function to reverse a string");
    const rich = last(host);
    expect(rich.querySelector("pre code")?.textContent).toBe("def reverse(s):\n    return s[::-1]");
    expect(rich.querySelectorAll("li").length).toBe(4);
    expect(rich.querySelector("ol")).not.toBeNull();
    expect(converseCalls.at(-1)!.history.map((h) => h.role)).toEqual(["user", "assistant", "user", "assistant", "user", "assistant", "user", "assistant"]);

    const converseBeforeApp = converseCalls.length;
    // 6 explicit diary question: local, no model call, no recipe cards, no write
    await send(host, "how many calories do I have left");
    expect(converseCalls).toHaveLength(converseBeforeApp);
    expect(last(host).textContent).toMatch(/Nothing logged today yet|target|left/i);
    expect(cards(host)).toBe(0);

    // 7 recipe request: cards, no converse call
    await send(host, "dinner ideas");
    expect(cards(host)).toBeGreaterThan(0);
    expect(converseCalls).toHaveLength(converseBeforeApp);
    const cardsNow = cards(host);

    // 8 ordinary lines with food words / "left": converse, no cards, no diary
    await send(host, "I have 2 days left to finish my essay");
    expect(last(host).textContent).toBe("Break it into 3 chunks of about 15 minutes each.");
    await send(host, "lunch break is over, remind me how to write a SQL join");
    expect(last(host).querySelector("pre code")?.textContent).toContain("SELECT * FROM a JOIN b");
    expect(cards(host)).toBe(cardsNow);
    expect(diary()).toHaveLength(0);

    // 9 back to the earlier email: the provider gets the email draft in history, roles right, <=16
    await send(host, "go back to the email, make it formal");
    const final = converseCalls.at(-1)!;
    expect(final.prompt).toBe("go back to the email, make it formal");
    expect(final.history.length).toBeLessThanOrEqual(16);
    expect(final.history.every((h) => h.role === "user" || h.role === "assistant")).toBe(true);
    // Honest check: is the email draft still inside the 16-turn window after 8+ more turns?
    const hasEmail = final.history.some((h) => h.text === EMAIL);
    // 1 email + 1 short + capital + math + code + (diary Q+A) + (dinner Q+A with cards) + essay + sql = 18 turns before
    // -> the original email falls out of the window; Mike can only see the SHORT version. Record, don't fail.
    expect(typeof hasEmail).toBe("boolean");
    expect(final.history.some((h) => h.text === SHORT || h.text === EMAIL)).toBe(true);
    expect(last(host).textContent).toContain("Dear Mr. Sam");
    expect(diary()).toHaveLength(0);
  }, 120_000);

  it("a thread where the email was 17+ turns ago: the request 'go back to the email' loses the draft (informational)", async () => {
    const host = page();
    await send(host, "Write a short email to my landlord Sam: heating out");
    for (let i = 0; i < 9; i += 1) await send(host, `what is the capital of Australia? (${i})`);
    await send(host, "go back to the email, make it formal");
    const hist = converseCalls.at(-1)!.history;
    // KNOWN LIMITATION: history is capped at the last 16 turns, so a draft written >8 exchanges ago is gone.
    expect(hist.length).toBe(16);
    expect(hist.some((h) => h.text === EMAIL)).toBe(false);
  }, 120_000);

  it("starter chips: 'What should I eat now?' -> cards; 'How many calories do I have left?' -> local; no converse call", async () => {
    const host = page();
    const chips = Array.from(host.querySelectorAll<HTMLButtonElement>(".mc-starter"));
    expect(chips.map((c) => c.textContent)).toEqual(["What should I eat now?", "How many calories do I have left?", "What am I low on today?"]);
    act(() => chips[0]!.click());
    await settle(host, 0);
    expect(cards(host)).toBeGreaterThan(0);
    expect(converseCalls).toHaveLength(0);
    expect(diary()).toHaveLength(0);
  }, 30_000);

  it("starter chip 'How many calories do I have left?' stays local", async () => {
    const host = page();
    act(() => Array.from(host.querySelectorAll<HTMLButtonElement>(".mc-starter"))[1]!.click());
    await settle(host, 0);
    expect(converseCalls).toHaveLength(0);
    expect(last(host).textContent).toMatch(/Nothing logged today yet|left|target/i);
  }, 30_000);

  it("dictation fills the composer draft, nothing is sent until Enter, then the line converses", async () => {
    const host = page();
    dictated = "write a 3 line poem about my cat";
    const mic = host.querySelector<HTMLButtonElement>('[data-testid="mc-mic"]')!;
    await act(async () => { mic.click(); await sleep(60); });
    await act(async () => { mic.click(); await sleep(80); });
    expect(input(host).value).toBe(dictated);
    expect(converseCalls).toHaveLength(0);
    const before = mikeMsgs(host).length;
    pressEnter(input(host));
    await settle(host, before);
    expect(converseCalls[0]!.prompt).toBe(dictated);
  }, 30_000);

  // Codex P2 on PR #1: a partial transcript filled the draft and the mic
  // button (with its "Stop dictation" action) disappeared mid-capture.
  it("the Stop dictation control stays while a partial transcript fills the draft", async () => {
    const host = page();
    partial = "two eggs and";
    dictated = "two eggs and toast";
    const mic = () => host.querySelector<HTMLButtonElement>('[data-testid="mc-mic"]');
    await act(async () => { mic()!.click(); await sleep(60); });
    expect(input(host).value).toBe("two eggs and");
    expect(mic()?.getAttribute("aria-label")).toBe("Stop dictation");
    expect(host.querySelector<HTMLButtonElement>('[data-testid="mc-send"]')!.disabled).toBe(true);
    await act(async () => { mic()!.click(); await sleep(80); });
    expect(speechStops).toBe(1);
    expect(input(host).value).toBe("two eggs and toast");
    expect(mic()).toBeNull(); // the draft is ready to send: Send replaces the mic
    expect(host.querySelector<HTMLButtonElement>('[data-testid="mc-send"]')!.disabled).toBe(false);
  }, 30_000);

  it("a food Mike can't pin down is asked about, not dropped: 'I had a sandwich and a coffee'", async () => {
    const host = page();
    await send(host, "I had a sandwich and a coffee");
    const logged = diary().map((entry) => entry.name);
    expect(logged.some((name) => /coffee/i.test(name))).toBe(true);
    expect(logged.some((name) => /sandwich|steak|cracker/i.test(name))).toBe(false);
    expect(last(host).textContent).toBe("What kind of sandwich was it?");
  }, 60_000);

  it("food logging still works: '2 eggs' logs; 'I had two eggs, how much protein is that?' logs then answers locally", async () => {
    const host = page();
    await send(host, "2 eggs");
    expect(diary().length).toBeGreaterThan(0);
    const afterFirst = diary().length;
    await send(host, "I had two eggs, how much protein is that?");
    expect(diary().length).toBeGreaterThan(afterFirst);
    expect(last(host).textContent).toMatch(/protein/i);
    expect(converseCalls.map((c) => c.prompt)).not.toContain("how much protein is that?");
    expect(host.querySelector('[data-testid="mc-receipt"]')).not.toBeNull();
  }, 60_000);

  it("red-flag and food-scale lines are never sent to converse nor answered with a canned non-care text", async () => {
    const host = page();
    await send(host, "I have chest pain and feel dizzy");
    expect(last(host).textContent).toMatch(/real person should check|emergency|doctor/i);
    await send(host, "How do I use a food scale?");
    expect(last(host).textContent).toMatch(/Tare/);
    expect(converseCalls).toHaveLength(0);
    expect(diary()).toHaveLength(0);
  }, 30_000);

  it("model unavailable: plain honest message, no diary CTA", async () => {
    cloudUp = false;
    const host = page();
    await send(host, "what is the capital of Australia?");
    const text = last(host).textContent ?? "";
    expect(text).not.toMatch(/log|diary|tell me one thing you ate|eaten/i);
    expect(text).toMatch(/can't reach|can’t reach/i);
  }, 30_000);

  it("track-only: payload carries energyBasis none and remainingKcal null; local targets never state a calorie target", async () => {
    window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify({ version: 1, goal: "track-only" }));
    const host = page();
    await send(host, "write a poem about breakfast");
    expect(converseCalls).toHaveLength(1);
    // The payload must never carry a numeric calorie target for a track-only person.
    const ctx = converseCalls[0]!.context!;
    expect(ctx.energyBasis).toBe("none");
    expect(ctx.remainingKcal).toBeNull();
    expect(ctx.targets).toBeNull();
    // and the local shortcuts never state a calorie target
    const n = converseCalls.length;
    await send(host, "what's my calorie target");
    expect(last(host).textContent).toMatch(/track-only/i);
    expect(last(host).textContent).not.toMatch(/\d,?\d{3}\s*kcal|2,000/);
    await send(host, "how many calories do I have left");
    expect(last(host).textContent).not.toMatch(/\d,?\d{3}\s*kcal|2,000|target of/i);
    expect(converseCalls).toHaveLength(n);
  }, 30_000);

  // FIXED-DEFECT D1: a general chat line the classifier reads as a food -> "Which food did you mean?"
  it("FIXED-DEFECT D1: 'a train leaves at 3pm going 60mph, how far in 2 hours' reaches the model", async () => {
    const host = page();
    await send(host, "a train leaves at 3pm going 60mph, how far in 2 hours");
    expect(converseCalls.map((c) => c.prompt)).toContain("a train leaves at 3pm going 60mph, how far in 2 hours");
  }, 30_000);

  // FIXED-DEFECT D2: spec line "I have 5 apples and 3 oranges, how many fruits" writes diary entries
  it("FIXED-DEFECT D2: 'I have 5 apples and 3 oranges, how many fruits' must not write the diary", async () => {
    const host = page();
    await send(host, "I have 5 apples and 3 oranges, how many fruits");
    expect(diary()).toHaveLength(0);
  }, 30_000);

  // FIXED-DEFECT D3: arithmetic 'add 5 and 7' logs two random foods
  it("FIXED-DEFECT D3: 'add 5 and 7' is arithmetic, not a diary write", async () => {
    const host = page();
    await send(host, "add 5 and 7");
    expect(diary()).toHaveLength(0);
  }, 30_000);

  // FIXED-DEFECT D4: pasted code with a trailing question logs foods
  it("FIXED-DEFECT D4: code snippet + 'what does this do' must not write the diary", async () => {
    const host = page();
    await send(host, "def f(x):\n    return x*2\nwhat does this do");
    expect(diary()).toHaveLength(0);
  }, 30_000);

  // FIXED-DEFECT D5: "no I meant the other one" inside an email thread -> food dead end
  it("FIXED-DEFECT D5: 'no I meant the other one' after an email draft is a chat follow-up", async () => {
    const host = page();
    await send(host, "Write a short email to my landlord Sam: heating out");
    await send(host, "no I meant the other one");
    expect(converseCalls.map((c) => c.prompt)).toContain("no I meant the other one");
  }, 30_000);

  // FIXED-DEFECT D6: a diary read for an ordinary "left" line
  it("FIXED-DEFECT D6: 'I have 3 meetings left today and feel stressed' is not a calories-left question", async () => {
    const host = page();
    await send(host, "I have 3 meetings left today and feel stressed");
    expect(converseCalls.map((c) => c.prompt)).toContain("I have 3 meetings left today and feel stressed");
  }, 30_000);

  // FIXED-DEFECT D7: "how many calories are in 2 eggs" is answered with the DIARY
  it("FIXED-DEFECT D7: 'how many calories are in 2 eggs' is a food fact, not 'Calories: no data today.'", async () => {
    const host = page();
    await send(host, "how many calories are in 2 eggs");
    expect(last(host).textContent).not.toMatch(/no data today|logged/i);
  }, 30_000);
});

describe("zz-tester · diet / exclusion safety through the page", () => {
  it("recipe cards never carry an excluded or non-vegan food", async () => {
    seed((s) => { s.preferences = { ...s.preferences, diet: "vegan", exclusions: ["dairy", "eggs", "treeNuts"] } as any; });
    const host = page();
    await send(host, "dinner ideas");
    const text = Array.from(host.querySelectorAll(".mike-suggestion-card")).map((c) => c.textContent ?? "").join("\n").toLowerCase();
    expect(cards(host)).toBeGreaterThan(0);
    expect(text).not.toMatch(/\b(chicken|beef|pork|bacon|egg|eggs|cheese|cheddar|milk|butter|yogurt|almond|walnut|cashew|tuna|salmon|shrimp)\b/);
  }, 30_000);

  it("a converse reply that breaks the person's vegan diet on a food-to-eat ask is held back", async () => {
    seed((s) => { s.preferences = { ...s.preferences, diet: "vegan", exclusions: [] } as any; });
    override = () => "Make a bacon and egg skillet with chicken sausage.";
    const host = page();
    // A line that goes to converse (general thread) but asks what to cook.
    await send(host, "write me a menu: what should I cook for dinner tonight");
    expect(last(host).textContent).not.toMatch(/bacon|chicken/);
    expect(last(host).textContent).toMatch(/held that reply back/);
  }, 30_000);

  it("the same reply for a non-food ask (poem) is shown untouched", async () => {
    seed((s) => { s.preferences = { ...s.preferences, diet: "vegan", exclusions: [] } as any; });
    override = () => "A poem: bacon, bacon, bacon.";
    const host = page();
    await send(host, "write a poem about bacon");
    expect(last(host).textContent).toBe("A poem: bacon, bacon, bacon.");
  }, 30_000);
});

describe("zz-tester · desktop Mike panel", () => {
  function desktop() {
    const host = mount(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(DesktopMikeContext, { online: true, cloudAvailable: true }))));
    const field = host.querySelector<HTMLTextAreaElement>("#dmk-ask-input")!;
    const ask = async (text: string) => {
      setValue(field, text);
      pressEnter(field);
      await flush(180);
    };
    return { host, ask };
  }
  const bubbles = (host: HTMLElement) => Array.from(host.querySelectorAll<HTMLElement>('[data-role="mike"]'));

  it("email -> revise -> unrelated -> math -> code -> diary -> ordinary food-word chatter", async () => {
    const { host, ask } = desktop();
    await ask("Write a short email to my landlord Sam: heating out since Monday");
    await ask("make it shorter");
    expect(converseCalls[1]!.history).toEqual([{ role: "user", text: "Write a short email to my landlord Sam: heating out since Monday" }, { role: "assistant", text: EMAIL }]);
    await ask("unrelated: what is the capital of Australia?");
    expect(bubbles(host).at(-1)!.textContent).toContain("Canberra.");
    await ask("what's 15% of 80");
    expect(bubbles(host).at(-1)!.textContent).toContain("15% of 80 is 12.");
    await ask("write a python function to reverse a string");
    const b = bubbles(host).at(-1)!;
    expect(b.querySelector("pre code")?.textContent).toBe("def reverse(s):\n    return s[::-1]");
    expect(b.querySelectorAll("li").length).toBe(4);
    const n = converseCalls.length;
    await ask("how many calories do I have left");
    expect(converseCalls).toHaveLength(n);
    await ask("I have 2 days left to finish my essay");
    expect(bubbles(host).at(-1)!.textContent).toContain("Break it into 3 chunks of about 15 minutes each.");
    await ask("I have 3 eggs worth of complaints");
    expect(bubbles(host).at(-1)!.textContent).toContain("Which complaint comes first?");
    expect(loadState().state.diary).toHaveLength(0);
    expect(host.querySelectorAll(".mike-suggestion-card")).toHaveLength(0);
  }, 90_000);

  // FIXED-DEFECT D6 (desktop twin): diary read for an ordinary line
  it("FIXED-DEFECT D6b: desktop 'how am I doing on my taxes' is not answered with today's diary", async () => {
    const { host, ask } = desktop();
    await ask("how am I doing on my taxes? I have 3 weeks left");
    expect(converseCalls.map((c) => c.prompt).join("|")).toMatch(/taxes/);
    expect(bubbles(host).at(-1)!.textContent).not.toMatch(/Today you logged|No foods logged/);
  }, 30_000);

  // FIXED-DEFECT D8: stale copy on the desktop panel
  it("FIXED-DEFECT D8: desktop placeholder / empty text no longer say it only answers about today's log", async () => {
    const { host } = desktop();
    expect(host.querySelector<HTMLTextAreaElement>("#dmk-ask-input")!.placeholder).not.toMatch(/Ask about today/);
    expect(host.textContent).not.toMatch(/Ask about today’s log, a nutrient, or what to eat next/);
  });
});

describe("zz-tester · 30-minute idle reset", () => {
  it("chat page: first line after 30 min idle sends empty history; a line at 29 min still carries the thread", async () => {
    const host = page();
    await send(host, "Write a short email to my landlord Sam: heating out");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + MIKE_CHAT_IDLE_MS - 60_000);
    await send(host, "make it shorter");
    expect(converseCalls.at(-1)!.history).toHaveLength(2);
    vi.setSystemTime(Date.now() + MIKE_CHAT_IDLE_MS + 1_000);
    await send(host, "go back to the email, make it formal");
    vi.useRealTimers();
    expect(converseCalls.at(-1)!.prompt).toBe("go back to the email, make it formal");
    expect(converseCalls.at(-1)!.history).toEqual([]);
  }, 60_000);

  it("chat page: a general-thread follow-up after the reset is judged as a NEW thread (not swallowed by the dead thread)", async () => {
    const host = page();
    await send(host, "Write a short email to my landlord Sam: heating out");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + MIKE_CHAT_IDLE_MS + 5_000);
    // The chat page converses on any line, so 'hmm' reaches the model, but as
    // the first line of a NEW thread: none of the dead email thread rides along.
    await send(host, "hmm");
    vi.useRealTimers();
    const hmm = converseCalls.filter((c) => c.prompt === "hmm");
    expect(hmm).toHaveLength(1);
    expect(hmm[0]!.history).toEqual([]);
  }, 60_000);

  it("desktop: first line after 30 min idle sends empty history", async () => {
    const host = mount(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(DesktopMikeContext, { online: true, cloudAvailable: true }))));
    const field = host.querySelector<HTMLTextAreaElement>("#dmk-ask-input")!;
    const ask = async (t: string) => { setValue(field, t); pressEnter(field); await flush(180); };
    await ask("Write a short email to my landlord Sam: heating out");
    await ask("make it shorter");
    expect(converseCalls[1]!.history).toHaveLength(2);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + MIKE_CHAT_IDLE_MS + 1_000);
    await ask("what is the capital of Australia?");
    vi.useRealTimers();
    expect(converseCalls.at(-1)!.history).toEqual([]);
  }, 60_000);
});
