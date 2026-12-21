import { describe, expect, it, vi } from "vitest";
import { rewardProgress, type RewardProgressInput } from "../src/lib/coach/reward";
import { FREE_DAILY_LIMITS, PREMIUM_ONLY_FEATURES, UNAVAILABLE_MESSAGES, WEB_PREMIUM_MESSAGES, gatePremiumFeature } from "../src/lib/premiumGate";

const DAY_MS = 86_400_000;

/** `count` consecutive local dates starting at `start` (YYYY-MM-DD). */
function range(start: string, count: number): string[] {
  const [year, month, day] = start.split("-").map(Number);
  const first = Date.UTC(year, month - 1, day);
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(first + i * DAY_MS);
    const y = String(date.getUTCFullYear()).padStart(4, "0");
    const m = String(date.getUTCMonth() + 1).padStart(2, "0");
    const d = String(date.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  });
}

const TODAY = "2026-12-15";
// Rolling 14-day window ending TODAY starts 2026-12-02 (inclusive).
const QUALIFYING_WORKOUTS = range("2026-12-02", 8); // 2026-12-02..09
const QUALIFYING_FOOD = range("2026-12-02", 10); // 2026-12-02..11

function base(overrides: Partial<RewardProgressInput> = {}): RewardProgressInput {
  return {
    today: TODAY,
    workouts: QUALIFYING_WORKOUTS,
    foodDays: QUALIFYING_FOOD,
    trialDays: [],
    subscriber: false,
    trial: false,
    ...overrides,
  };
}

describe("rewardProgress thresholds", () => {
  it("unlocks at exactly 8 workouts and 10 distinct food days, week from today to today+7 (exclusive)", () => {
    expect(rewardProgress(base())).toEqual({
      workouts: 8,
      foodDays: 10,
      unlock: true,
      active: true,
      until: "2026-12-22",
    });
  });

  it("does not unlock with 7 workouts", () => {
    expect(rewardProgress(base({ workouts: range("2026-12-02", 7) }))).toEqual({
      workouts: 7,
      foodDays: 10,
      unlock: false,
      active: false,
      until: null,
    });
  });

  it("does not unlock with 9 food days", () => {
    expect(rewardProgress(base({ foodDays: range("2026-12-02", 9) }))).toEqual({
      workouts: 8,
      foodDays: 9,
      unlock: false,
      active: false,
      until: null,
    });
  });

  it("counts several workouts on the same day as several workouts", () => {
    expect(rewardProgress(base({ workouts: Array(8).fill(TODAY) }))).toMatchObject({
      workouts: 8,
      unlock: true,
    });
  });

  it("counts duplicate food-day entries once (distinct days)", () => {
    const foodDays = [...range("2026-12-02", 9), "2026-12-02", "2026-12-05"];
    expect(rewardProgress(base({ foodDays }))).toEqual({
      workouts: 8,
      foodDays: 9,
      unlock: false,
      active: false,
      until: null,
    });
  });
});

describe("rewardProgress rolling window", () => {
  it("includes today-13 and excludes today-14 and future dates", () => {
    const result = rewardProgress(
      base({
        workouts: [...range("2026-12-02", 7), "2026-12-01", "2026-12-16"],
        foodDays: [...range("2026-12-02", 9), "2026-12-01", "2026-12-16"],
      }),
    );
    // 2026-12-02 counts (7th/9th entries), 2026-12-01 (today-14) and the
    // future 2026-12-16 do not.
    expect(result).toEqual({ workouts: 7, foodDays: 9, unlock: false, active: false, until: null });
  });

  it("rolls across a month boundary (2026-03-01 window starts 2026-02-16)", () => {
    const result = rewardProgress(
      base({
        today: "2026-03-01",
        workouts: [...range("2026-02-16", 7), "2026-02-15"],
        foodDays: [...range("2026-02-16", 9), "2026-02-15"],
      }),
    );
    expect(result).toEqual({ workouts: 7, foodDays: 9, unlock: false, active: false, until: null });
  });
});

