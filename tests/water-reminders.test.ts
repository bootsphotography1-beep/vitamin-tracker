import { beforeEach, describe, expect, it } from "vitest";
import {
  dailySeed,
  DEFAULT_MAX_INTERVAL_MINUTES,
  DEFAULT_MIN_INTERVAL_MINUTES,
  defaultWaterReminderSettings,
  IOS_PENDING_NOTIFICATION_CAP,
  isClockInQuietHours,
  migrateWaterReminders,
  normaliseIntervalBounds,
  pickWaterReminderCopy,
  planWaterReminders,
  RESERVED_NOTIFICATION_SLOTS,
  SCHEDULE_HORIZON_DAYS,
  seededRandom,
  waterReminderCopyPool,
  type WaterReminderPlanInput,
} from "../src/lib/waterReminders";
import type { ReminderSchedule } from "../src/lib/reminderSchedule";

/* The water reminder planner must be deterministic, respect quiet hours,
 * stay within the iOS 64-pending cap, suppress on goal-met, and never
 * repeat copy back-to-back. Every assertion runs the pure planner against
 * fixed inputs — no clock, no storage, no network. */

const SALT = "abcdef0123456789";
const TZ = "Europe/Berlin";

function makeSchedule(overrides: Partial<ReminderSchedule> = {}): ReminderSchedule {
  return {
    id: "schedule-test",
    meals: [
      { id: "meal-breakfast", name: "Breakfast", time: "08:00", dayOffset: 0, enabled: true },
      { id: "meal-lunch", name: "Lunch", time: "12:30", dayOffset: 0, enabled: true },
      { id: "meal-dinner", name: "Dinner", time: "18:30", dayOffset: 0, enabled: true },
    ],
    bedtime: "22:30",
    quietFrom: "21:30",
    quietUntil: "07:00",
    timeZone: TZ,
    revision: 0,
    savedAt: 0,
    ...overrides,
  };
}

function makeInput(overrides: Partial<WaterReminderPlanInput> = {}): WaterReminderPlanInput {
  return {
    settings: { ...defaultWaterReminderSettings(), enabled: true },
    schedule: makeSchedule(),
    timeZone: TZ,
    salt: SALT,
    nowMs: new Date("2026-06-15T10:00:00+02:00").getTime(),
    totalMl: 0,
    goalMl: 2000,
    otherPendingCount: 0,
    ...overrides,
  };
}

function localTimeInTz(epochMs: number): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(epochMs));
}

function localDateInTz(epochMs: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(epochMs));
}

beforeEach(() => {
  localStorage.clear();
});

