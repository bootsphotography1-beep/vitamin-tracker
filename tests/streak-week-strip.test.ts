import { describe, expect, it } from "vitest";
import {
  getStreakWeekStrip,
  type StreakEntry,
} from "../src/lib/trackingStreaks";

function at(year: number, month: number, day: number, hour = 12, minute = 0): Date {
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

function e(id: string, date: string): StreakEntry {
  return { id, date, meal: "breakfast" };
}

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

describe("getStreakWeekStrip", () => {
  it("empty streak: today first, six future days follow", () => {
    const now = at(2026, 11, 18);
    const strip = getStreakWeekStrip([], now);
    expect(strip).toHaveLength(7);
    expect(strip.map((d) => d.dateKey)).toEqual([
      "2026-11-18",
      "2026-11-19",
      "2026-11-20",
      "2026-11-21",
      "2026-11-22",
      "2026-11-23",
      "2026-11-24",
    ]);
    expect(strip[0].isToday).toBe(true);
    expect(strip.every((d) => !d.logged)).toBe(true);
    expect(strip.map((d) => d.weekday)).toEqual(
      strip.map((d) => {
        const [y, m, dd] = d.dateKey.split("-").map(Number);
        return WEEKDAYS[new Date(y, m - 1, dd).getDay()];
      }),
    );
  });

  it("demo-only behaves like empty", () => {
    const now = at(2026, 11, 18);
    const strip = getStreakWeekStrip([e("demo-1", "2026-11-18"), e("demo-2", "2026-11-17")], now);
    expect(strip[0].dateKey).toBe("2026-11-18");
    expect(strip.every((d) => !d.logged)).toBe(true);
  });

  it("invalid date keys and duplicates are tolerated", () => {
    const now = at(2026, 11, 18);
    const strip = getStreakWeekStrip(
      [e("a", "2026-02-31"), e("b", "2026-11-18"), e("b2", "2026-11-18"), e("c", "2026-11-20")],
      now,
    );
    // future log excluded; today logged
    expect(strip[0]).toMatchObject({ dateKey: "2026-11-18", logged: true, isToday: true });
  });

  it("started today: today slot zero, six future days follow", () => {
    const now = at(2026, 11, 18);
    const strip = getStreakWeekStrip([e("a", "2026-11-18")], now);
    expect(strip.map((d) => d.dateKey)).toEqual([
      "2026-11-18",
      "2026-11-19",
      "2026-11-20",
      "2026-11-21",
      "2026-11-22",
      "2026-11-23",
      "2026-11-24",
    ]);
    expect(strip[0].logged).toBe(true);
    expect(strip[0].isToday).toBe(true);
  });

  it("active streak yesterday (today empty): keeps today visible", () => {
    const now = at(2026, 11, 18);
    const strip = getStreakWeekStrip([e("a", "2026-11-17"), e("b", "2026-11-16")], now);
    expect(strip.map((d) => d.dateKey)).toEqual([
      "2026-11-16",
      "2026-11-17",
      "2026-11-18",
      "2026-11-19",
      "2026-11-20",
      "2026-11-21",
      "2026-11-22",
    ]);
    const todayCell = strip.find((d) => d.isToday)!;
    expect(todayCell.dateKey).toBe("2026-11-18");
    expect(todayCell.logged).toBe(false);
    expect(strip.filter((d) => d.logged).map((d) => d.dateKey)).toEqual(["2026-11-16", "2026-11-17"]);
  });

  it("active streak today multiple days", () => {
    const now = at(2026, 11, 18);
    const strip = getStreakWeekStrip(
      [e("a", "2026-11-16"), e("b", "2026-11-17"), e("c", "2026-11-18")],
      now,
    );
    expect(strip.map((d) => d.dateKey)).toEqual([
      "2026-11-16",
      "2026-11-17",
      "2026-11-18",
      "2026-11-19",
      "2026-11-20",
      "2026-11-21",
      "2026-11-22",
    ]);
  });

  it("7+ days caps at seven keeping today visible", () => {
    const now = at(2026, 11, 18);
    const entries: StreakEntry[] = [];
    for (let i = 0; i < 10; i++) {
      const d = new Date(2026, 10, 18 - i); // back from Nov 18
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      entries.push(e(`e${i}`, key));
    }
    const strip = getStreakWeekStrip(entries, now);
    expect(strip).toHaveLength(7);
    // last 7 days ending today
    expect(strip.map((d) => d.dateKey)).toEqual([
      "2026-11-12",
      "2026-11-13",
      "2026-11-14",
      "2026-11-15",
      "2026-11-16",
      "2026-11-17",
      "2026-11-18",
    ]);
    expect(strip.every((d) => d.logged)).toBe(true);
    expect(strip[6].isToday).toBe(true);
  });

  it("7+ days with today empty keeps today visible (drops oldest)", () => {
    const now = at(2026, 11, 18);
    const entries: StreakEntry[] = [];
    // 10-day streak ending yesterday (Nov 17)
    for (let i = 1; i <= 10; i++) {
      const d = new Date(2026, 10, 18 - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      entries.push(e(`e${i}`, key));
    }
    const strip = getStreakWeekStrip(entries, now);
    expect(strip).toHaveLength(7);
    expect(strip[strip.length - 1].dateKey).toBe("2026-11-18");
    expect(strip[strip.length - 1].isToday).toBe(true);
    expect(strip[strip.length - 1].logged).toBe(false);
  });

  it("calendar transition across month boundary", () => {
    const now = at(2026, 12, 1);
    const strip = getStreakWeekStrip([e("a", "2026-11-30")], now);
    // streak yesterday only; today empty -> strip includes Nov 30, Dec 1, ...
    expect(strip.map((d) => d.dateKey)).toEqual([
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
    ]);
  });

  it("weekday labels are Su..Sa stable", () => {
    const now = at(2026, 11, 15); // Sunday
    const strip = getStreakWeekStrip([], now);
    // Nov 15 2026 is a Sunday
    expect(strip[0].weekday).toBe("Su");
    expect(strip[0].dateKey).toBe("2026-11-15");
  });

  it("future logs excluded", () => {
    const now = at(2026, 11, 18);
    const strip = getStreakWeekStrip([e("future", "2026-11-20")], now);
    // no active streak -> empty case
    expect(strip[0].dateKey).toBe("2026-11-18");
    expect(strip.every((d) => !d.logged)).toBe(true);
  });
});