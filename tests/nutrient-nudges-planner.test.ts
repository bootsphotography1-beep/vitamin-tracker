import { describe, expect, it } from "vitest";
import type { Food } from "../src/data/foodTypes";
import { NUTRIENT_MAP, type NutrientId } from "../src/data/nutrients";
import { resolveLocalTime } from "../src/lib/localTime";
import {
  DAILY_NUDGE_NUTRIENTS,
  evaluateDailyNutrients,
  type DailyDeficit,
  type DailyNutrients,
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
  NUDGE_LABELS,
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
import { selectDiaryTargets } from "../src/components/diaryNutrientPreviewModel";
import type { NutritionProfile } from "../src/lib/nutrientReference";
import type { DiaryEntry } from "../src/lib/storage";

const TZ = "America/New_York";
const WEDNESDAY = "2026-12-09";
const DAY = 86_400_000;

function at(date: string, time: string, zone = TZ): number {
  return resolveLocalTime(date, time, zone)!.epochMs;
}

function item(nutrientId: NutrientId, pct: number, remaining = 12): DailyDeficit {
  return { nutrientId, pct, remaining, targetAmount: 100, unit: NUTRIENT_MAP[nutrientId].unit };
}

function lows(deficits: DailyDeficit[], todayDate = WEDNESDAY): DailyNutrients {
  return { todayDate, deficits };
}

const ON: NutrientNudgeSettings = { ...defaultNudgeSettings(), enabled: true };

function context(extra: Partial<NudgeContext> = {}): NudgeContext {
  return {
    timeZone: TZ,
    quietHours: { quietFrom: "21:30", quietUntil: "07:00" },
    glp1On: false,
    otherNotifications: [],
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
  l: DailyNutrients,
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
  it("defaults: off until turned on, a few times a week, 5:30 PM, all 17 nutrients on, names shown", () => {
    const s = defaultNudgeSettings();
    expect(s).toMatchObject({ enabled: false, frequency: "few-weekly", sendTime: "17:30", showNutrientNames: true });
    expect(s.nutrients).toEqual(DAILY_NUDGE_NUTRIENTS);
  });

  it("offers 4 PM through 9 PM and preserves legacy times without sending early alerts", () => {
    expect(isValidSendTime("07:00")).toBe(true);
    expect(isValidSendTime("21:00")).toBe(true);
    expect(isValidSendTime("17:45")).toBe(true);
    expect(isValidSendTime("06:45")).toBe(false);
    expect(isValidSendTime("21:15")).toBe(false);
    expect(isValidSendTime("17:40")).toBe(false);
    expect(sendTimeOptions()).toHaveLength(21);
    expect(sendTimeOptions()[0]).toBe("16:00");
    expect(sendTimeOptions().at(-1)).toBe("21:00");
    expect(migrateNudges({ settings: { sendTime: "08:15" } }).settings.sendTime).toBe("08:15");
  });
});

describe("copy", () => {
  it("formats small gaps, preserving the nutrient form and avoiding diagnosis or advice", () => {
    const copy = nudgeCopy([item("vitaminA", 10, 423.25), item("folateDfe", 99, 0.04)], true);
    expect(copy.body).toBe("Based on your log, you have 423.3 mcg RAE of vitamin A and 0.04 mcg DFE of folate left today.");
    expect(copy.body).not.toMatch(/deficien|take|this week|!/i);
  });

  it.each(DAILY_NUDGE_NUTRIENTS)("supports %s without leaking data in private mode", id => {
    const result = plan(lows([item(id, 40)]));
    expect(result.note?.nutrients).toEqual([id]);
    expect(NUDGE_LABELS[id]).toBeTruthy();
    expect(result.request?.body).toContain(`12 ${NUTRIENT_MAP[id].unit} of `);
    expect(result.request?.body).not.toContain("undefined");
    expect(nudgeCopy([item(id, 40)], false)).toEqual({
      title: "Mike", body: "You have a gentle nutrient note. Open Mike when you're ready.",
    });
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
    expect(result.request!.body).toBe("Based on your log, you have 12 mg of magnesium left today.");
    expect(result.note).toMatchObject({ kind: "daily", nutrients: ["magnesium"], date: WEDNESDAY });
  });

  it("names the two largest eligible deficits and respects all deselections", () => {
    const low = lows([item("zinc", 10), item("fiber", 20), item("magnesium", 30)]);
    expect(plan(low).note?.nutrients).toEqual(["zinc", "fiber"]);
    expect(plan(low, { settings: { nutrients: ["magnesium"] } }).note?.nutrients).toEqual(["magnesium"]);
    expect(plan(low, { settings: { nutrients: [] } }).request).toBeNull();
    expect(plan(low, { settings: { nutrients: ["protein"] } }).request).toBeNull();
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
  it("never carries a deficit forward or replays a missed time", () => {
    const low = lows([item("magnesium", 40)]);
    expect(plan(low, { now: at(WEDNESDAY, "17:30") }).request).toBeNull();
    expect(plan(low, { now: EVENING }).request).toBeNull();
    expect(plan(low, { now: at("2026-12-10", "09:00") }).request).toBeNull();
  });

  it("can schedule ahead after breakfast but never fires a deficit alert early", () => {
    const low = lows([item("magnesium", 40)]);
    for (const sendTime of ["08:15", "12:30", "15:45"]) {
      expect(plan(low, { settings: { sendTime }, now: at(WEDNESDAY, "07:00") }).request).toBeNull();
    }
    expect(localFire(plan(low, { settings: { sendTime: "16:00" } }))).toBe("2026-12-09 16:00");
    expect(localFire(plan(low, { settings: { sendTime: "21:00" }, now: EVENING }))).toBe("2026-12-09 21:00");
  });

  it("skips (never moves) a send time inside quiet hours", () => {
    const result = plan(lows([item("magnesium", 40)]), {
      settings: { sendTime: "21:00" },
      context: { quietHours: { quietFrom: "20:00", quietUntil: "07:00" } },
    });
    expect(result).toMatchObject({ request: null, reason: "no-slot" });
  });

  it.each([
    ["2026-03-08", "2026-03-08T21:30:00.000Z"],
    ["2026-11-01", "2026-11-01T22:30:00.000Z"],
  ])("uses the right UTC offset on DST transition day %s", (date, expected) => {
    const result = plan(lows([item("magnesium", 40)], date), { now: at(date, "09:00") });
    expect(result.request?.fireAt).toBe(expected);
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
    expect(plan(low, { history: h }).request).toBeNull();
  });

  it("a few times a week: at most 3 in any 7 days", () => {
    const h = history([
      { date: "2026-12-03", nutrients: ["iron"] },
      { date: "2026-12-05", nutrients: ["iron"] },
      { date: "2026-12-07", nutrients: ["iron"] },
    ]);
    // 12-09 and 12-08 would make 4 in 7 days; 12-10 is the first day with only 2 in its 7-day window.
    expect(plan(low, { history: h }).request).toBeNull();
  });

  it("daily: one a day, and the day after is fine", () => {
    const h = history([{ date: "2026-12-08", nutrients: ["iron"] }]);
    expect(localFire(plan(low, { history: h, settings: { frequency: "daily" } }))).toBe("2026-12-09 17:30");
    const today = history([{ date: WEDNESDAY, nutrients: ["iron"], fireAt: at(WEDNESDAY, "08:00") }]);
    expect(plan(low, { history: today, settings: { frequency: "daily" } }).request).toBeNull();
  });

  it("limits weekly mode to Sunday and uses Sunday’s own diary", () => {
    const settings = { frequency: "weekly" as const };
    expect(plan(low, { settings }).request).toBeNull();
    const sunday = "2026-12-13";
    const result = plan({ ...low, todayDate: sunday }, { settings, now: at(sunday, "09:00") });
    expect(localFire(result)).toBe("2026-12-13 17:30");
    expect(result.request!.body).toContain("left today");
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
    expect(glp1.note?.kind).toBe("daily");
    const standard = plan(low, { history: h, settings: { frequency, sendTime: "18:15" } });
    expect(standard.request).toBeNull();
  });

  it("allows a daily nudge on Sunday alongside the GLP-1 weekly check-in", () => {
    const sunday = "2026-12-13";
    const result = plan({ ...low, todayDate: sunday }, {
      now: at(sunday, "09:00"),
      settings: { frequency: "weekly" },
      context: { glp1On: true, otherNotifications: [{ kind: "weekly", fireAt: at(sunday, "17:30") }] },
    });
    expect(localFire(result)).toBe("2026-12-13 17:30");
    expect(result.note?.kind).toBe("daily");
  });

  it("counts a due nudge toward the daily cap even when the foreground suppresses its banner", () => {
    const planned = history([{ date: WEDNESDAY, fireAt: at(WEDNESDAY, "08:00") }]).sent[0];
    const h = reconcileNudgeHistory(history([], { planned }), MORNING);
    expect(h.sent).toEqual([planned]);
    expect(plan(low, { history: h, context: { glp1On: true } }).request).toBeNull();
  });

  it("keeps quiet hours in GLP-1 mode", () => {
    expect(plan(low, {
      context: { glp1On: true, quietHours: { quietFrom: "17:00", quietUntil: "07:00" } },
    }).request).toBeNull();
  });

  it("keeps the daily GLP-1 cadence even when the usual cadence has backed off", () => {
    const h = history([], { backedOffAt: MORNING - DAY });
    expect(localFire(plan(low, { history: h, context: { glp1On: true } }))).toBe("2026-12-09 17:30");
    expect(plan(low, { history: h }).request).toBeNull();
  });

  it("log nudges count toward the cap", () => {
    const h = history([{ date: "2026-12-08", kind: "log" }]);
    expect(plan(low, { history: h }).request).toBeNull();
  });
});

describe("planNutrientNudge: rest rule", () => {
  it("waits 5 days before naming the same nutrient again", () => {
    const h = history([{ date: "2026-12-06", nutrients: ["magnesium"], pcts: { magnesium: 40 } }]);
    const result = plan(lows([item("magnesium", 40)]), { history: h });
    // 12-06 + 5 days = 12-11.
    expect(result.request).toBeNull();
    expect(isNutrientResting("magnesium", "2026-12-10", h.sent)).toBe(true);
    expect(isNutrientResting("magnesium", "2026-12-11", h.sent)).toBe(false);
  });

  it("names the next nutrient while one is waiting", () => {
    const h = history([{ date: "2026-12-06", nutrients: ["magnesium"], pcts: { magnesium: 40 } }]);
    const result = plan(lows([item("magnesium", 40), item("fiber", 50)]), { history: h });
    expect(result.note).toMatchObject({ kind: "daily", nutrients: ["fiber"], date: WEDNESDAY });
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
    expect(result.note).toMatchObject({ kind: "daily", nutrients: ["fiber", "vitaminD"] });
    expect(result.request!.body).toBe("Based on your log, you have 12 g of fiber and 12 mcg of vitamin D left today.");
  });
});

describe("planNutrientNudge: skips", () => {
  const low = lows([item("magnesium", 40)]);

  it("skips today after opening Gaps, Charts or a nutrient detail today", () => {
    const h = recordInsightView(history(), WEDNESDAY);
    expect(plan(low, { history: h, settings: { frequency: "daily" } }).request).toBeNull();
    const yesterday = recordInsightView(history(), "2026-12-08");
    expect(localFire(plan(low, { history: yesterday }))).toBe("2026-12-09 17:30");
  });

  it("skips a day with a GLP-1 meal check-in within 90 minutes", () => {
    const result = plan(low, {
      settings: { frequency: "daily" },
      context: { otherNotifications: [{ fireAt: at(WEDNESDAY, "18:45"), kind: "meal" }] },
    });
    expect(result.request).toBeNull();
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
    expect(result.request).toBeNull();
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
    expect(result.request).toBeNull();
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

describe("today’s logged meals against active daily targets", () => {
  const profile: NutritionProfile = { sex: "female", age: 28, calorieMode: "manual", manualCalories: 2000 };
  const entry: DiaryEntry = {
    id: "one", date: WEDNESDAY, foodId: "one", grams: 100, name: "Lunch", meal: "lunch", addedAt: 1,
  };
  const nutrients = { protein: 60, fiber: 20, vitaminD: 0, magnesium: 155, iron: 9, potassium: 650 };
  function evaluate(
    diary: DiaryEntry[] = [entry],
    per100g: Food["per100g"] = nutrients,
    person = profile,
  ) {
    const foods: Food[] = [
      { id: "one", name: "Lunch", source: "label", servings: [], per100g },
      { id: "partial", name: "Snack", source: "label", servings: [], per100g: { protein: 10 } },
    ];
    return evaluateDailyNutrients({
      diary, todayDate: WEDNESDAY, getFood: id => foods.find(f => f.id === id),
      profile: person, macroTargets: selectDiaryTargets(person),
    });
  }

  it("ranks the relative shortfall across units, with stable ties and a genuine zero", () => {
    const daily = evaluate();
    expect(daily.deficits.map(d => [d.nutrientId, d.remaining, d.unit])).toEqual([
      ["vitaminD", 15, "mcg"], ["potassium", 1950, "mg"], ["magnesium", 155, "mg"],
      ["iron", 9, "mg"], ["protein", 40, "g"], ["fiber", 5, "g"],
    ]);
    expect(plan(daily).request?.body).toBe("Based on your log, you have 15 mcg of vitamin D and 1,950 mg of potassium left today.");
    expect(plan(daily, { settings: { nutrients: ["protein", "iron"] } }).request?.body)
      .toBe("Based on your log, you have 9 mg of iron and 40 g of protein left today.");
  });

  it("honors different age and sex targets and the general table exclusion rules", () => {
    const male = evaluate([entry], nutrients, { sex: "male", age: 75 });
    expect(male.deficits.map(d => d.nutrientId)).not.toContain("iron");
    expect(male.deficits[0]).toMatchObject({ nutrientId: "vitaminD", remaining: 20 });
    const general = evaluate([entry], nutrients, { ...profile, referenceMode: "general" });
    expect(general.deficits.map(d => d.nutrientId)).toEqual(["vitaminD", "magnesium", "protein", "fiber"]);
  });

  it("matches the diary’s chosen macro split and skips macros for track-only", () => {
    const macros = { protein: 100, carbohydrates: 100, totalFat: 20 };
    const split = { protein: 0.3, carbohydrates: 0.475, totalFat: 0.225 };
    const daily = evaluate([entry], macros, { macroSplit: split });
    expect(daily.deficits.map(d => [d.nutrientId, d.remaining])).toEqual([
      ["totalFat", 30], ["carbohydrates", 137.5], ["protein", 50],
    ]);
    expect(evaluate([entry], macros, { goal: "track-only" }).deficits).toEqual([]);
  });

  it("counts all portions in custom slots and only today’s non-demo entries", () => {
    const diary = [
      { ...entry, grams: 25 },
      { ...entry, id: "second", meal: "c691b512-0b07-4034-a43a-647644c809e1", grams: 50 },
      { ...entry, id: "demo-1" },
      { ...entry, id: "other", date: "2026-12-08" },
      { ...entry, id: "future", date: "2026-12-10" },
    ];
    expect(evaluate(diary, { protein: 100 }).deficits).toEqual([item("protein", 75, 25)]);
  });

  it("never counts unreported nutrients, missing foods or an invalid portion as zero", () => {
    const partial = evaluate([entry, { ...entry, id: "two", foodId: "partial" }]);
    expect(partial.deficits).toEqual([item("protein", 70, 30)]);
    expect(evaluate([entry, { ...entry, foodId: "missing" }]).deficits).toEqual([]);
    expect(evaluate([{ ...entry, grams: 0 }]).deficits).toEqual([]);
    expect(evaluate([entry], { protein: NaN, iron: -1 }).deficits).toEqual([]);
  });

  it("skips a blank day even with a full prior week, demo meals or tomorrow’s plan", () => {
    const previous = Array.from({ length: 7 }, (_, i) => ({ ...entry, id: String(i), date: `2026-12-0${8 - i}` }));
    expect(plan(evaluate([])).request).toBeNull();
    expect(plan(evaluate([...previous, { ...entry, id: "demo-a" }, { ...entry, date: "2026-12-10" }])).request).toBeNull();
  });

  it("skips equal or exceeded targets including all 17 measured nutrients", () => {
    const covered = Object.fromEntries(DAILY_NUDGE_NUTRIENTS.map(id => [id, 5000]));
    expect(plan(evaluate([entry], { ...covered, protein: 100, vitaminD: 15 })).request).toBeNull();
  });
});