describe("seededRandom", () => {
  it("is deterministic: same seed produces same sequence", () => {
    const a = seededRandom(42);
    const b = seededRandom(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it("always returns values in [0, 1)", () => {
    const rand = seededRandom(12345);
    for (let i = 0; i < 500; i++) {
      const v = rand();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe("dailySeed", () => {
  it("is stable for the same salt and date", () => {
    expect(dailySeed(SALT, "2026-06-15")).toBe(dailySeed(SALT, "2026-06-15"));
  });

  it("differs across dates and salts", () => {
    expect(dailySeed(SALT, "2026-06-15")).not.toBe(dailySeed(SALT, "2026-06-16"));
    expect(dailySeed(SALT, "2026-06-15")).not.toBe(dailySeed("fedcba9876543210", "2026-06-15"));
  });
});

describe("normaliseIntervalBounds", () => {
  it("clamps to sane defaults for invalid input", () => {
    expect(normaliseIntervalBounds(NaN, NaN)).toEqual({
      min: DEFAULT_MIN_INTERVAL_MINUTES,
      max: DEFAULT_MAX_INTERVAL_MINUTES,
    });
  });

  it("enforces a minimum of 15 minutes and max > min", () => {
    expect(normaliseIntervalBounds(5, 30).min).toBe(15);
    const { min, max } = normaliseIntervalBounds(60, 30);
    expect(max).toBeGreaterThan(min);
  });

  it("caps at 180 minutes", () => {
    expect(normaliseIntervalBounds(30, 999).max).toBe(180);
    expect(normaliseIntervalBounds(999, NaN)).toEqual({ min: 175, max: 180 });
  });
});

describe("isClockInQuietHours", () => {
  it("handles a window that crosses midnight", () => {
    const quiet = { quietFrom: "21:30", quietUntil: "07:00" };
    expect(isClockInQuietHours("22:00", quiet)).toBe(true);
    expect(isClockInQuietHours("03:00", quiet)).toBe(true);
    expect(isClockInQuietHours("06:59", quiet)).toBe(true);
    expect(isClockInQuietHours("07:00", quiet)).toBe(false);
    expect(isClockInQuietHours("12:00", quiet)).toBe(false);
    expect(isClockInQuietHours("21:29", quiet)).toBe(false);
    expect(isClockInQuietHours("21:30", quiet)).toBe(true);
  });

  it("handles a window within a single day", () => {
    const quiet = { quietFrom: "12:00", quietUntil: "14:00" };
    expect(isClockInQuietHours("13:00", quiet)).toBe(true);
    expect(isClockInQuietHours("14:00", quiet)).toBe(false);
    expect(isClockInQuietHours("11:59", quiet)).toBe(false);
  });

  it("returns false when from equals to", () => {
    expect(isClockInQuietHours("12:00", { quietFrom: "08:00", quietUntil: "08:00" })).toBe(false);
  });
});

describe("waterReminderCopyPool", () => {
  it("has multiple varied entries with unique bodies", () => {
    const pool = waterReminderCopyPool();
    expect(pool.length).toBeGreaterThanOrEqual(5);
    const bodies = new Set(pool.map((c) => c.body));
    expect(bodies.size).toBe(pool.length);
  });

  it("every entry has a non-empty title and body", () => {
    for (const copy of waterReminderCopyPool()) {
      expect(copy.title.length).toBeGreaterThan(0);
      expect(copy.body.length).toBeGreaterThan(0);
    }
  });
});

describe("pickWaterReminderCopy", () => {
  it("never repeats the previous index back-to-back", () => {
    const pool = waterReminderCopyPool();
    const rand = seededRandom(999);
    let prev = -1;
    for (let i = 0; i < 50; i++) {
      const { index } = pickWaterReminderCopy(rand, prev);
      expect(index).not.toBe(prev);
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(pool.length);
      prev = index;
    }
  });
});

describe("planWaterReminders — master switch", () => {
  it("returns no requests when disabled", () => {
    const plan = planWaterReminders(makeInput({
      settings: { ...defaultWaterReminderSettings(), enabled: false },
    }));
    expect(plan.requests).toHaveLength(0);
    expect(plan.reason).toBe("off");
  });

  it("returns no requests for an invalid time zone", () => {
    const plan = planWaterReminders(makeInput({ timeZone: "Not/AZone" }));
    expect(plan.requests).toHaveLength(0);
    expect(plan.reason).toBe("bad-zone");
  });
});

describe("planWaterReminders — randomized intervals", () => {
  it("foreground ticks drop elapsed slots without moving the remaining notifications", () => {
    const input = makeInput();
    const { requests } = planWaterReminders(input);
    const nowMs = Date.parse(requests[0].fireAt) + 60_000;
    expect(planWaterReminders({ ...input, nowMs }).requests).toEqual(requests.slice(1));
  });

  it("produces reminders with jittered spacing within bounds", () => {
    const plan = planWaterReminders(makeInput());
    expect(plan.reason).toBe("planned");
    expect(plan.requests.length).toBeGreaterThan(0);

    const times = plan.requests
      .map((r) => new Date(r.fireAt).getTime())
      .sort((a, b) => a - b);

    for (let i = 1; i < times.length; i++) {
      const gapMin = (times[i] - times[i - 1]) / 60_000;
      const sameDay = localDateInTz(times[i]) === localDateInTz(times[i - 1]);
      if (sameDay) {
        expect(gapMin).toBeGreaterThanOrEqual(DEFAULT_MIN_INTERVAL_MINUTES - 1);
        expect(gapMin).toBeLessThanOrEqual(DEFAULT_MAX_INTERVAL_MINUTES + 1);
      }
    }
  });

  it("is deterministic: same inputs produce identical output", () => {
    const input = makeInput();
    const planA = planWaterReminders(input);
    const planB = planWaterReminders(input);
    expect(planA.requests).toEqual(planB.requests);
  });

  it("never schedules in the past", () => {
    const nowMs = new Date("2026-06-15T10:00:00+02:00").getTime();
    const plan = planWaterReminders(makeInput({ nowMs }));
    for (const req of plan.requests) {
      expect(new Date(req.fireAt).getTime()).toBeGreaterThan(nowMs);
    }
  });
});

describe("planWaterReminders — quiet hours and waking bounds", () => {
  it("never fires inside quiet hours", () => {
    const schedule = makeSchedule({ quietFrom: "21:30", quietUntil: "07:00" });
    const plan = planWaterReminders(makeInput({ schedule }));

    for (const req of plan.requests) {
      const fireMs = new Date(req.fireAt).getTime();
      expect(isClockInQuietHours(localTimeInTz(fireMs), schedule)).toBe(false);
    }
  });

  it("respects a custom quiet window", () => {
    const schedule = makeSchedule({ quietFrom: "12:00", quietUntil: "14:00", bedtime: "23:00" });
    const nowMs = new Date("2026-06-15T08:00:00+02:00").getTime();
    const plan = planWaterReminders(makeInput({ schedule, nowMs }));

    for (const req of plan.requests) {
      const fireMs = new Date(req.fireAt).getTime();
      expect(isClockInQuietHours(localTimeInTz(fireMs), schedule)).toBe(false);
    }
  });

  it("never fires past bedtime on the same day", () => {
    const schedule = makeSchedule({ bedtime: "20:00", quietFrom: "21:30", quietUntil: "07:00" });
    const nowMs = new Date("2026-06-15T18:00:00+02:00").getTime();
    const plan = planWaterReminders(makeInput({ schedule, nowMs }));
    const nowDate = localDateInTz(nowMs);

    for (const req of plan.requests) {
      const fireMs = new Date(req.fireAt).getTime();
      if (localDateInTz(fireMs) === nowDate) {
        expect(localTimeInTz(fireMs) < "20:00").toBe(true);
      }
    }
  });
});

describe("planWaterReminders — iOS 64-cap budgeting", () => {
  it("returns no-budget when other reminders fill the queue", () => {
    const plan = planWaterReminders(makeInput({ otherPendingCount: 50 }));
    expect(plan.requests).toHaveLength(0);
    expect(plan.reason).toBe("no-budget");
  });

  it("limits requests to the available budget", () => {
    const plan = planWaterReminders(makeInput({ otherPendingCount: 30 }));
    expect(plan.requests.length).toBeLessThanOrEqual(
      IOS_PENDING_NOTIFICATION_CAP - RESERVED_NOTIFICATION_SLOTS - 30,
    );
  });

  it("never exceeds the cap and always leaves reserved slots", () => {
    const plan = planWaterReminders(makeInput({ otherPendingCount: 0 }));
    expect(plan.requests.length).toBeLessThanOrEqual(
      IOS_PENDING_NOTIFICATION_CAP - RESERVED_NOTIFICATION_SLOTS,
    );
    expect(IOS_PENDING_NOTIFICATION_CAP - plan.requests.length).toBeGreaterThanOrEqual(
      RESERVED_NOTIFICATION_SLOTS,
    );
  });
});

describe("planWaterReminders — goal-met suppression", () => {
  it("suppresses today's reminders when goal is met and pauseOnGoalMet is on", () => {
    const nowMs = new Date("2026-06-15T10:00:00+02:00").getTime();
    const plan = planWaterReminders(makeInput({
      nowMs,
      totalMl: 2000,
      goalMl: 2000,
      settings: { ...defaultWaterReminderSettings(), enabled: true, pauseOnGoalMet: true },
    }));
    const today = localDateInTz(nowMs);
    const todayRequests = plan.requests.filter(
      (r) => localDateInTz(new Date(r.fireAt).getTime()) === today,
    );
    expect(todayRequests).toHaveLength(0);
  });

  it("does not suppress when pauseOnGoalMet is off", () => {
    const plan = planWaterReminders(makeInput({
      totalMl: 2000,
      goalMl: 2000,
      settings: { ...defaultWaterReminderSettings(), enabled: true, pauseOnGoalMet: false },
    }));
    expect(plan.requests.length).toBeGreaterThan(0);
  });

  it("does not suppress when goal is not met", () => {
    const plan = planWaterReminders(makeInput({
      totalMl: 500,
      goalMl: 2000,
      settings: { ...defaultWaterReminderSettings(), enabled: true, pauseOnGoalMet: true },
    }));
    expect(plan.requests.length).toBeGreaterThan(0);
  });
});

describe("planWaterReminders — reschedule idempotency", () => {
  it("re-planning with the same inputs produces identical fire times and ids", () => {
    const input = makeInput();
    const planA = planWaterReminders(input);
    const planB = planWaterReminders(input);
    expect(planA.requests.map((r) => r.fireAt)).toEqual(planB.requests.map((r) => r.fireAt));
    expect(planA.requests.map((r) => r.id)).toEqual(planB.requests.map((r) => r.id));
  });

  it("generates stable opaque ids matching the expected pattern", () => {
    const plan = planWaterReminders(makeInput());
    for (const req of plan.requests) {
      expect(req.id).toMatch(/^w[0-9a-f]{16}$/);
    }
  });

  it("generates unique ids within a plan", () => {
    const plan = planWaterReminders(makeInput());
    const ids = plan.requests.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("planWaterReminders — copy variation", () => {
  it("does not repeat the same copy back-to-back", () => {
    const plan = planWaterReminders(makeInput());
    for (let i = 1; i < plan.requests.length; i++) {
      const prev = plan.requests[i - 1];
      const curr = plan.requests[i];
      const sameCopy = prev.title === curr.title && prev.body === curr.body;
      expect(sameCopy).toBe(false);
    }
  });

  it("uses varied copy across a full day", () => {
    const earlyMs = new Date("2026-06-15T07:00:00+02:00").getTime();
    const plan = planWaterReminders(makeInput({ nowMs: earlyMs }));
    const uniqueBodies = new Set(plan.requests.map((r) => r.body));
    expect(uniqueBodies.size).toBeGreaterThan(1);
  });
});

describe("planWaterReminders — schedule horizon", () => {
  it("schedules across at most SCHEDULE_HORIZON_DAYS distinct dates", () => {
    const earlyMs = new Date("2026-06-15T06:00:00+02:00").getTime();
    const plan = planWaterReminders(makeInput({ nowMs: earlyMs }));
    const dates = new Set(
      plan.requests.map((r) => localDateInTz(new Date(r.fireAt).getTime())),
    );
    expect(dates.size).toBeLessThanOrEqual(SCHEDULE_HORIZON_DAYS);
  });
});

describe("planWaterReminders — no schedule (null)", () => {
  it("still produces reminders when schedule is null (no quiet-hours filtering)", () => {
    const plan = planWaterReminders(makeInput({ schedule: null }));
    expect(plan.reason).toBe("planned");
    expect(plan.requests.length).toBeGreaterThan(0);
  });
});

describe("migrateWaterReminders", () => {
  it("returns defaults for null/undefined input", () => {
    const result = migrateWaterReminders(null);
    expect(result.version).toBe(1);
    expect(result.settings.enabled).toBe(false);
    expect(result.settings.pauseOnGoalMet).toBe(true);
    expect(result.salt).toMatch(/^[0-9a-f]{8,32}$/);
  });

  it("preserves valid settings from storage", () => {
    const result = migrateWaterReminders({
      version: 1,
      settings: {
        enabled: true,
        pauseOnGoalMet: false,
        minIntervalMinutes: 30,
        maxIntervalMinutes: 90,
      },
      salt: "abcdef0123456789",
    });
    expect(result.settings.enabled).toBe(true);
    expect(result.settings.pauseOnGoalMet).toBe(false);
    expect(result.settings.minIntervalMinutes).toBe(30);
    expect(result.settings.maxIntervalMinutes).toBe(90);
    expect(result.salt).toBe("abcdef0123456789");
  });

  it("sanitises invalid interval bounds", () => {
    const result = migrateWaterReminders({
      version: 1,
      settings: { enabled: true, minIntervalMinutes: 5, maxIntervalMinutes: 9999 },
      salt: "abcdef0123456789",
    });
    expect(result.settings.minIntervalMinutes).toBeGreaterThanOrEqual(15);
    expect(result.settings.maxIntervalMinutes).toBeLessThanOrEqual(180);
  });

  it("generates a new salt when the stored one is invalid", () => {
    const result = migrateWaterReminders({
      version: 1,
      settings: { enabled: true },
      salt: "not-valid-hex!",
    });
    expect(result.salt).toMatch(/^[0-9a-f]{8,32}$/);
    expect(result.salt).not.toBe("not-valid-hex!");
  });
});
