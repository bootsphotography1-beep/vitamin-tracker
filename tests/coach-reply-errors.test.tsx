// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { TrainingProvider } from "../src/components/train/TrainingContext";
import { CoachChat } from "../src/components/train/CoachChat";
import { AI_CONSENT_KEY } from "../src/lib/aiConsent";
import { AUTH_SESSION_KEY } from "../src/lib/supabaseAuth";
import { COACH_ENABLED, setCoachEnabled } from "../src/lib/mikeFeatures";
import type { CoachEvent } from "../src/lib/llmGateway";
import { GatewayError } from "../src/lib/llmGateway";

/* ------------------------------------------------------------------ */
/* Mock coachStream so each test controls the exact event sequence.    */
/* ------------------------------------------------------------------ */

const coachStreamMock = vi.fn();
vi.mock("../src/lib/llmGateway", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/llmGateway")>();
  return {
    ...actual,
    coachStream: (...args: unknown[]) => coachStreamMock(...args),
  };
});

/** Build an async generator that yields the given events then returns (EOF). */
function streamOf(events: CoachEvent[]): AsyncGenerator<CoachEvent> {
  return (async function* () {
    for (const event of events) yield event;
  })();
}

/* ------------------------------------------------------------------ */
/* Render harness                                                      */
/* ------------------------------------------------------------------ */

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
  return createElement(
    PremiumProvider,
    null,
    createElement(AppStateProvider, null, createElement(TrainingProvider, { suspended: false }, ...children)),
  );
}

const sleep = (ms: number) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

async function flush(ms = 60) {
  await act(async () => {
    await sleep(ms);
  });
}

function setValue(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function click(el: Element | null) {
  expect(el).not.toBeNull();
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function textarea(host: HTMLElement): HTMLTextAreaElement {
  return host.querySelector<HTMLTextAreaElement>("textarea[aria-label='Message Coach']")!;
}

function sendButton(host: HTMLElement): HTMLButtonElement {
  return host.querySelector<HTMLButtonElement>("button[aria-label='Send']")!;
}

function errorText(host: HTMLElement): string {
  return host.querySelector(".coach-error")?.textContent ?? "";
}

function userTurns(host: HTMLElement): NodeListOf<Element> {
  return host.querySelectorAll(".coach-me");
}

function coachTurns(host: HTMLElement): NodeListOf<Element> {
  return host.querySelectorAll(".coach-coach");
}

function coachBubbleText(host: HTMLElement): string {
  const bubbles = host.querySelectorAll(".coach-coach .coach-bubble");
  return Array.from(bubbles).map(b => b.textContent ?? "").join("");
}

async function sendMessage(host: HTMLElement, text: string, wait = 120) {
  setValue(textarea(host), text);
  click(sendButton(host));
  await flush(wait);
}

/* ------------------------------------------------------------------ */
/* Setup                                                               */
/* ------------------------------------------------------------------ */

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  setCoachEnabled(COACH_ENABLED);
  // Sign in with a real (non-local) token and grant cloud AI consent so the
  // component proceeds past the gateway-availability check.
  localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify({
    accessToken: "header.payload.signature",
    refreshToken: "refresh",
    expiresAt: Date.now() + 3_600_000,
    user: { id: "user-1", email: "person@example.test" },
  }));
  localStorage.setItem(AI_CONSENT_KEY, "granted");
  coachStreamMock.mockReset();
});

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted = undefined;
  vi.unstubAllGlobals();
  localStorage.clear();
  document.body.innerHTML = "";
});

/* ------------------------------------------------------------------ */
/* Tests                                                               */
/* ------------------------------------------------------------------ */

