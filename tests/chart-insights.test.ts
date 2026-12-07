import { describe, expect, it } from "vitest";
import {
  CHART_METRICS,
  MIN_TREND_DAYS,
  PRIOR_PERIOD_LABEL,
  WHY_IT_MATTERS,
  averageSplit,
  balanceBars,
  buildChartInsights,
  buildSplitDays,
  macroShare,
  roundedSplit,
  shareSeries,
  sparseNote,
  targetSplit,
  type SplitDay,
} from "../src/lib/chartInsights";
import { dayNumber, keyFromDay, type TrendPoint } from "../src/components/charts/trendChartModel";

/* Plain-language insights for the phone Charts bento (round 10 E, AC16–AC18).
 *
 *  The rules pinned here:
 *   - fewer than 3 logged days is reported as exactly that, and no change,
 *     arrow or comparison is ever invented for it;
 *   - a partial macro day is not a logged day;
 *   - "vs target", "vs the prior period" and "best and lowest day" are computed
 *     from the days inside the selected range, nothing else;
 *   - the balance is a split of the macro calories, rounded so it still adds up;
 *   - the "Why it matters" copy is the approved text, word for word. */

const END = "2026-12-07";
const END_DAY = dayNumber(END);

/** `count` days ending on END; `f` gives each day's value or null for a gap. */
function series(count: number, f: (age: number) => number | null): TrendPoint[] {
  return Array.from({ length: count }, (_, i) => ({ date: keyFromDay(END_DAY - (count - 1 - i)), value: f(i) }));
}

function splitDay(date: string, protein: number, carbs: number, fat: number): SplitDay {
  return { date, protein, carbs, fat };
}

/** A complete-macro history: `count` days ending on END. */
function splitHistory(count: number, f: (age: number) => [number, number, number]): SplitDay[] {
  return Array.from({ length: count }, (_, i) => {
    const [protein, carbs, fat] = f(i);
    return splitDay(keyFromDay(END_DAY - (count - 1 - i)), protein, carbs, fat);
  });
}

const textOf = (rows: readonly { title: string; detail: string | null }[]) => rows.map((r) => `${r.title} ${r.detail ?? ""}`).join(" | ");
/** The last `n` days' dates, oldest first, as "Mon, Dec 7". */
const lastDate = (age: number) => keyFromDay(END_DAY - age);

describe("sparse data stays honest (AC16)", () => {
  it("says how many days are logged and that a trend needs three", () => {
    expect(sparseNote(0)).toBe("No days logged yet · trends need 3");
    expect(sparseNote(1)).toBe("1 day logged · trends need 3");
    expect(sparseNote(2)).toBe("2 days logged · trends need 3");
  });

  it("shows the one value it has, and never a change", () => {
    const points = [
      { date: lastDate(5), value: 2100 },
      { date: lastDate(1), value: null },
    ];
    const insight = buildChartInsights({ metric: "calories", points, range: "1M" });
    expect(insight.loggedDays).toBe(1);
    expect(insight.sparse).toBe("1 day logged · trends need 3");
    expect(insight.averageText).toBe("2,100");
    expect(insight.change).toBeNull();
    expect(textOf(insight.rows)).not.toMatch(/[▲▼]/);
    expect(insight.rows[1]).toMatchObject({ title: "No comparison yet", detail: "1 day logged · trends need 3" });
    expect(insight.rows[2].title).toMatch(/^Only one day logged: .* · 2,100 kcal$/);
  });

  it("keeps two days honest as well", () => {
    const insight = buildChartInsights({ metric: "protein", points: series(2, () => 90), range: "1M" });
    expect(insight.sparse).toBe("2 days logged · trends need 3");
    expect(insight.change).toBeNull();
    expect(insight.averageText).toBe("90");
  });

  it("shows a dash, not a zero, with nothing logged", () => {
    const insight = buildChartInsights({ metric: "fat", points: [], range: "1M" });
    expect(insight.averageText).toBe("—");
    expect(insight.average).toBeNull();
    expect(insight.change).toBeNull();
    expect(insight.sparse).toBe("No days logged yet · trends need 3");
    expect(textOf(insight.rows)).not.toMatch(/\b0(\.\d+)? (g|kcal)\b/);
  });

  it("stops calling it sparse on the third day", () => {
    const insight = buildChartInsights({ metric: "carbs", points: series(3, () => 200), range: "1M" });
    expect(insight.sparse).toBeNull();
    expect(insight.loggedDays).toBe(3);
  });
});

