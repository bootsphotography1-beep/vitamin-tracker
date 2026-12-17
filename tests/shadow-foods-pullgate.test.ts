import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SUGGESTION_PULL_MIN_INTERVAL_MS, createSuggestionPullGate } from "../src/lib/shadowFoods";

/* S3 · review D4: the suggestions pull is throttled for focus, visibility, online and retry runs (at most one completed
 * pull a minute, never two at once). Sign-in, a manual refresh and a realtime nudge always pull. Fake timers, no network. */

const START = new Date(2026, 11, 5, 12, 0, 0).getTime();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
});

afterEach(() => {
  vi.useRealTimers();
});

/** A pull the test settles by hand, so in-flight time can be simulated. */
function controlledPull() {
  const pulls: Array<{ resolve: () => void; reject: (error: unknown) => void }> = [];
  const pull = vi.fn(
    () =>
      new Promise<unknown>((resolve, reject) => {
        pulls.push({ resolve: () => resolve(undefined), reject });
      }),
  );
  return { pull, pulls };
}

const flush = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

describe("createSuggestionPullGate · the throttle", () => {
  it("the window is one minute", () => {
    expect(SUGGESTION_PULL_MIN_INTERVAL_MS).toBe(60_000);
  });

  it("a focus run after a completed pull is refused until 60 s have passed since that pull completed", async () => {
    const { pull, pulls } = controlledPull();
    const gate = createSuggestionPullGate({ pull, now: () => Date.now() });
    expect(gate.request("focus")).toBe(true);
    pulls[0].resolve();
    await flush();

    vi.setSystemTime(START + 59_999);
    expect(gate.request("focus")).toBe(false);
    expect(gate.request("visibility")).toBe(false);
    expect(gate.request("online")).toBe(false);
    expect(gate.request("retry")).toBe(false);
    expect(pull).toHaveBeenCalledTimes(1);

    vi.setSystemTime(START + 60_000);
    expect(gate.request("focus")).toBe(true);
    expect(pull).toHaveBeenCalledTimes(2);
  });

  it("the 60 s are counted from the pull's COMPLETION, not from when it started", async () => {
    const { pull, pulls } = controlledPull();
    const gate = createSuggestionPullGate({ pull, now: () => Date.now() });
    gate.request("focus");
    vi.setSystemTime(START + 30_000); // the pull takes 30 s
    pulls[0].resolve();
    await flush();

    vi.setSystemTime(START + 60_000); // 30 s after completion: still refused
    expect(gate.request("visibility")).toBe(false);
    vi.setSystemTime(START + 90_000); // 60 s after completion
    expect(gate.request("visibility")).toBe(true);
  });

  it("no second throttled pull starts while one is in flight, even after the window has passed", async () => {
    const { pull, pulls } = controlledPull();
    const gate = createSuggestionPullGate({ pull, now: () => Date.now() });
    expect(gate.request("focus")).toBe(true);
    vi.setSystemTime(START + 5 * 60_000);
    expect(gate.request("visibility")).toBe(false); // the focus pull is still on the wire
    pulls[0].resolve();
    await flush();
    expect(gate.request("visibility")).toBe(false); // completed just now
    vi.setSystemTime(START + 6 * 60_000);
    expect(gate.request("visibility")).toBe(true);
    expect(pull).toHaveBeenCalledTimes(2);
  });

  it("a refused request never calls the pull", async () => {
    const { pull, pulls } = controlledPull();
    const gate = createSuggestionPullGate({ pull, now: () => Date.now() });
    gate.request("focus");
    pulls[0].resolve();
    await flush();
    for (let i = 0; i < 10; i += 1) expect(gate.request("online")).toBe(false);
    expect(pull).toHaveBeenCalledTimes(1);
  });

  it("a failed pull counts as completed: the next throttled run waits the full minute, and the rejection is swallowed", async () => {
    const { pull, pulls } = controlledPull();
    const gate = createSuggestionPullGate({ pull, now: () => Date.now() });
    gate.request("focus");
    pulls[0].reject(new Error("503"));
    await flush(); // an unhandled rejection would fail this test run
    vi.setSystemTime(START + 30_000);
    expect(gate.request("focus")).toBe(false);
    vi.setSystemTime(START + 60_000);
    expect(gate.request("focus")).toBe(true);
  });

  it("a synchronous throw from the pull is also swallowed and still counts as completed", async () => {
    const gate = createSuggestionPullGate({
      pull: () => {
        throw new Error("boom");
      },
      now: () => Date.now(),
    });
    expect(gate.request("focus")).toBe(true);
    await flush();
    expect(gate.request("focus")).toBe(false);
  });

  it("honours a custom window", async () => {
    const { pull, pulls } = controlledPull();
    const gate = createSuggestionPullGate({ pull, now: () => Date.now(), minIntervalMs: 5_000 });
    gate.request("focus");
    pulls[0].resolve();
    await flush();
    vi.setSystemTime(START + 4_999);
    expect(gate.request("focus")).toBe(false);
    vi.setSystemTime(START + 5_000);
    expect(gate.request("focus")).toBe(true);
  });
});

describe("createSuggestionPullGate · the runs that are never throttled", () => {
  it("sign-in, manual refresh and realtime start a pull right after a completed one", async () => {
    const { pull, pulls } = controlledPull();
    const gate = createSuggestionPullGate({ pull, now: () => Date.now() });
    gate.request("focus");
    pulls[0].resolve();
    await flush();
    expect(gate.request("signin")).toBe(true);
    expect(gate.request("manual")).toBe(true);
    expect(gate.request("realtime")).toBe(true);
    expect(pull).toHaveBeenCalledTimes(4);
  });

  it("an unthrottled pull may overlap one in flight (the service keeps the newest result)", async () => {
    const { pull } = controlledPull();
    const gate = createSuggestionPullGate({ pull, now: () => Date.now() });
    expect(gate.request("focus")).toBe(true);
    expect(gate.request("manual")).toBe(true);
    expect(pull).toHaveBeenCalledTimes(2);
  });

  it("a completed manual pull starts the window too: a throttled run right after it is refused", async () => {
    const { pull, pulls } = controlledPull();
    const gate = createSuggestionPullGate({ pull, now: () => Date.now() });
    gate.request("manual");
    pulls[0].resolve();
    await flush();
    // the manual pull completed just now: the throttled run still waits the window
    expect(gate.request("focus")).toBe(false);
  });
});
