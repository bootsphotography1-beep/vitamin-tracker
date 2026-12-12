import { describe, expect, it } from "vitest";
import { weekDays } from "../src/components/DateNav";

describe("the Today week strip runs Monday to Sunday", () => {
  it("holds the selected day in its calendar week, whatever the weekday", () => {
    // 2026-12-10 is a Thursday.
    expect(weekDays("2026-12-10")).toEqual(["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]);
    expect(weekDays("2026-12-07")[0]).toBe("2026-12-07"); // Monday starts its own week
    expect(weekDays("2026-12-13")[0]).toBe("2026-12-07"); // Sunday ends it
  });
  it("crosses month and year ends and daylight saving changes without shifting a day", () => {
    expect(weekDays("2027-01-01")).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
    expect(weekDays("2026-03-08")[6]).toBe("2026-03-08"); // US spring-forward Sunday
    expect(weekDays("2026-11-01")[6]).toBe("2026-11-01"); // US fall-back Sunday
    expect(new Set(weekDays("2026-03-08")).size).toBe(7);
  });
});