describe("a partial macro day is not a logged day", () => {
  it("drops a day whose carbs or fat are unknown from the split days", () => {
    const protein = series(3, () => 80);
    const carbs = series(3, (i) => (i === 1 ? null : 200));
    const fat = series(3, () => 60);
    const days = buildSplitDays(protein, carbs, fat);
    expect(days.map((d) => d.date)).toEqual([protein[0].date, protein[2].date]);
  });

  it("keeps a partial day out of each macro's own count and average", () => {
    const points = series(4, (i) => (i === 3 ? null : 100));
    const insight = buildChartInsights({ metric: "protein", points, range: "1M" });
    expect(insight.loggedDays).toBe(3);
    expect(insight.average).toBe(100);
  });

  it("counts only complete days for the balance", () => {
    const days = [...splitHistory(3, () => [80, 200, 60]), splitDay(lastDate(0), 80, 200, 0)];
    const only = buildSplitDays(
      days.map((d) => ({ date: d.date, value: d.protein })),
      days.map((d) => ({ date: d.date, value: d.carbs })),
      days.map((d) => ({ date: d.date, value: d.fat > 0 ? d.fat : null })),
    );
    const insight = buildChartInsights({ metric: "balance", splitDays: only, range: "1M" });
    expect(insight.loggedDays).toBe(3);
  });
});

describe("against a target", () => {
  it("reads the average against a gram target and counts the days it was hit", () => {
    const points = series(10, (i) => (i < 7 ? 92 : 60));
    const insight = buildChartInsights({ metric: "protein", points, range: "1M", target: 80 });
    expect(insight.targetText).toBe("Target 80 g");
    // (7 × 92 + 3 × 60) / 10 = 82.4 → 103% of 80 g
    expect(insight.rows[0].title).toBe("103% of your 80 g target");
    expect(insight.rows[0].detail).toBe("You hit it on 7 of 10 logged days.");
  });

  it("reads calories against the kcal goal and counts the days under it", () => {
    const points = series(5, (i) => (i < 3 ? 1800 : 2500));
    const insight = buildChartInsights({ metric: "calories", points, range: "1M", target: 2000 });
    expect(insight.targetText).toBe("Goal 2,000 kcal · 104%");
    expect(insight.rows[0].title).toBe("104% of your 2,000 kcal goal");
    expect(insight.rows[0].detail).toBe("You came in under it on 3 of 5 logged days.");
  });

  it("falls back to the share of calories when no target exists", () => {
    const days = splitHistory(5, () => [80, 200, 60]);
    const protein = days.map((d) => ({ date: d.date, value: d.protein }));
    const insight = buildChartInsights({ metric: "protein", points: protein, splitDays: days, range: "1M" });
    // 320 / (320 + 800 + 540) = 19.3%
    expect(insight.targetText).toBe("19% of kcal");
    expect(insight.rows[0].title).toBe("19% of your kcal");
    expect(insight.rows[0].detail).toBe("80 g a day on average.");
  });

  it("says so when calories have no goal", () => {
    const insight = buildChartInsights({ metric: "calories", points: series(4, () => 1842), range: "1M", target: null });
    expect(insight.targetText).toBeNull();
    expect(insight.rows[0].title).toBe("1,842 kcal a day on average");
    expect(insight.rows[0].detail).toBe("No calorie goal is set.");
  });

  it("never divides by a missing or zero target", () => {
    const insight = buildChartInsights({ metric: "fat", points: series(4, () => 60), range: "1M", target: 0 });
    expect(insight.targetText).toBeNull();
    expect(textOf(insight.rows)).not.toMatch(/% of your 0/);
  });
});

describe("against the prior period", () => {
  it("compares the month with the equally long month before it", () => {
    const points = series(60, (i) => (i < 30 ? 80 : 92));
    const insight = buildChartInsights({ metric: "protein", points, range: "1M" });
    expect(insight.change?.direction).toBe("up");
    expect(insight.change?.text).toBe("▲ 15% vs prior month");
    expect(insight.change?.detail).toBe("From an average of 80 to 92 g a day.");
    expect(insight.rows[1].title).toBe("Up 15% from the prior month");
  });

  it("reads a fall, and a flat period, without judging either", () => {
    const down = buildChartInsights({ metric: "calories", points: series(60, (i) => (i < 30 ? 1842 : 1787)), range: "1M" });
    expect(down.change?.text).toBe("▼ 3% vs prior month");
    expect(down.rows[1].title).toBe("Down 3% from the prior month");
    const flat = buildChartInsights({ metric: "carbs", points: series(60, () => 214), range: "1M" });
    expect(flat.change).toMatchObject({ direction: "steady", text: "– steady" });
    expect(flat.rows[1].title).toBe("Steady vs the prior month");
  });

  it("names the prior period after the range", () => {
    expect(PRIOR_PERIOD_LABEL).toEqual({
      "1W": "prior week", "1M": "prior month", "3M": "prior 3 months", "6M": "prior 6 months", "1Y": "prior year", All: null,
    });
    const week = buildChartInsights({ metric: "fat", points: series(14, (i) => (i < 7 ? 50 : 60)), range: "1W" });
    expect(week.change?.text).toBe("▲ 20% vs prior week");
  });

  it("refuses a comparison when the prior period has fewer than three days", () => {
    // Two days, then a full month: the month has a trend, the period before it does not.
    const points = series(32, (i) => (i < 2 ? 50 : 90));
    const insight = buildChartInsights({ metric: "protein", points, range: "1M" });
    expect(insight.change).toBeNull();
    expect(insight.rows[1]).toEqual({ kind: "change", glyph: "steady", title: "No comparison yet", detail: "Fewer than 3 days are logged in the prior month." });
  });

  it("has nothing to compare All with", () => {
    const insight = buildChartInsights({ metric: "protein", points: series(20, (i) => 80 + i), range: "All" });
    expect(insight.change).toBeNull();
    expect(insight.rows[1].detail).toBe("There is no earlier period to compare with.");
  });

  it("falls back to All, honestly, when the history is shorter than the range", () => {
    const insight = buildChartInsights({ metric: "protein", points: series(10, () => 90), range: "3M" });
    expect(insight.range).toBe("All");
    expect(insight.periodCaption).toBe("Nov 28 – Dec 7, 2026");
  });
});

