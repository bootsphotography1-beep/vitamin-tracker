import { describe, expect, it } from "vitest";
import { restCue, restProgress, secondsLeft, startRest } from "../src/lib/train/rest";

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