describe("CoachChat stream terminal handling", () => {
  it("shows a complete reply when the stream ends with a done event", async () => {
    coachStreamMock.mockResolvedValue(streamOf([
      { type: "delta", text: "Keep your" },
      { type: "delta", text: " chest up." },
      { type: "done", model: "m" },
    ]));
    const host = mount(withProviders(createElement(CoachChat)));
    await sendMessage(host, "How do I improve my squat form?");
    expect(errorText(host)).toBe("");
    expect(coachBubbleText(host)).toContain("Keep your chest up.");
    expect(userTurns(host)).toHaveLength(1);
    expect(coachTurns(host)).toHaveLength(1);
    // Input is cleared after a successful send.
    expect(textarea(host).value).toBe("");
  });

  it("treats a delta followed by EOF (no done) as a cut-off reply, not a success", async () => {
    coachStreamMock.mockResolvedValue(streamOf([
      { type: "delta", text: "To improve your squat, focus on" },
      // Stream ends here — no done, no retract, no error.
    ]));
    const host = mount(withProviders(createElement(CoachChat)));
    await sendMessage(host, "How do I improve my squat form?");
    // The partial text must not be presented as a complete answer.
    expect(coachBubbleText(host)).not.toContain("To improve your squat");
    expect(errorText(host)).toContain("cut off");
    // Both the failed user turn and the partial coach reply are removed.
    expect(userTurns(host)).toHaveLength(0);
    expect(coachTurns(host)).toHaveLength(0);
    // The message is restored to the input for retry.
    expect(textarea(host).value).toBe("How do I improve my squat form?");
  });

  it("treats an empty stream (EOF with no events) as no answer", async () => {
    coachStreamMock.mockResolvedValue(streamOf([]));
    const host = mount(withProviders(createElement(CoachChat)));
    await sendMessage(host, "What should I train today?");
    expect(errorText(host)).toContain("didn’t answer");
    expect(userTurns(host)).toHaveLength(0);
    expect(coachTurns(host)).toHaveLength(0);
    expect(textarea(host).value).toBe("What should I train today?");
  });

  it("treats a done event with zero deltas as no answer, not a silent success", async () => {
    coachStreamMock.mockResolvedValue(streamOf([
      { type: "done", model: "m" },
    ]));
    const host = mount(withProviders(createElement(CoachChat)));
    await sendMessage(host, "How do I improve my squat form?");
    expect(errorText(host)).toBe("Coach didn’t answer. Try again.");
    expect(userTurns(host)).toHaveLength(0);
    expect(coachTurns(host)).toHaveLength(0);
    expect(coachBubbleText(host)).toBe("");
    expect(textarea(host).value).toBe("How do I improve my squat form?");
  });

  it("treats a done event after whitespace-only deltas as no answer", async () => {
    coachStreamMock.mockResolvedValue(streamOf([
      { type: "delta", text: "   " },
      { type: "delta", text: "\n\t " },
      { type: "done", model: "m" },
    ]));
    const host = mount(withProviders(createElement(CoachChat)));
    await sendMessage(host, "What should I train today?");
    expect(errorText(host)).toBe("Coach didn’t answer. Try again.");
    expect(userTurns(host)).toHaveLength(0);
    expect(coachTurns(host)).toHaveLength(0);
    expect(coachBubbleText(host)).toBe("");
    expect(textarea(host).value).toBe("What should I train today?");
  });

  it("treats a retract with empty text as no answer", async () => {
    coachStreamMock.mockResolvedValue(streamOf([
      { type: "delta", text: "unsafe content" },
      { type: "retract", text: "   " },
    ]));
    const host = mount(withProviders(createElement(CoachChat)));
    await sendMessage(host, "How do I improve my squat form?");
    expect(errorText(host)).toBe("Coach didn’t answer. Try again.");
    expect(userTurns(host)).toHaveLength(0);
    expect(coachTurns(host)).toHaveLength(0);
    expect(coachBubbleText(host)).not.toContain("unsafe content");
    expect(textarea(host).value).toBe("How do I improve my squat form?");
  });

  it("preserves an explicit server error message instead of overwriting it", async () => {
    coachStreamMock.mockResolvedValue(streamOf([
      { type: "error", code: "rate_limit", message: "You’ve reached today’s limit. It resets tomorrow." },
    ]));
    const host = mount(withProviders(createElement(CoachChat)));
    await sendMessage(host, "How do I improve my squat form?");
    // The server's explicit message is shown, not a generic fallback.
    expect(errorText(host)).toBe("You’ve reached today’s limit. It resets tomorrow.");
    expect(errorText(host)).not.toContain("didn’t answer");
    // The incomplete coach reply is dropped.
    expect(coachTurns(host)).toHaveLength(0);
    // The user's message is kept visible in the conversation.
    expect(userTurns(host)).toHaveLength(1);
    expect(userTurns(host)[0].textContent).toContain("How do I improve my squat form?");
    // The message is also restored to the input for retry.
    expect(textarea(host).value).toBe("How do I improve my squat form?");
  });

  it("preserves a server error that arrives after partial deltas", async () => {
    coachStreamMock.mockResolvedValue(streamOf([
      { type: "delta", text: "Partial advice…" },
      { type: "error", code: "aborted", message: "The model stopped unexpectedly. Try again." },
    ]));
    const host = mount(withProviders(createElement(CoachChat)));
    await sendMessage(host, "How do I improve my squat form?");
    // The server's error is preserved.
    expect(errorText(host)).toBe("The model stopped unexpectedly. Try again.");
    // The partial coach text is not presented as complete.
    expect(coachBubbleText(host)).not.toContain("Partial advice");
    expect(coachTurns(host)).toHaveLength(0);
    // The user's message stays visible.
    expect(userTurns(host)).toHaveLength(1);
  });

  it("handles a retract event as a complete, safe reply", async () => {
    coachStreamMock.mockResolvedValue(streamOf([
      { type: "delta", text: "unsafe content" },
      { type: "retract", text: "That one is for your doctor or a registered dietitian." },
    ]));
    const host = mount(withProviders(createElement(CoachChat)));
    await sendMessage(host, "How do I improve my squat form?");
    expect(errorText(host)).toBe("");
    expect(coachBubbleText(host)).toContain("That one is for your doctor");
    expect(coachBubbleText(host)).not.toContain("unsafe content");
    expect(userTurns(host)).toHaveLength(1);
    expect(coachTurns(host)).toHaveLength(1);
  });

  it("handles a network error by removing failed turns and restoring the message", async () => {
    coachStreamMock.mockRejectedValue(new GatewayError("You’re offline. Check your connection and try again.", 0, "network"));
    const host = mount(withProviders(createElement(CoachChat)));
    await sendMessage(host, "How do I improve my squat form?");
    expect(errorText(host)).toContain("offline");
    expect(userTurns(host)).toHaveLength(0);
    expect(coachTurns(host)).toHaveLength(0);
    expect(textarea(host).value).toBe("How do I improve my squat form?");
  });

  it("handles a generic network failure with a sentence-case fallback", async () => {
    coachStreamMock.mockRejectedValue(new TypeError("fetch failed"));
    const host = mount(withProviders(createElement(CoachChat)));
    await sendMessage(host, "How do I improve my squat form?");
    expect(errorText(host)).toBe("Coach couldn’t answer. Try again.");
    expect(userTurns(host)).toHaveLength(0);
    expect(textarea(host).value).toBe("How do I improve my squat form?");
  });

  it("handles the gateway being unavailable (null stream)", async () => {
    coachStreamMock.mockResolvedValue(null);
    const host = mount(withProviders(createElement(CoachChat)));
    await sendMessage(host, "How do I improve my squat form?");
    expect(errorText(host)).toContain("signed in with cloud AI");
    expect(userTurns(host)).toHaveLength(0);
    expect(coachTurns(host)).toHaveLength(0);
    expect(textarea(host).value).toBe("How do I improve my squat form?");
  });

  it("shows the tool indicator when a tool event arrives before done", async () => {
    coachStreamMock.mockResolvedValue(streamOf([
      { type: "tool", name: "get_recent_workouts" },
      { type: "delta", text: "You benched 3 times this week." },
      { type: "done", model: "m" },
    ]));
    const host = mount(withProviders(createElement(CoachChat)));
    await sendMessage(host, "How often did I bench?");
    expect(errorText(host)).toBe("");
    expect(host.querySelector(".coach-tools")?.textContent).toContain("Checked recent workouts");
    expect(coachBubbleText(host)).toContain("You benched 3 times this week.");
  });
});