describe("best and lowest day", () => {
  it("names both days with their values", () => {
    const points = series(10, (i) => [100, 120, 148, 90, 41, 95, 110, 105, 98, 102][i]);
    const insight = buildChartInsights({ metric: "protein", points, range: "1M" });
    expect(insight.rows[2].title).toBe(`Best day: ${weekday(lastDate(7))} · 148 g`);
    expect(insight.rows[2].detail).toBe(`Lowest: ${weekday(lastDate(5))} · 41 g`);
  });

  it("says Highest rather than Best for calories, carbs and fat", () => {
    const insight = buildChartInsights({ metric: "calories", points: series(5, (i) => 1800 + i * 100), range: "1M" });
    expect(insight.rows[2].title).toBe(`Highest day: ${weekday(lastDate(0))} · 2,200 kcal`);
    expect(insight.rows[2].detail).toBe(`Lowest: ${weekday(lastDate(4))} · 1,800 kcal`);
  });

  it("skips gap days", () => {
    const points = series(6, (i) => (i === 2 || i === 3 ? null : 70 + i));
    const insight = buildChartInsights({ metric: "fat", points, range: "1M" });
    expect(insight.rows[2].detail).toBe(`Lowest: ${weekday(lastDate(5))} · 70 g`);
  });
});

describe("macro balance", () => {
  const board = splitDay(lastDate(0), 86, 181, 46);

  it("computes the split from the reported grams, not from an energy total", () => {
    const split = averageSplit([board])!;
    expect(split.protein).toBeCloseTo(23.2119, 3);
    expect(split.carbs).toBeCloseTo(48.8529, 3);
    expect(split.fat).toBeCloseTo(27.9352, 3);
  });

  it("rounds to whole percentages that still add up to 100", () => {
    const rounded = roundedSplit(averageSplit([board])!);
    expect(rounded).toEqual({ protein: 23, carbs: 49, fat: 28 });
    expect(rounded.protein + rounded.carbs + rounded.fat).toBe(100);
    const even = roundedSplit({ protein: 33.33, carbs: 33.33, fat: 33.34 });
    expect(Object.values(even).reduce((a, b) => a + b, 0)).toBe(100);
  });

  it("weighs a day by its macro calories", () => {
    const small = splitDay(lastDate(1), 20, 50, 15);
    const split = averageSplit([board, small])!;
    const alone = averageSplit([board])!;
    // The bigger day (1,482 kcal) pulls the split toward its own more than the small one (430 kcal).
    expect(Math.abs(split.protein - alone.protein)).toBeLessThan(2);
    expect(split.protein).not.toBe(alone.protein);
  });

  it("gives one macro's share of the calories, or null without a complete day", () => {
    expect(macroShare([board], "protein")).toBeCloseTo(23.2119, 3);
    expect(macroShare([], "protein")).toBeNull();
  });

  it("derives the target split from the suggested grams", () => {
    expect(targetSplit({ protein: 112.5, carbohydrates: 281.25, totalFat: 75 })).toEqual({ protein: 20, carbs: 50, fat: 30 });
    expect(targetSplit(null)).toBeNull();
    expect(targetSplit({ protein: 112.5, carbohydrates: null, totalFat: 75 })).toBeNull();
  });

  it("gives one share series per macro for the detail charts", () => {
    const shares = shareSeries([board]);
    expect(shares.protein[0].value).toBeCloseTo(23.2119, 3);
    expect(shares.fat[0].value).toBeCloseTo(27.9352, 3);
    expect(shares.carbs[0].date).toBe(board.date);
  });

  it("shows at most fourteen bars, the most recent days, inside the range", () => {
    const days = splitHistory(40, () => [80, 200, 60]);
    expect(balanceBars(days, "1M")).toHaveLength(14);
    expect(balanceBars(days, "1W")).toHaveLength(7);
    expect(balanceBars(days, "1M").every((bar) => bar.protein + bar.carbs + bar.fat > 99.9)).toBe(true);
  });

  it("writes the three rows for a balance with a target split", () => {
    // 100 g protein, 180 g carbs, 60 g fat is 24 / 43 / 33: carbs are the farthest off a 20 / 50 / 30 target.
    const days = splitHistory(20, () => [100, 180, 60]);
    const insight = buildChartInsights({
      metric: "balance",
      splitDays: days,
      range: "1M",
      macroTargets: { protein: 112.5, carbohydrates: 281.25, totalFat: 75 },
    });
    expect(insight.averageText).toBe("24 · 43 · 33");
    expect(insight.dayUnit).toBe("P · C · F %");
    expect(insight.targetText).toBe("Protein · carbs · fat");
    expect(insight.rows[0].title).toBe("Carbs is 7 points below your target split");
    expect(insight.rows[0].detail).toBe("Your target split is 20 · 50 · 30%.");
    expect(insight.rows[1]).toMatchObject({ title: "No comparison yet" });
    expect(insight.rows[2].title).toBe("Protein share ran from 24% to 24%");
  });

  it("says when a split matches its target", () => {
    const days = splitHistory(5, () => [50, 125, 33.33]);
    const insight = buildChartInsights({
      metric: "balance", splitDays: days, range: "1M", macroTargets: { protein: 112.5, carbohydrates: 281.25, totalFat: 75 },
    });
    expect(insight.rows[0].title).toBe("In line with your 20 · 50 · 30% target split");
  });

  it("reports where the calories come from when there is no target", () => {
    const days = splitHistory(6, () => [86, 181, 46]);
    const insight = buildChartInsights({ metric: "balance", splitDays: days, range: "1M" });
    expect(insight.rows[0]).toEqual({
      kind: "target", glyph: "target", title: "Where your calories come from", detail: "23% protein, 49% carbs, 28% fat on average.",
    });
  });

  it("reports the share that moved the most against the prior period", () => {
    const days = splitHistory(60, (i) => (i < 30 ? [80, 200, 60] : [100, 200, 66]));
    const insight = buildChartInsights({ metric: "balance", splitDays: days, range: "1M" });
    // Protein 19% → 22%, carbs 48% → 45%, fat 33% → 33%: carbs moved the most.
    expect(insight.change?.direction).toBe("down");
    expect(insight.change?.mover).toBe("carbs");
    expect(insight.change?.text).toBe("▼ Carbs −4 pts vs prior month");
    expect(insight.rows[1].title).toBe("Biggest shift: Carbs 48% → 45%");
  });

  it("stays honest with fewer than three complete days", () => {
    const days = splitHistory(2, () => [86, 181, 46]);
    const insight = buildChartInsights({ metric: "balance", splitDays: days, range: "1M" });
    expect(insight.sparse).toBe("2 days logged · trends need 3");
    expect(insight.change).toBeNull();
    expect(insight.rows[2].title).toBe("Protein share ran from 23% to 23%");
  });
});