describe("rewardProgress trial exclusion", () => {
  it("excludes workouts and food logged on trial days", () => {
    const workouts = [...range("2026-12-02", 7), "2026-12-09"];
    const foodDays = [...range("2026-12-02", 9), "2026-12-11"];
    const trialDays = ["2026-12-09", "2026-12-11", "2026-12-09"];

    expect(rewardProgress(base({ workouts, foodDays, trialDays }))).toEqual({
      workouts: 7,
      foodDays: 8,
      unlock: false,
      active: false,
      until: null,
    });
    // Same events without the trial exclusion do qualify.
    expect(rewardProgress(base({ workouts, foodDays }))).toMatchObject({ unlock: true });
  });

  it("never unlocks for a current trial user, even when thresholds are met", () => {
    expect(rewardProgress(base({ trial: true }))).toEqual({
      workouts: 8,
      foodDays: 10,
      unlock: false,
      active: false,
      until: null,
    });
  });

  it("never unlocks for a subscriber (subscribers keep their plan)", () => {
    expect(rewardProgress(base({ subscriber: true }))).toEqual({
      workouts: 8,
      foodDays: 10,
      unlock: false,
      active: false,
      until: null,
    });
  });
});

describe("rewardProgress earned week (earnedOn .. earnedOn+6, until exclusive)", () => {
  const idle = { workouts: [] as string[], foodDays: [] as string[], trialDays: [] as string[], subscriber: false, trial: false };

  it("is active on earnedOn itself, until earnedOn+7", () => {
    expect(rewardProgress({ today: "2026-12-09", earnedOn: "2026-12-09", ...idle })).toEqual({
      workouts: 0,
      foodDays: 0,
      unlock: false,
      active: true,
      until: "2026-12-16",
    });
  });

  it("is still active at earnedOn+6", () => {
    expect(rewardProgress({ today: "2026-12-15", earnedOn: "2026-12-09", ...idle })).toMatchObject({
      active: true,
      until: "2026-12-16",
    });
  });

  it("expires at earnedOn+7 (the exclusive until date)", () => {
    expect(rewardProgress({ today: "2026-12-16", earnedOn: "2026-12-09", ...idle })).toEqual({
      workouts: 0,
      foodDays: 0,
      unlock: false,
      active: false,
      until: null,
    });
  });
});

describe("rewardProgress repeatability (fresh events after the last unlock)", () => {
  it("does not loop the same events after earning today", () => {
    expect(rewardProgress(base())).toMatchObject({ unlock: true, until: "2026-12-22" });
    // Parent persists earnedOn=today; the identical events now count for nothing.
    expect(rewardProgress(base({ earnedOn: TODAY }))).toEqual({
      workouts: 0,
      foodDays: 0,
      unlock: false,
      active: true,
      until: "2026-12-22",
    });
  });

  it("counts fresh progress during an active week without re-unlocking", () => {
    const result = rewardProgress({
      today: "2026-12-12",
      earnedOn: "2026-12-08",
      workouts: range("2026-12-09", 4),
      foodDays: range("2026-12-09", 4),
      trialDays: [],
      subscriber: false,
      trial: false,
    });
    expect(result).toEqual({ workouts: 4, foodDays: 4, unlock: false, active: true, until: "2026-12-15" });
  });

  it("unlocks again from fresh events after the previous week expired, ignoring pre-earn events", () => {
    const result = rewardProgress({
      today: "2026-12-18",
      earnedOn: "2026-12-08",
      // On/before earnedOn (2026-12-08): inside the window ending 2026-12-18
      // (starts 2026-12-05) but must not count again.
      workouts: [...range("2026-12-05", 4), ...range("2026-12-09", 8)],
      foodDays: [...range("2026-12-05", 4), ...range("2026-12-09", 10)],
      trialDays: [],
      subscriber: false,
      trial: false,
    });
    expect(result).toEqual({ workouts: 8, foodDays: 10, unlock: true, active: true, until: "2026-12-25" });
  });
});

