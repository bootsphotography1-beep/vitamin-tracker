import { describe, expect, it } from "vitest";
import type { Food } from "../src/data/foodTypes";
import type { NutrientId } from "../src/data/nutrients";
import { resolveLocalTime } from "../src/lib/localTime";
import {
  ALL_NUDGE_NUTRIENTS,
  evaluateSevenDayLowNutrients,
  type LowNutrientItem,
  type SevenDayLowNutrientsResult,
} from "../src/lib/lowNutrients";
import {
  clearNudgeBackoff,
  defaultNudgeHistory,
  defaultNudgeSettings,
  findNudgeNote,
  isNutrientResting,
  isValidSendTime,
  joinNutrientNames,
  migrateNudges,
  nudgeCopy,
  nudgeDeepLink,
  NUTRIENT_COPY,
  planNutrientNudge,
  reconcileNudgeHistory,
  recordInsightView,
  recordNudgeAppOpen,
  sendTimeOptions,
  shouldOfferNudgeExplainer,
  type NudgeContext,
  type NudgeKind,
  type NudgeNote,
  type NutrientNudgeHistory,
  type NutrientNudgeSettings,
} from "../src/lib/nutrientNudges";
import type { MealSlot } from "../src/lib/nutrition";
import type { DiaryEntry } from "../src/lib/storage";

const TZ = "America/New_York";
const WEDNESDAY = "2026-12-09";
const DAY = 86_400_000;

function at(date: string, time: string, zone = TZ): number {
  return resolveLocalTime(date, time, zone)!.epochMs;
}

function item(id: NutrientId, averagePct: number, extra: Partial<LowNutrientItem> = {}): LowNutrientItem {
  return {
    nutrientId: id,
    label: id,
    unit: "mg",
    averageAmount: 1,
    targetAmount: 2,
    targetLabel: "FDA Daily Value",
    averagePct,
    roundedPct: Math.round(averagePct),
    daysUnder75: 5,
    countedDays: 6,
    todayAmount: null,
    todayPct: null,
    caughtUpToday: false,
    low: true,
    ...extra,
  };
}

function lows(items: LowNutrientItem[], loggedDays = 6): SevenDayLowNutrientsResult {
  const enough = loggedDays >= 4;
  return {
    todayDate: WEDNESDAY,
    windowDates: [],
    loggedDayKeys: [],
    loggedDays,
    requiredLoggedDays: 4,
    enoughLoggedDays: enough,
    hasSufficientData: enough,
    evaluated: enough ? items : [],
    lowNutrients: enough ? items : [],
    activeLowNutrients: enough ? items.filter((i) => !i.caughtUpToday) : [],
  };
}

const ON: NutrientNudgeSettings = { ...defaultNudgeSettings(), enabled: true };

function context(extra: Partial<NudgeContext> = {}): NudgeContext {
  return {
    timeZone: TZ,
    quietHours: { quietFrom: "21:30", quietUntil: "07:00" },
    diet: { diet: "none", exclusions: [] },
    glp1MealCheckInsOn: false,
    glp1On: false,
    otherNotifications: [],
    lastLoggedDate: "2026-12-08",
    ...extra,
  };
}

function history(sent: Partial<NudgeNote>[] = [], extra: Partial<NutrientNudgeHistory> = {}): NutrientNudgeHistory {
  return {
    ...defaultNudgeHistory("abcdef0123456789"),
    sent: sent.map((n, i) => ({
      id: `n${String(i).padStart(16, "0")}`,
      kind: "single" as NudgeKind,
      nutrients: [],
      pcts: {},
      date: WEDNESDAY,
      fireAt: at(n.date ?? WEDNESDAY, "17:30"),
      openedAt: null,
      ...n,
    })),
    ...extra,
  };
}

const MORNING = at(WEDNESDAY, "09:00");
const EVENING = at(WEDNESDAY, "19:00");

function plan(
  l: SevenDayLowNutrientsResult,
  opts: { settings?: Partial<NutrientNudgeSettings>; history?: NutrientNudgeHistory; now?: number; context?: Partial<NudgeContext> } = {},
) {
  return planNutrientNudge(
    l,
    { ...ON, ...opts.settings },
    opts.history ?? history(),
    opts.now ?? MORNING,
    context(opts.context),
  );
}