describe("CoachChat retry behaviour", () => {
  it("does not duplicate the user turn when retrying after a cut-off reply", async () => {
    // First attempt: premature EOF.
    coachStreamMock.mockResolvedValueOnce(streamOf([
      { type: "delta", text: "Partial…" },
    ]));
    const host = mount(withProviders(createElement(CoachChat)));
    await sendMessage(host, "How do I improve my squat form?");
    expect(errorText(host)).toContain("cut off");
    expect(userTurns(host)).toHaveLength(0);

    // Retry: the message was restored to the input. Send again.
    coachStreamMock.mockResolvedValueOnce(streamOf([
      { type: "delta", text: "Keep your chest up." },
      { type: "done", model: "m" },
    ]));
    click(sendButton(host));
    await flush(120);

    expect(errorText(host)).toBe("");
    // Exactly one user turn — no duplicate from the failed attempt.
    expect(userTurns(host)).toHaveLength(1);
    expect(userTurns(host)[0].textContent).toContain("How do I improve my squat form?");
    expect(coachBubbleText(host)).toContain("Keep your chest up.");
  });

  it("does not overwrite new typing when restoring after an empty done", async () => {
    coachStreamMock.mockResolvedValue(streamOf([
      { type: "done", model: "m" },
    ]));
    const host = mount(withProviders(createElement(CoachChat)));
    await sendMessage(host, "How do I improve my squat form?");
    expect(errorText(host)).toBe("Coach didn’t answer. Try again.");
    expect(textarea(host).value).toBe("How do I improve my squat form?");

    // The user edits the restored draft into something new, then sends again.
    // The second empty-done restore must not clobber the newer text.
    setValue(textarea(host), "What about my bench?");
    coachStreamMock.mockResolvedValueOnce(streamOf([
      { type: "done", model: "m" },
    ]));
    click(sendButton(host));
    await flush(120);

    expect(errorText(host)).toBe("Coach didn’t answer. Try again.");
    expect(textarea(host).value).toBe("What about my bench?");
    expect(userTurns(host)).toHaveLength(0);
  });

  it("does not overwrite text the user is already typing when restoring a failed message", async () => {
    coachStreamMock.mockResolvedValue(streamOf([
      { type: "delta", text: "Partial…" },
    ]));
    const host = mount(withProviders(createElement(CoachChat)));
    await sendMessage(host, "How do I improve my squat form?");
    expect(errorText(host)).toContain("cut off");

    // The message was restored. Now the user starts typing something new
    // before the restore happens — the restore must not clobber it.
    // (In practice the restore already happened; this tests that a subsequent
    // send failure does not overwrite an in-progress draft.)
    setValue(textarea(host), "What about my bench?");
    coachStreamMock.mockResolvedValueOnce(streamOf([]));
    click(sendButton(host));
    await flush(120);

    // The new message failed too, and the input now holds the newer draft.
    expect(errorText(host)).toContain("didn’t answer");
    expect(textarea(host).value).toBe("What about my bench?");
  });

  it("keeps the user turn visible after a server error so the question is not lost", async () => {
    coachStreamMock.mockResolvedValue(streamOf([
      { type: "error", code: "rate_limit", message: "You’ve reached today’s limit. It resets tomorrow." },
    ]));
    const host = mount(withProviders(createElement(CoachChat)));
    await sendMessage(host, "How do I improve my squat form?");
    expect(errorText(host)).toBe("You’ve reached today’s limit. It resets tomorrow.");
    // The user's question remains in the conversation history.
    expect(userTurns(host)).toHaveLength(1);
    expect(userTurns(host)[0].textContent).toContain("How do I improve my squat form?");
  });

  it("unmounts cleanly during an active stream without errors", async () => {
    coachStreamMock.mockResolvedValue(streamOf([
      { type: "delta", text: "Starting to answer…" },
      { type: "done", model: "m" },
    ]));
    const host = mount(withProviders(createElement(CoachChat)));
    setValue(textarea(host), "How do I improve my squat form?");
    click(sendButton(host));
    // Unmount immediately, before the stream finishes processing.
    act(() => mounted?.root.unmount());
    mounted = undefined;
    document.body.innerHTML = "";
    // Let any pending async work settle — no errors should surface.
    await flush(120);
    expect(document.body.innerHTML).toBe("");
  });
});

