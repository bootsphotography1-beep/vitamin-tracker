import { describe, expect, it } from "vitest";
import { defaultMealConfig } from "../src/lib/diaryMeals";
import { defaultSchedule } from "../src/lib/reminderSchedule";
import { buildMealReminders, learnMealTimes, mealDiaryFor, readMealSettings, reconcileMealTimes } from "../src/lib/mealReminders";
import { createRowOwners } from "../src/lib/sync/adapter";

const now = new Date("2027-01-16T07:00:00Z");
const schedule = defaultSchedule("UTC");
const meals = defaultMealConfig();
const settings = readMealSettings({ enabled: true });
const log = (day: number, time: string, meal = "lunch", id = "synthetic") => {
  const date = `2027-01-${String(day).padStart(2, "0")}`;
  return { meal, id, date, addedAt: Date.parse(`${date}T${time}:00Z`) };
};
const input = { now, schedule, meals, settings, diary: [], privacyMode: "progress" as const };
const today = (options: Partial<Parameters<typeof buildMealReminders>[0]> = {}) =>
  buildMealReminders({ ...input, ...options }).filter(item => item.id.endsWith("@2027-01-16"));

describe("local meal reminders", () => {
  it("does not learn or skip from another person's retained diary rows", () => {
    const owners = createRowOwners(localStorage);
    const diary = ["a", "b", "guest"].map(id => log(10, "12:00", "lunch", id));
    owners.stamp("a", ["entry:a"]);
    owners.stamp("b", ["entry:b"]);
    expect(mealDiaryFor(diary, "a")).toEqual([diary[0]]);
    expect(mealDiaryFor(diary, null)).toEqual([diary[2]]);
    localStorage.clear();
  });

  it("uses the median first log per day in the last 14 days, ignoring demo, invalid and future rows", () => {
    const history = [log(1, "08:00"), log(2, "08:00"), log(5, "12:00"), log(6, "13:00"),
      log(6, "12:30"), log(6, "14:00"), log(7, "13:00"), log(8, "19:00", "lunch", "demo-a"),
      log(9, "bad"), log(17, "07:00")];
    expect(learnMealTimes(history, now, "UTC")).toEqual({
      breakfast: "08:00", lunch: "12:30", dinner: "18:30", snacks: null,
    });
    expect(learnMealTimes([...history, log(11, "14:30"), log(12, "14:30"), log(13, "14:30"), log(14, "14:30")], now, "UTC").lunch).toBe("14:30");
    expect(learnMealTimes([log(10, "17:40"), log(11, "18:00")], now, "America/New_York").lunch).toBe("12:50");
  });

  it("requires a repeatable snack time on separate days", () => {
    const snacks = (times: string[]) => times.map((time, i) => log(i + 5, time, "snacks"));
    expect(today({ diary: snacks(["09:00", "13:00", "18:00", "20:00"]) })).toHaveLength(3);
    expect(today({ diary: snacks(["15:00", "15:10"]) })).toHaveLength(3);
    const item = today({ diary: snacks(["15:00", "15:10", "15:20", "18:00"]) }).find(x => x.mealSlot === "snacks");
    expect(item?.fireAt).toBe("2027-01-16T15:50:00.000Z");
  });

  it("defaults off, validates preferences, uses exact override times and skips hidden, paused, quiet and logged meals", () => {
    expect(today({ settings: readMealSettings({ enabled: "true" }) })).toEqual([]);
    expect(today().map(x => x.fireAt.slice(11, 16))).toEqual(["08:35", "13:05", "19:05"]);
    const manual = readMealSettings({ enabled: true, disabled: ["breakfast"], times: { lunch: "14:15", snacks: "21:30", dinner: "25:00" } });
    expect(today({ settings: manual }).map(x => x.fireAt.slice(11, 16))).toEqual(["14:15", "19:05"]);
    expect(today({ settings: manual, diary: [log(16, "06:00")] }).map(x => x.mealSlot)).toEqual(["dinner"]);
    expect(today({ pausedDates: ["2027-01-16"] })).toEqual([]);
    const config = defaultMealConfig();
    config.meals[1].archivedAt = now.toISOString();
    expect(today({ meals: config }).map(x => x.mealSlot)).toEqual(["breakfast", "dinner"]);
    expect(today({ now: new Date("2027-01-16T14:00Z") }).map(x => x.mealSlot)).toEqual(["dinner"]);
  });

  it("schedules one per day and slot, respects privacy and skips DST gaps", () => {
    const items = buildMealReminders(input);
    expect(new Set(items.map(x => x.id)).size).toBe(21);
    expect(items).toHaveLength(21);
    expect(items[1].body).toBe("Lunch? Log it in 10 seconds.");
    expect(today({ privacyMode: "private" })[1].body).not.toMatch(/lunch/i);
    const dst = buildMealReminders({ ...input, now: new Date("2027-03-14T05:00Z"),
      schedule: { ...defaultSchedule("America/New_York"), quietFrom: "00:00", quietUntil: "00:00" },
      settings: readMealSettings({ enabled: true, times: { breakfast: "02:30" } }) });
    expect(dst.some(item => item.id === "breakfast@2027-03-14")).toBe(false);
  });

  it("does not re-arm an elapsed meal after an override, but releases a cancelled future time", () => {
    const items = today();
    const queued = reconcileMealTimes(items, {}, now.getTime());
    const later = new Date("2027-01-16T09:00Z");
    const moved = today({ settings: readMealSettings({ enabled: true, times: { breakfast: "10:00" } }) });
    expect(reconcileMealTimes(moved, queued.times, later.getTime()).items.map(x => x.mealSlot)).toEqual(["lunch", "dinner"]);
    const cleared = reconcileMealTimes([], queued.times, now.getTime());
    expect(reconcileMealTimes(moved, cleared.times, later.getTime()).items).toHaveLength(3);
  });
});