function localFire(result: ReturnType<typeof plan>): string {
  const ms = Date.parse(result.request!.fireAt);
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const parts = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

describe("settings", () => {
  it("defaults: off until turned on, a few times a week, 5:30 PM, all 15 nutrients on, names shown", () => {
    const s = defaultNudgeSettings();
    expect(s).toMatchObject({ enabled: false, frequency: "few-weekly", sendTime: "17:30", showNutrientNames: true });
    expect(s.nutrients).toEqual(ALL_NUDGE_NUTRIENTS);
  });

  it("send time runs 7:00 AM to 9:00 PM in 15-minute steps", () => {
    expect(isValidSendTime("07:00")).toBe(true);
    expect(isValidSendTime("21:00")).toBe(true);
    expect(isValidSendTime("17:45")).toBe(true);
    expect(isValidSendTime("06:45")).toBe(false);
    expect(isValidSendTime("21:15")).toBe(false);
    expect(isValidSendTime("17:40")).toBe(false);
    expect(sendTimeOptions()).toHaveLength(57);
  });
});

describe("copy", () => {
  const omni = { diet: "none" as const, exclusions: [] };

  it("uses the copy table word for word", () => {
    expect(nudgeCopy("single", ["magnesium"], omni, true)).toEqual({
      title: "Magnesium has been on the low side",
      body: "A handful of nuts or seeds, or some beans with dinner, would add a little.",
    });
    expect(nudgeCopy("single", ["vitaminD"], omni, true)).toEqual({
      title: "Vitamin D could use a little help",
      body: "It's been low most days this week. Eggs, salmon or a fortified milk are easy ways to add some.",
    });
    expect(nudgeCopy("single", ["fiber"], omni, true).title).toBe("A little more fiber this week?");
    expect(nudgeCopy("single", ["protein"], omni, true).body).toBe(
      "Small meals count. Greek yogurt, eggs or tofu fit a lot of protein into a few bites.",
    );
    expect(nudgeCopy("single", ["vitaminB12"], omni, true).title).toBe("B12 has been low this week");
    expect(nudgeCopy("summary", ["magnesium", "fiber", "vitaminD"], omni, true)).toEqual({
      title: "A few nutrients to look at",
      body: "Magnesium, fiber and vitamin D have been on the low side this week. Tap for easy food ideas.",
    });
    expect(nudgeCopy("weekly", ["magnesium", "fiber"], omni, true)).toEqual({
      title: "Your week in nutrients",
      body: "Most things looked steady. Magnesium and fiber ran a little low. Tap to see ideas.",
    });
    expect(nudgeCopy("log", [], omni, true)).toEqual({
      title: "Want a clearer picture?",
      body: "Log a couple of meals over the next few days and I'll point out anything worth a look.",
    });
  });

  it("uses the private copy when nutrient names are off", () => {
    for (const kind of ["single", "summary", "weekly"] as const) {
      expect(nudgeCopy(kind, ["iron"], omni, false)).toEqual({
        title: "Mike",
        body: "You have a gentle nutrient note. Open Mike when you're ready.",
      });
    }
  });

  it("a vegan never sees salmon, eggs, dairy or meat", () => {
    const vegan = { diet: "vegan" as const, exclusions: [] };
    const animal = /salmon|fish|eggs?\b|yogurt|cheese|dairy|milk(?! )|meat|chicken|Greek/i;
    for (const id of Object.keys(NUTRIENT_COPY) as NutrientId[]) {
      const { body } = nudgeCopy("single", [id], vegan, true);
      expect(body, id).not.toMatch(animal);
      expect(body, id).not.toMatch(/salmon/i);
    }
    expect(nudgeCopy("single", ["vitaminD"], vegan, true).body).toContain("fortified plant milk");
  });

  it("a vegetarian sees no meat or fish, but may see eggs and dairy", () => {
    const veg = { diet: "vegetarian" as const, exclusions: [] };
    expect(nudgeCopy("single", ["vitaminD"], veg, true).body).toBe(
      "It's been low most days this week. Eggs, mushrooms or a fortified milk are easy ways to add some.",
    );
    expect(nudgeCopy("single", ["iron"], veg, true).body).not.toMatch(/meat/);
    expect(nudgeCopy("single", ["vitaminB12"], veg, true).body).not.toMatch(/fish/);
  });

  it("honours exclusions, falling back to plant-friendly ideas", () => {
    expect(nudgeCopy("single", ["magnesium"], { diet: "none", exclusions: ["treeNuts"] }, true).body).not.toMatch(/nuts/);
    expect(nudgeCopy("single", ["vitaminD"], { diet: "none", exclusions: ["fish"] }, true).body).not.toMatch(/salmon/);
    expect(nudgeCopy("single", ["calcium"], { diet: "none", exclusions: ["dairy"] }, true).body).not.toMatch(/yogurt|cheese/i);
    // An unknown diet value is treated as unsure: plant-friendly.
    expect(nudgeCopy("single", ["protein"], { diet: "keto" as never, exclusions: [] }, true).body).toBe(
      "Small meals count. Tofu, lentils or edamame fit a lot of protein into a few bites.",
    );
  });

  it("follows the product rules: sentence case, no 'deficient', no numbers, no exclamation marks", () => {
    for (const [id, copy] of Object.entries(NUTRIENT_COPY)) {
      for (const text of [copy!.title, ...copy!.variants.map((v) => v.body)]) {
        expect(text, id).not.toMatch(/deficien/i);
        expect(text, id).not.toMatch(/!/);
        expect(text, id).not.toMatch(/\d+\s?(mg|mcg|g|%|iu)\b/i);
        expect(text, id).not.toMatch(/\b[A-Z]{4,}\b/);
        expect(text.charAt(0), id).toBe(text.charAt(0).toUpperCase());
      }
    }
  });

  it("joins nutrient names in a sentence", () => {
    expect(joinNutrientNames(["vitaminB12"])).toBe("B12");
    expect(joinNutrientNames(["fiber", "vitaminC"])).toBe("Fiber and vitamin C");
  });
});

describe("planNutrientNudge: what to send", () => {
  it("sends nothing when nudges are off", () => {
    expect(plan(lows([item("magnesium", 40)]), { settings: { enabled: false } })).toMatchObject({ request: null, reason: "off" });
  });

  it("sends nothing when nothing is low (silence is the reward)", () => {
    expect(plan(lows([]))).toMatchObject({ request: null, reason: "nothing-low" });
  });

  it("names one nutrient today at 5:30 PM", () => {
    const result = plan(lows([item("magnesium", 40)]));
    expect(localFire(result)).toBe("2026-12-09 17:30");
    expect(result.request!.title).toBe("Magnesium has been on the low side");
    expect(result.note).toMatchObject({ kind: "single", nutrients: ["magnesium"], date: WEDNESDAY });
  });

  it("names the lowest when two qualify", () => {
    const result = plan(lows([item("fiber", 30), item("magnesium", 50)]));
    expect(result.note).toMatchObject({ kind: "single", nutrients: ["fiber"] });
  });

  it("sends a summary of the lowest 3 when 3 or more qualify", () => {
    const result = plan(lows([item("magnesium", 30), item("fiber", 40), item("vitaminD", 50), item("vitaminC", 60)]));
    expect(result.note).toMatchObject({ kind: "summary", nutrients: ["magnesium", "fiber", "vitaminD"] });
    expect(result.request!.body).toBe("Magnesium, fiber and vitamin D have been on the low side this week. Tap for easy food ideas.");
  });

  it("only names nutrients the person picked", () => {
    const low = lows([item("zinc", 10), item("magnesium", 30)]);
    expect(plan(low).note?.nutrients).toEqual(["zinc"]);
    expect(plan(low, { settings: { nutrients: ["magnesium"] } }).note?.nutrients).toEqual(["magnesium"]);
  });

  it("drops a nutrient that today has already lifted to 75%", () => {
    const result = plan(lows([item("magnesium", 30, { caughtUpToday: true }), item("fiber", 50)]));
    expect(result.note!.nutrients).toEqual(["fiber"]);
    expect(plan(lows([item("magnesium", 30, { caughtUpToday: true })]))).toMatchObject({ request: null, reason: "nothing-low" });
  });

  it("uses the private copy when names are off, and keeps the note on the device", () => {
    const result = plan(lows([item("iron", 30)]), { settings: { showNutrientNames: false } });
    expect(result.request).toMatchObject({ title: "Mike", body: "You have a gentle nutrient note. Open Mike when you're ready." });
    expect(result.note!.nutrients).toEqual(["iron"]);
  });

  it("never puts a nutrient name in the id or the deep link", () => {
    const result = plan(lows([item("magnesium", 30), item("fiber", 40), item("vitaminD", 50)]));
    const id = result.request!.id;
    expect(id).toMatch(/^n[0-9a-f]{16}$/);
    expect(nudgeDeepLink(id)).toBe(`mike://gaps?note=${id}`);
    expect(Object.keys(result.request!).sort()).toEqual(["body", "fireAt", "id", "title"]);
  });

  it("returns at most one request", () => {
    const result = plan(lows([item("magnesium", 30), item("fiber", 40)]));
    expect(result.request).not.toBeNull();
    expect(Array.isArray(result.request)).toBe(false);
  });
});

describe("planNutrientNudge: timing", () => {
  it("moves to tomorrow once today's send time has passed", () => {
    expect(localFire(plan(lows([item("magnesium", 40)]), { now: EVENING }))).toBe("2026-12-10 17:30");
  });

  it("uses the chosen send time", () => {
    expect(localFire(plan(lows([item("magnesium", 40)]), { settings: { sendTime: "08:15" }, now: at(WEDNESDAY, "07:00") }))).toBe(
      "2026-12-09 08:15",
    );
  });

  it("skips (never moves) a send time inside quiet hours", () => {
    const result = plan(lows([item("magnesium", 40)]), {
      settings: { sendTime: "21:00" },
      context: { quietHours: { quietFrom: "20:00", quietUntil: "07:00" } },
    });
    expect(result).toMatchObject({ request: null, reason: "no-slot" });
  });

  it("is safe across the spring daylight-saving change", () => {
    // Saturday 2026-03-07 evening EST; the next slot is Sunday 2026-03-08 5:30 PM EDT (UTC-4).
    const now = at("2026-03-07", "19:00");
    const result = plan(lows([item("magnesium", 40)]), { now, settings: { frequency: "daily" } });
    expect(result.request!.fireAt).toBe("2026-03-08T21:30:00.000Z");
  });

  it("is safe across the autumn daylight-saving change", () => {
    const now = at("2026-10-31", "19:00");
    const result = plan(lows([item("magnesium", 40)]), { now, settings: { frequency: "daily" } });
    expect(result.request!.fireAt).toBe("2026-11-01T22:30:00.000Z");
  });

  it("reads the send time in the current zone after a time-zone change", () => {
    const now = Date.parse("2026-12-09T12:00:00Z");
    const ny = plan(lows([item("magnesium", 40)]), { now });
    const london = plan(lows([item("magnesium", 40)]), { now, context: { timeZone: "Europe/London" } });
    expect(ny.request!.fireAt).toBe("2026-12-09T22:30:00.000Z");
    expect(london.request!.fireAt).toBe("2026-12-09T17:30:00.000Z");
  });

  it("refuses an unknown zone", () => {
    expect(plan(lows([item("magnesium", 40)]), { context: { timeZone: "Mars/Base" } }).reason).toBe("bad-zone");
  });
});

describe("planNutrientNudge: frequency caps", () => {
  const low = lows([item("magnesium", 40), item("fiber", 45)]);

  it("a few times a week: never two days in a row", () => {
    const h = history([{ date: "2026-12-08", nutrients: ["iron"] }]);
    expect(localFire(plan(low, { history: h }))).toBe("2026-12-10 17:30");
  });

  it("a few times a week: at most 3 in any 7 days", () => {
    const h = history([
      { date: "2026-12-03", nutrients: ["iron"] },
      { date: "2026-12-05", nutrients: ["iron"] },
      { date: "2026-12-07", nutrients: ["iron"] },
    ]);
    // 12-09 and 12-08 would make 4 in 7 days; 12-10 is the first day with only 2 in its 7-day window.
    expect(localFire(plan(low, { history: h }))).toBe("2026-12-10 17:30");
  });

  it("daily: one a day, and the day after is fine", () => {
    const h = history([{ date: "2026-12-08", nutrients: ["iron"] }]);
    expect(localFire(plan(low, { history: h, settings: { frequency: "daily" } }))).toBe("2026-12-09 17:30");
    const today = history([{ date: WEDNESDAY, nutrients: ["iron"], fireAt: at(WEDNESDAY, "08:00") }]);
    expect(localFire(plan(low, { history: today, settings: { frequency: "daily" } }))).toBe("2026-12-10 17:30");
  });

  it("weekly summary: Sunday at the send time, naming up to 3", () => {
    const result = plan(lows([item("magnesium", 30), item("fiber", 40), item("vitaminD", 50), item("vitaminC", 60)]), {
      settings: { frequency: "weekly" },
    });
    expect(localFire(result)).toBe("2026-12-13 17:30");
    expect(result.note).toMatchObject({ kind: "weekly", nutrients: ["magnesium", "fiber", "vitaminD"] });
    expect(result.request!.title).toBe("Your week in nutrients");
  });

  it("weekly summary: one nutrient still uses the weekly copy", () => {
    const result = plan(lows([item("magnesium", 30)]), { settings: { frequency: "weekly" } });
    expect(result.request!.body).toBe("Most things looked steady. Magnesium ran a little low. Tap to see ideas.");
  });

  it.each(["few-weekly", "weekly"] as const)("uses daily in GLP-1 mode even with %s selected and four recent nudges", (frequency) => {
    const h = history([
      { date: "2026-12-03" },
      { date: "2026-12-05" },
      { date: "2026-12-07" },
      { date: "2026-12-08" },
    ]);
    const glp1 = plan(low, { history: h, settings: { frequency, sendTime: "18:15" }, context: { glp1On: true } });
    expect(localFire(glp1)).toBe("2026-12-09 18:15");
    expect(glp1.note?.kind).toBe("single");
    const standard = plan(low, { history: h, settings: { frequency, sendTime: "18:15" } });
    expect(localFire(standard)).toBe(frequency === "few-weekly" ? "2026-12-12 18:15" : "2026-12-13 18:15");
  });

  it("allows a daily nudge on Sunday alongside the GLP-1 weekly check-in", () => {
    const sunday = "2026-12-13";
    const result = plan(low, {
      now: at(sunday, "09:00"),
      settings: { frequency: "weekly" },
      context: { glp1On: true, otherNotifications: [{ kind: "weekly", fireAt: at(sunday, "17:30") }] },
    });
    expect(localFire(result)).toBe("2026-12-13 17:30");
    expect(result.note?.kind).toBe("single");
  });

  it("counts a due nudge toward the daily cap even when the foreground suppresses its banner", () => {
    const planned = history([{ date: WEDNESDAY, fireAt: at(WEDNESDAY, "08:00") }]).sent[0];
    const h = reconcileNudgeHistory(history([], { planned }), MORNING);
    expect(h.sent).toEqual([planned]);
    expect(localFire(plan(low, { history: h, context: { glp1On: true } }))).toBe("2026-12-10 17:30");
  });

  it("keeps quiet hours in GLP-1 mode", () => {
    expect(plan(low, {
      context: { glp1On: true, quietHours: { quietFrom: "17:00", quietUntil: "07:00" } },
    }).request).toBeNull();
  });

  it("keeps the daily GLP-1 cadence even when the usual cadence has backed off", () => {
    const h = history([], { backedOffAt: MORNING - DAY });
    expect(localFire(plan(low, { history: h, context: { glp1On: true } }))).toBe("2026-12-09 17:30");
    expect(localFire(plan(low, { history: h }))).toBe("2026-12-13 17:30");
  });

  it("log nudges count toward the cap", () => {
    const h = history([{ date: "2026-12-08", kind: "log" }]);
    expect(localFire(plan(low, { history: h }))).toBe("2026-12-10 17:30");
  });
});

describe("planNutrientNudge: rest rule", () => {
  it("waits 5 days before naming the same nutrient again", () => {
    const h = history([{ date: "2026-12-06", nutrients: ["magnesium"], pcts: { magnesium: 40 } }]);
    const result = plan(lows([item("magnesium", 40)]), { history: h });
    // 12-06 + 5 days = 12-11.
    expect(localFire(result)).toBe("2026-12-11 17:30");
    expect(isNutrientResting("magnesium", "2026-12-10", h.sent)).toBe(true);
    expect(isNutrientResting("magnesium", "2026-12-11", h.sent)).toBe(false);
  });

  it("names the next nutrient while one is waiting", () => {
    const h = history([{ date: "2026-12-06", nutrients: ["magnesium"], pcts: { magnesium: 40 } }]);
    const result = plan(lows([item("magnesium", 40), item("fiber", 50)]), { history: h });
    expect(result.note).toMatchObject({ kind: "single", nutrients: ["fiber"], date: WEDNESDAY });
  });

  it("rests 14 days after 3 mentions in 21 days with no improvement", () => {
    const sent = history([
      { date: "2026-11-20", nutrients: ["vitaminB12"], pcts: { vitaminB12: 20 } },
      { date: "2026-11-26", nutrients: ["vitaminB12"], pcts: { vitaminB12: 18 } },
      { date: "2026-12-02", nutrients: ["vitaminB12"], pcts: { vitaminB12: 20 } },
    ]).sent;
    expect(isNutrientResting("vitaminB12", "2026-12-09", sent)).toBe(true);
    expect(isNutrientResting("vitaminB12", "2026-12-15", sent)).toBe(true);
    expect(isNutrientResting("vitaminB12", "2026-12-16", sent)).toBe(false);
  });

  it("does not rest when the third mention showed improvement", () => {
    const sent = history([
      { date: "2026-11-20", nutrients: ["protein"], pcts: { protein: 30 } },
      { date: "2026-11-26", nutrients: ["protein"], pcts: { protein: 40 } },
      { date: "2026-12-02", nutrients: ["protein"], pcts: { protein: 55 } },
    ]).sent;
    expect(isNutrientResting("protein", "2026-12-09", sent)).toBe(false);
  });

  it("counts summary mentions too", () => {
    const sent = history([{ date: "2026-12-07", kind: "summary", nutrients: ["fiber", "iron", "vitaminC"] }]).sent;
    expect(isNutrientResting("iron", "2026-12-09", sent)).toBe(true);
  });

  it("uses a summary of 2 when 3 qualify but one is resting", () => {
    const h = history([{ date: "2026-12-06", nutrients: ["magnesium"], pcts: { magnesium: 30 } }]);
    const result = plan(lows([item("magnesium", 30), item("fiber", 40), item("vitaminD", 50)]), { history: h });
    expect(result.note).toMatchObject({ kind: "summary", nutrients: ["fiber", "vitaminD"] });
    expect(result.request!.body).toBe("Fiber and vitamin D have been on the low side this week. Tap for easy food ideas.");
  });
});

describe("planNutrientNudge: log nudge", () => {
  const thin = lows([], 2);

  it("sends 'Want a clearer picture?' with fewer than 4 logged days", () => {
    const result = plan(thin);
    expect(result.note).toMatchObject({ kind: "log", nutrients: [] });
    expect(result.request!.title).toBe("Want a clearer picture?");
  });

  it("never says low with fewer than 4 logged days", () => {
    const result = plan(lows([item("magnesium", 10)], 3));
    expect(result.note!.kind).toBe("log");
  });

  it("at most one log nudge per 7 days", () => {
    const h = history([{ date: "2026-12-04", kind: "log" }]);
    expect(localFire(plan(thin, { history: h }))).toBe("2026-12-11 17:30");
  });

  it("only when something was logged in the last 14 days", () => {
    expect(plan(thin, { context: { lastLoggedDate: "2026-11-24" } }).request).toBeNull();
    expect(plan(thin, { context: { lastLoggedDate: "2026-11-25" } }).request).not.toBeNull();
    expect(plan(thin, { context: { lastLoggedDate: null } }).request).toBeNull();
  });

  it("never while GLP-1 meal check-ins are on", () => {
    expect(plan(thin, { context: { glp1MealCheckInsOn: true } })).toMatchObject({ request: null, reason: "not-enough-data" });
  });

  it("keeps its own copy when names are off (it names nothing)", () => {
    expect(plan(thin, { settings: { showNutrientNames: false } }).request!.title).toBe("Want a clearer picture?");
  });
});

describe("planNutrientNudge: skips", () => {
  const low = lows([item("magnesium", 40)]);

  it("skips today after opening Gaps, Charts or a nutrient detail today", () => {
    const h = recordInsightView(history(), WEDNESDAY);
    expect(localFire(plan(low, { history: h, settings: { frequency: "daily" } }))).toBe("2026-12-10 17:30");
    const yesterday = recordInsightView(history(), "2026-12-08");
    expect(localFire(plan(low, { history: yesterday }))).toBe("2026-12-09 17:30");
  });

  it("skips a day with a GLP-1 meal check-in within 90 minutes", () => {
    const result = plan(low, {
      settings: { frequency: "daily" },
      context: { otherNotifications: [{ fireAt: at(WEDNESDAY, "18:45"), kind: "meal" }] },
    });
    expect(localFire(result)).toBe("2026-12-10 17:30");
    const far = plan(low, { context: { otherNotifications: [{ fireAt: at(WEDNESDAY, "19:00"), kind: "meal" }] } });
    expect(localFire(far)).toBe("2026-12-09 17:30");
  });

  it("skips a day that already has two other Mike notifications", () => {
    const result = plan(low, {
      settings: { frequency: "daily" },
      context: {
        otherNotifications: [
          { fireAt: at(WEDNESDAY, "09:00"), kind: "meal" },
          { fireAt: at(WEDNESDAY, "13:15"), kind: "meal" },
        ],
      },
    });
    expect(localFire(result)).toBe("2026-12-10 17:30");
  });
});

describe("history, back-off and opens", () => {
  const note = (date: string, openedAt: number | null = null): NudgeNote => ({
    id: `n${date.replace(/-/g, "").padStart(16, "0")}`,
    kind: "single",
    nutrients: ["fiber"],
    pcts: { fiber: 40 },
    date,
    fireAt: at(date, "17:30"),
    openedAt,
  });

  it("moves a planned nudge to sent once its time passes", () => {
    const h = { ...history(), planned: note(WEDNESDAY) };
    expect(reconcileNudgeHistory(h, at(WEDNESDAY, "17:00")).planned).not.toBeNull();
    const after = reconcileNudgeHistory(h, at(WEDNESDAY, "17:31"));
    expect(after.planned).toBeNull();
    expect(after.sent.map((n) => n.date)).toEqual([WEDNESDAY]);
  });

  it("an app open within 24 hours marks the nudge opened; later opens do not", () => {
    const h = { ...history(), sent: [note("2026-12-07"), note("2026-12-08")] };
    const opened = recordNudgeAppOpen(h, at("2026-12-09", "09:00"));
    expect(opened.sent[0].openedAt).toBeNull();
    expect(opened.sent[1].openedAt).not.toBeNull();
  });

  it("a tap marks that note opened", () => {
    const h = { ...history(), sent: [note("2026-12-01")] };
    const opened = recordNudgeAppOpen(h, at(WEDNESDAY, "09:00"), note("2026-12-01").id);
    expect(opened.sent[0].openedAt).not.toBeNull();
  });

  it("3 unopened nudges in a row drop the cadence to weekly", () => {
    const h = { ...history(), sent: [note("2026-12-03"), note("2026-12-05"), note("2026-12-07")] };
    const now = at(WEDNESDAY, "09:00");
    const backed = reconcileNudgeHistory(h, now);
    expect(backed.backedOffAt).toBe(now);
    const result = plan(lows([item("magnesium", 40)]), { history: backed });
    expect(result.note!.kind).toBe("weekly");
    expect(localFire(result)).toBe("2026-12-13 17:30");
  });

  it("an opened nudge breaks the run", () => {
    const h = { ...history(), sent: [note("2026-12-03"), note("2026-12-05", 1), note("2026-12-07")] };
    expect(reconcileNudgeHistory(h, at(WEDNESDAY, "09:00")).backedOffAt).toBeNull();
  });

  it("waits the full 24 hours before counting the last one as unopened", () => {
    const h = { ...history(), sent: [note("2026-12-04"), note("2026-12-06"), note("2026-12-08")] };
    expect(reconcileNudgeHistory(h, at("2026-12-09", "09:00")).backedOffAt).toBeNull();
    expect(reconcileNudgeHistory(h, at("2026-12-09", "17:31")).backedOffAt).not.toBeNull();
  });

  it("choosing a cadence again clears the back-off and older nudges stop counting", () => {
    const now = at(WEDNESDAY, "09:00");
    const h = reconcileNudgeHistory({ ...history(), sent: [note("2026-12-03"), note("2026-12-05"), note("2026-12-07")] }, now);
    const cleared = clearNudgeBackoff(h, now);
    expect(cleared.backedOffAt).toBeNull();
    expect(reconcileNudgeHistory(cleared, now + DAY).backedOffAt).toBeNull();
  });

  it("finds a note by its opaque id", () => {
    const h = { ...history(), sent: [note("2026-12-07")], planned: note(WEDNESDAY) };
    expect(findNudgeNote(h, note("2026-12-07").id)!.nutrients).toEqual(["fiber"]);
    expect(findNudgeNote(h, note(WEDNESDAY).id)!.date).toBe(WEDNESDAY);
    expect(findNudgeNote(h, "nope")).toBeNull();
  });

  it("prunes notes older than 60 days", () => {
    const h = { ...history(), sent: [note("2026-09-01"), note("2026-12-01")] };
    expect(reconcileNudgeHistory(h, MORNING).sent.map((n) => n.date)).toEqual(["2026-12-01"]);
  });
});

describe("explainer gating", () => {
  const now = MORNING;
  it("waits for 4 logged days and stays away once nudges are on", () => {
    expect(shouldOfferNudgeExplainer({ loggedDays: 3, enabled: false, shownAt: [], nowMs: now })).toBe(false);
    expect(shouldOfferNudgeExplainer({ loggedDays: 4, enabled: false, shownAt: [], nowMs: now })).toBe(true);
    expect(shouldOfferNudgeExplainer({ loggedDays: 6, enabled: true, shownAt: [], nowMs: now })).toBe(false);
  });

  it("shows at most twice, 14 or more days apart", () => {
    expect(shouldOfferNudgeExplainer({ loggedDays: 5, enabled: false, shownAt: [now - 13 * DAY], nowMs: now })).toBe(false);
    expect(shouldOfferNudgeExplainer({ loggedDays: 5, enabled: false, shownAt: [now - 14 * DAY], nowMs: now })).toBe(true);
    expect(shouldOfferNudgeExplainer({ loggedDays: 5, enabled: false, shownAt: [now - 40 * DAY, now - 20 * DAY], nowMs: now })).toBe(false);
  });
});

describe("persistence", () => {
  it("enables the five newly default nutrients once and preserves other choices and history", () => {
    const versionOne = {
      version: 1,
      settings: { enabled: true, nutrients: ["fiber", "zinc"], frequency: "weekly", sendTime: "18:15", showNutrientNames: false },
      history: history([{ date: "2026-12-08", nutrients: ["zinc"] }]),
    };
    const upgraded = migrateNudges(versionOne);
    expect(upgraded.version).toBe(2);
    expect(upgraded.settings).toEqual({
      ...versionOne.settings,
      nutrients: ["fiber", "zinc", "vitaminA", "vitaminE", "vitaminK", "choline"],
    });
    expect(upgraded.history).toEqual(versionOne.history);
    upgraded.settings.nutrients = ["fiber"];
    expect(migrateNudges(upgraded).settings.nutrients).toEqual(["fiber"]);
    expect(migrateNudges({ ...upgraded, settings: { nutrients: [] } }).settings.nutrients).toEqual([]);
  });

  it.each(["zinc", "vitaminA", "vitaminE", "vitaminK", "choline"] as const)("plans the existing copy for %s by default", (id) => {
    const result = plan(lows([item(id, 40)]));
    expect(result.note?.nutrients).toEqual([id]);
    expect(result.request?.title).toBe(NUTRIENT_COPY[id]?.title);
  });

  it("fails closed to safe defaults and keeps only known values", () => {
    const state = migrateNudges({
      settings: { enabled: true, frequency: "hourly", sendTime: "03:00", nutrients: ["fiber", "sodium", "fiber"], showNutrientNames: false },
      history: { sent: [{ id: "bad" }, { id: "n0123456789abcdef", kind: "single", nutrients: ["iron", "x"], date: WEDNESDAY, fireAt: 1, pcts: { iron: 30 } }] },
    });
    expect(state.settings).toEqual({ enabled: true, frequency: "few-weekly", sendTime: "17:30", nutrients: ["fiber"], showNutrientNames: false });
    expect(state.history.sent).toHaveLength(1);
    expect(state.history.sent[0].nutrients).toEqual(["iron"]);
    expect(state.history.salt).toMatch(/^[0-9a-f]{8,32}$/);
    expect(migrateNudges("garbage").settings.enabled).toBe(false);
  });
});

describe("with the shared evaluator and a real diary", () => {
  const FOOD: Food = {
    id: "rice",
    name: "Rice",
    source: "usda",
    per100g: { energy: 130, protein: 2.7, fiber: 0.4, magnesium: 12, vitaminC: 0, vitaminD: 0, folateDfe: 3, vitaminB12: 0 },
    servings: [],
  };
  const getFood = (id: string) => (id === FOOD.id ? FOOD : undefined);
  let seq = 0;
  const e = (date: string, meal: MealSlot): DiaryEntry => ({ id: `r${++seq}`, date, foodId: FOOD.id, grams: 150, name: "Rice", meal, addedAt: seq });
  const diary = ["2026-12-08", "2026-12-07", "2026-12-06", "2026-12-05"].flatMap((d) => [e(d, "lunch"), e(d, "dinner")]);

  it("plans a nudge from four small-appetite days", () => {
    const evaluated = evaluateSevenDayLowNutrients({ diary, todayDate: WEDNESDAY, getFood, targets: {} });
    const result = plan(evaluated);
    expect(result.note!.kind).toBe("summary");
    expect(result.note!.nutrients).toHaveLength(3);
  });

  it("only sends a log nudge with three logged days", () => {
    const evaluated = evaluateSevenDayLowNutrients({ diary: diary.slice(2), todayDate: WEDNESDAY, getFood, targets: {} });
    expect(plan(evaluated).note!.kind).toBe("log");
  });
});
