import { describe, expect, it } from "vitest";
import { adjustRest, REST_STEP, restCue, restProgress, secondsLeft, startRest, type RestTimer } from "../src/lib/train/rest";

describe("secondsLeft", () => {
  const endAt = 100_000;

  it("rounds up to the next whole second", () => {
    expect(secondsLeft(endAt, endAt - 90_500)).toBe(91);
    expect(secondsLeft(endAt, endAt - 90_001)).toBe(91);
    expect(secondsLeft(endAt, endAt - 90_000)).toBe(90);
    expect(secondsLeft(endAt, endAt - 1_500)).toBe(2);
    expect(secondsLeft(endAt, endAt - 1_000)).toBe(1);
    expect(secondsLeft(endAt, endAt - 999)).toBe(1);
    expect(secondsLeft(endAt, endAt - 1)).toBe(1);
  });

  it("is 0 at and after the end, never negative", () => {
    expect(secondsLeft(endAt, endAt)).toBe(0);
    expect(secondsLeft(endAt, endAt + 5_000)).toBe(0);
  });
});

describe("restProgress", () => {
  const endAt = 100_000;

  it("goes 1 at the start to 0 at the end", () => {
    expect(restProgress(endAt, 90, endAt - 90_000)).toBe(1);
    expect(restProgress(endAt, 90, endAt - 45_000)).toBeCloseTo(0.5, 10);
    expect(restProgress(endAt, 90, endAt)).toBe(0);
  });

  it("clamps above 1 and below 0", () => {
    expect(restProgress(endAt, 90, endAt - 180_000)).toBe(1);
    expect(restProgress(endAt, 90, endAt + 10_000)).toBe(0);
  });

  it("is 0 when seconds <= 0", () => {
    expect(restProgress(endAt, 0, endAt - 5_000)).toBe(0);
    expect(restProgress(endAt, -10, endAt - 5_000)).toBe(0);
  });
});

describe("restCue", () => {
  it("ticks when crossing 3 s, 2 s and 1 s", () => {
    expect(restCue(3_100, 3_000)).toBe("tick");
    expect(restCue(3_001, 2_999)).toBe("tick");
    expect(restCue(2_100, 2_000)).toBe("tick");
    expect(restCue(1_100, 1_000)).toBe("tick");
  });

  it("no cue when no mark is crossed", () => {
    expect(restCue(5_000, 4_000)).toBeNull();
    expect(restCue(2_500, 2_100)).toBeNull();
    expect(restCue(1_500, 1_100)).toBeNull();
  });

  it("rings the bell at 0", () => {
    expect(restCue(500, 0)).toBe("bell");
    expect(restCue(500, -100)).toBe("bell");
    expect(restCue(1_000, 0)).toBe("bell");
    expect(restCue(4_000, 0)).toBe("bell");
    expect(restCue(90_000, -1_500)).toBe("bell"); // up to 1.5 s late still bells
  });

  it("nothing when time goes backwards or does not move", () => {
    expect(restCue(2_000, 3_000)).toBeNull();
    expect(restCue(2_000, 2_000)).toBeNull();
    expect(restCue(0, -500)).toBeNull();
    expect(restCue(-100, -200)).toBeNull();
  });

  it("a jump over several marks gives a single cue, not a burst", () => {
    // Crosses 3, 2 and 1 in one step: exactly one tick.
    expect(restCue(3_500, 900)).toBe("tick");
    expect(restCue(9_000, 500)).toBe("tick");
    // Straight to the end within the long-jump window: exactly one bell.
    expect(restCue(3_500, 0)).toBe("bell");
  });

  it("a long jump past the end (app was hidden) gives no burst", () => {
    // The bell only rings within 1.5 s of the end; coming back later is silent.
    expect(restCue(90_000, -30_000)).toBeNull();
    expect(restCue(5_000, -1_501)).toBeNull();
    expect(restCue(2_000, -5_000)).toBeNull();
  });
});

describe("startRest", () => {
  it("startRest(0) and negative seconds give undefined", () => {
    expect(startRest("r1", 0, 1_000)).toBeUndefined();
    expect(startRest("r1", -5, 1_000)).toBeUndefined();
  });

  it("positive seconds build a timer ending now + seconds", () => {
    expect(startRest("r1", 90, 1_000)).toEqual({ id: "r1", seconds: 90, endAt: 91_000 });
  });
});