describe("CoachChat copy constraints", () => {
  it("uses sentence case and never says 'on this device' in error messages", async () => {
    const scenarios: Array<{ events: CoachEvent[]; expected: string }> = [
      { events: [], expected: "Coach didn’t answer. Try again." },
      { events: [{ type: "delta", text: "x" }], expected: "Coach’s reply was cut off. Try again." },
      { events: [{ type: "done", model: "m" }], expected: "Coach didn’t answer. Try again." },
      { events: [{ type: "delta", text: "  " }, { type: "done", model: "m" }], expected: "Coach didn’t answer. Try again." },
      { events: [{ type: "retract", text: "" }], expected: "Coach didn’t answer. Try again." },
    ];
    for (const { events, expected } of scenarios) {
      coachStreamMock.mockResolvedValueOnce(streamOf(events));
      const host = mount(withProviders(createElement(CoachChat)));
      await sendMessage(host, "How do I improve my squat form?");
      const err = errorText(host);
      expect(err).toBe(expected);
      expect(err).not.toMatch(/on this device/i);
      // Sentence case: first letter capitalized, no ALL CAPS words.
      expect(err[0]).toBe(err[0].toUpperCase());
      expect(err).not.toMatch(/\b[A-Z]{2,}\b/);
      act(() => mounted?.root.unmount());
      mounted = undefined;
      document.body.innerHTML = "";
    }
  });
});