describe("the 'Why it matters' copy (AC18)", () => {
  it("is the approved text, word for word", () => {
    expect(WHY_IT_MATTERS.calories).toBe("Calories are the energy in what you eat. Day-to-day swings are normal; your weekly average is what moves your weight.");
    expect(WHY_IT_MATTERS.protein).toBe("Protein keeps you full and protects muscle while you train or lose weight. Spreading it across meals works better than one big serving.");
    expect(WHY_IT_MATTERS.carbs).toBe("Carbs are your body's quickest fuel. Whole grains, fruit and beans bring fiber and vitamins along with them.");
    expect(WHY_IT_MATTERS.fat).toBe("Fat carries vitamins A, D, E and K and keeps meals satisfying. Nuts, olive oil, fish and avocado are good everyday sources.");
    expect(WHY_IT_MATTERS.balance).toBe("This is where your calories come from. There's no single right split; a pattern you can keep matters more than exact numbers.");
  });

  it("exists for every metric the bento shows", () => {
    for (const metric of CHART_METRICS) expect(WHY_IT_MATTERS[metric].length).toBeGreaterThan(40);
    expect(MIN_TREND_DAYS).toBe(3);
  });
});

/** "Tue, Dec 1" for a date key, as lib/dates formatShort writes it. */
function weekday(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${names[new Date(y, m - 1, d).getDay()]}, ${months[m - 1]} ${d}`;
}