describe("rewardProgress robustness and purity", () => {
  it("ignores invalid and future-dated entries", () => {
    const result = rewardProgress(
      base({
        workouts: [...QUALIFYING_WORKOUTS, "2026-02-30", "2026-13-01", "not-a-date", "", "2026-12-16"],
        foodDays: [...QUALIFYING_FOOD, "2026-02-30", "2026-12-16"],
        trialDays: ["2026-02-30", "junk"],
      }),
    );
    expect(result).toEqual({ workouts: 8, foodDays: 10, unlock: true, active: true, until: "2026-12-22" });
  });

  it("returns empty progress for an invalid today", () => {
    expect(rewardProgress(base({ today: "15/12/2026" }))).toEqual({
      workouts: 0,
      foodDays: 0,
      unlock: false,
      active: false,
      until: null,
    });
  });

  it("is pure: repeated calls agree and inputs are not mutated", () => {
    const input = base({ earnedOn: "2026-12-08" });
    const snapshot = JSON.stringify(input);
    const first = rewardProgress(input);
    const second = rewardProgress(input);
    expect(second).toEqual(first);
    expect(JSON.stringify(input)).toBe(snapshot);
  });
});

describe("premiumGate coach feature (SPEC §2a)", () => {
  const beforeDeadline = Date.parse("2026-12-01T12:00:00Z");

  it("makes coach (and photo logging) Premium-only with a zero free allowance", () => {
    expect(PREMIUM_ONLY_FEATURES).toEqual(["ask_mike", "ai_food_scan", "coach", "quick_log"]);
    expect(FREE_DAILY_LIMITS.ask_mike).toBe(0);
    expect(FREE_DAILY_LIMITS.coach).toBe(0);
    expect(FREE_DAILY_LIMITS.ai_food_scan).toBe(0);
  });

  it("gives coach no founding-offer bypass: before the deadline a free user still hits the paywall", async () => {
    const presentPaywall = vi.fn().mockResolvedValue({ result: "paywall_declined" });
    await expect(
      gatePremiumFeature("coach", { isPremium: false, now: beforeDeadline, isNative: true, paywallEnabled: true, presentPaywall }),
    ).resolves.toEqual({ allowed: false, reason: "paywall_declined" });
    expect(presentPaywall).toHaveBeenCalledWith("coach", { dailyLimit: 0 });
  });

  it("with the paywall off, coach is unavailable to free users and no paywall opens", async () => {
    const presentPaywall = vi.fn();
    await expect(
      gatePremiumFeature("coach", { isPremium: false, now: beforeDeadline, isNative: true, paywallEnabled: false, presentPaywall }),
    ).resolves.toEqual({ allowed: false, reason: "unavailable", webMessage: UNAVAILABLE_MESSAGES.coach });
    expect(presentPaywall).not.toHaveBeenCalled();
  });

  it("makes Ask Mike Premium-only too, with no before-deadline bypass (Fin, 2026-12-20)", async () => {
    const presentPaywall = vi.fn().mockResolvedValue({ result: "paywall_declined" });
    await expect(
      gatePremiumFeature("ask_mike", { isPremium: false, now: beforeDeadline, isNative: true, paywallEnabled: true, presentPaywall }),
    ).resolves.toEqual({ allowed: false, reason: "paywall_declined" });
  });

  it("shows the web limit message for coach instead of a paywall surface", async () => {
    await expect(
      gatePremiumFeature("coach", { isPremium: false, now: beforeDeadline, isNative: false, paywallEnabled: true }),
    ).resolves.toEqual({
      allowed: false,
      reason: "web_limit",
      webMessage: WEB_PREMIUM_MESSAGES.coach,
    });
  });

  it("lets Premium through for coach (mike_pro, grandfathered, trial and reward week all arrive as isPremium)", async () => {
    const presentPaywall = vi.fn();
    await expect(
      gatePremiumFeature("coach", { isPremium: true, now: beforeDeadline, isNative: true, presentPaywall }),
    ).resolves.toEqual({ allowed: true, reason: "premium" });
    expect(presentPaywall).not.toHaveBeenCalled();
  });
});