describe("adjustRest", () => {
  const now = 1_000_000;
  /** A timer with 90 s left at `now`, the common case after completing a set. */
  const timer: RestTimer = { id: "row-1", endAt: now + 90_000, seconds: 90 };

  it("+15 and -15 move endAt and seconds together by the step", () => {
    const up = adjustRest(timer, REST_STEP, now)!;
    expect(up.endAt).toBe(timer.endAt + 15_000);
    expect(up.seconds).toBe(timer.seconds + 15);
    const down = adjustRest(timer, -REST_STEP, now)!;
    expect(down.endAt).toBe(timer.endAt - 15_000);
    expect(down.seconds).toBe(timer.seconds - 15);
  });

  it("-15 with 15 s or less left returns undefined (the rest is over)", () => {
    // Exactly 15 s left: taking 15 off ends it.
    expect(adjustRest({ id: "r", endAt: now + 15_000, seconds: 90 }, -REST_STEP, now)).toBeUndefined();
    // 10 s left.
    expect(adjustRest({ id: "r", endAt: now + 10_000, seconds: 90 }, -REST_STEP, now)).toBeUndefined();
    // 1 s left.
    expect(adjustRest({ id: "r", endAt: now + 1_000, seconds: 90 }, -REST_STEP, now)).toBeUndefined();
    // Already past the end.
    expect(adjustRest({ id: "r", endAt: now, seconds: 90 }, -REST_STEP, now)).toBeUndefined();
  });

  it("-15 with just over 15 s left keeps a running timer", () => {
    const result = adjustRest({ id: "r", endAt: now + 16_000, seconds: 90 }, -REST_STEP, now)!;
    expect(result.endAt).toBe(now + 1_000);
    expect(result.seconds).toBeGreaterThanOrEqual(1);
  });

  it("never schedules the end beyond 3599 s from now", () => {
    const far = { id: "r", endAt: now + 3_599_000, seconds: 3599 };
    const result = adjustRest(far, REST_STEP, now)!;
    expect(result.endAt).toBe(now + 3_599_000);
    expect(result.seconds).toBe(3599);
    expect(result.endAt - now).toBeLessThanOrEqual(3_599_000);
    // Even a huge delta clamps to the same ceiling.
    const huge = adjustRest(timer, 100_000, now)!;
    expect(huge.endAt).toBe(now + 3_599_000);
  });

  it("preserves elapsed time when only part of a step fits and never revives an expired rest", () => {
    const capped = adjustRest({ ...timer, seconds: 3599, endAt: now + 3_596_000 }, REST_STEP, now)!;
    expect(capped.endAt - capped.seconds * 1000).toBe(now - 3000);
    expect(adjustRest({ ...timer, endAt: now - 1 }, REST_STEP, now)).toBeUndefined();
  });

  it("seconds is never less than the time actually left", () => {
    // A timer whose `seconds` understates the real time left (e.g. after a
    // previous adjustment): the result still covers the true remaining time.
    const short = { id: "r", endAt: now + 80_000, seconds: 10 };
    const result = adjustRest(short, -REST_STEP, now)!;
    expect(result.seconds).toBeGreaterThanOrEqual(secondsLeft(result.endAt, now));
    // And after adding time too.
    const up = adjustRest(short, REST_STEP, now)!;
    expect(up.seconds).toBeGreaterThanOrEqual(secondsLeft(up.endAt, now));
  });

  it("keeps the timer id unchanged", () => {
    expect(adjustRest(timer, REST_STEP, now)!.id).toBe(timer.id);
    expect(adjustRest(timer, -REST_STEP, now)!.id).toBe(timer.id);
  });

  it("does not mutate the input timer", () => {
    const input: RestTimer = { id: "row-1", endAt: now + 90_000, seconds: 90 };
    const snapshot = { ...input };
    adjustRest(input, REST_STEP, now);
    adjustRest(input, -REST_STEP, now);
    expect(input).toEqual(snapshot);
  });
});
