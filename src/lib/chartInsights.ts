/** Plain-language insights for the phone Charts bento and its detail pages
 *  (round 10 E, docs/design/round10/PLAN.md AC15–AC18).
 *
 *  Pure data in, plain words out: no React, no DOM. The numbers come from the
 *  same series TrendChart draws, through the same range model
 *  (components/charts/trendChartModel), so a card, its detail page and the
 *  chart underneath them can never disagree.
 *
 *  Honesty rules:
 *  - Fewer than MIN_TREND_DAYS logged days in a range is "sparse": the card
 *    shows the value it has and says so. It never invents a change.
 *  - A change compares the range with the equally long period before it, and
 *    only when both hold at least MIN_TREND_DAYS logged days.
 *  - A day counts only when the value is complete; a partial macro day is a
 *    gap, exactly as TrendChart treats it. */

import { formatShort } from "./dates";
import {
  buildDaily,
  formatNumber,
  formatRangeCaption,
  resolveRange,
  windowDaily,
  type DailyPoint,
  type TrendPoint,
  type TrendRangeId,
  type TrendSmoothing,
} from "../components/charts/trendChartModel";
import { msg, t } from "../i18n";

export type ChartMetricId = "calories" | "protein" | "carbs" | "fat" | "balance";
export type ChartDirection = "up" | "down" | "steady";
export type MacroKey = "protein" | "carbs" | "fat";

export const CHART_METRICS: readonly ChartMetricId[] = ["calories", "protein", "carbs", "fat", "balance"];

/** Fewer logged days than this in a range is a sparse read, not a trend. */
export const MIN_TREND_DAYS = 3;

export const CHART_METRIC_TITLE: Record<ChartMetricId, string> = {
  get calories() { return t("Calories"); },
  get protein() { return t("Protein"); },
  get carbs() { return t("Carbs"); },
  get fat() { return t("Fat"); },
  get balance() { return t("Macro balance"); },
};

/** AC18, verbatim. */
export const WHY_IT_MATTERS: Record<ChartMetricId, string> = {
  get calories() {
    return t("Calories are the energy in what you eat. Day-to-day swings are normal; your weekly average is what moves your weight.");
  },
  get protein() {
    return t("Protein keeps you full and protects muscle while you train or lose weight. Spreading it across meals works better than one big serving.");
  },
  get carbs() {
    return t("Carbs are your body's quickest fuel. Whole grains, fruit and beans bring fiber and vitamins along with them.");
  },
  get fat() {
    return t("Fat carries vitamins A, D, E and K and keeps meals satisfying. Nuts, olive oil, fish and avocado are good everyday sources.");
  },
  get balance() {
    return t("This is where your calories come from. There's no single right split; a pattern you can keep matters more than exact numbers.");
  },
};

/** How "the period before this one" is named. "All" has nothing before it. */
export const PRIOR_PERIOD_LABEL: Record<TrendRangeId, string | null> = {
  "1W": msg("prior week"),
  "1M": msg("prior month"),
  "3M": msg("prior 3 months"),
  "6M": msg("prior 6 months"),
  "1Y": msg("prior year"),
  All: null,
};

/** Suggested daily targets, when the nutrition profile could produce them. */
export interface MacroTargets {
  readonly protein: number | null;
  readonly carbohydrates: number | null;
  readonly totalFat: number | null;
}

/** One logged day whose protein, carbs and fat are all complete. Grams. */
export interface SplitDay {
  readonly date: string;
  readonly protein: number;
  readonly carbs: number;
  readonly fat: number;
}

/** A split of the macro calories, in percent. */
export interface Split {
  readonly protein: number;
  readonly carbs: number;
  readonly fat: number;
}

const KCAL_PER_GRAM: Record<MacroKey, number> = { protein: 4, carbs: 4, fat: 9 };
const MACRO_NAME: Record<MacroKey, string> = { protein: msg("Protein"), carbs: msg("Carbs"), fat: msg("Fat") };
const MACRO_KEYS: readonly MacroKey[] = ["protein", "carbs", "fat"];

export interface ChartChange {
  readonly direction: ChartDirection;
  /** "▲ 6% vs prior month", "▼ 3% vs prior month" or "– steady". */
  readonly text: string;
  /** The numbers behind the arrow, in words. */
  readonly detail: string | null;
  /** The percent (or, for the balance, percentage points) the text rounds. */
  readonly amount: number;
  /** The balance only: the macro share that moved the most. */
  readonly mover?: MacroKey;
}

export interface InsightRow {
  readonly kind: "target" | "change" | "extremes";
  readonly glyph: "target" | "trendUp" | "trendDown" | "steady" | "spark";
  readonly title: string;
  readonly detail: string | null;
}

export interface ChartInsight {
  readonly metric: ChartMetricId;
  readonly title: string;
  /** The range actually shown: the requested one, or All when the history is too short. */
  readonly range: TrendRangeId;
  /** "Nov 8 – Dec 7, 2026", or null with nothing logged. */
  readonly periodCaption: string | null;
  readonly loggedDays: number;
  /** AC16: the honest note for a sparse range, else null. */
  readonly sparse: string | null;
  /** The plain average in kcal or g. Null for the balance and for nothing logged. */
  readonly average: number | null;
  readonly split: Split | null;
  /** "1,842", "92", "20 · 46 · 31", or "—" with nothing logged. */
  readonly averageText: string;
  /** "kcal avg", "g avg" or "%". */
  readonly averageUnit: string;
  /** "kcal a day", "g a day" or "P · C · F %". */
  readonly dayUnit: string;
  /** "kcal" or "g"; "" for the balance. */
  readonly unit: string;
  /** The card's footer: "Goal 2,100 kcal · 88%", "Target 80 g", "46% of kcal" or "Protein · carbs · fat". */
  readonly targetText: string | null;
  /** Null whenever a change would be invented. */
  readonly change: ChartChange | null;
  /** "What this means": target, change, best and lowest day. */
  readonly rows: readonly InsightRow[];
}

// ---------- formatting ----------

function fmtInt(value: number): string {
  return formatNumber(value, 0);
}

function fmtTarget(value: number): string {
  return Number.isInteger(value) ? formatNumber(value, 0) : formatNumber(value, 1);
}

function pct(value: number): number {
  return Math.round(value);
}

function fmtSplit(split: Split): string {
  return t("{protein}% protein, {carbs}% carbs, {fat}% fat", {
    protein: pct(split.protein),
    carbs: pct(split.carbs),
    fat: pct(split.fat),
  });
}

function fmtPoints(points: number): string {
  const n = Math.abs(pct(points));
  return t("{n, plural, one {# point} other {# points}}", { n });
}

/** AC16 note. Null once there is enough to call it a trend. */
export function sparseNote(days: number): string | null {
  if (days >= MIN_TREND_DAYS) return null;
  if (days === 0) return t("No days logged yet · trends need {min}", { min: MIN_TREND_DAYS });
  return t("{days, plural, one {# day} other {# days}} logged · trends need {min}", { days, min: MIN_TREND_DAYS });
}

// ---------- splits ----------

/** The three macro series as one row per day. A day is kept only when protein,
 *  carbs and fat are all known and add up to some energy; a partial day is
 *  dropped, as TrendChart drops it from each macro chart. */
export function buildSplitDays(
  protein: readonly TrendPoint[],
  carbs: readonly TrendPoint[],
  fat: readonly TrendPoint[],
): SplitDay[] {
  const known = (points: readonly TrendPoint[]) => {
    const map = new Map<string, number>();
    for (const p of points) {
      if (p.value !== null && Number.isFinite(p.value)) map.set(p.date, p.value);
    }
    return map;
  };
  const p = known(protein);
  const c = known(carbs);
  const f = known(fat);
  const out: SplitDay[] = [];
  for (const [date, proteinGrams] of p) {
    const carbsGrams = c.get(date);
    const fatGrams = f.get(date);
    if (carbsGrams === undefined || fatGrams === undefined) continue;
    if (proteinGrams * 4 + carbsGrams * 4 + fatGrams * 9 <= 0) continue;
    out.push({ date, protein: proteinGrams, carbs: carbsGrams, fat: fatGrams });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

function splitOf(grams: { protein: number; carbs: number; fat: number }): Split | null {
  const p = grams.protein * KCAL_PER_GRAM.protein;
  const c = grams.carbs * KCAL_PER_GRAM.carbs;
  const f = grams.fat * KCAL_PER_GRAM.fat;
  const total = p + c + f;
  if (!(total > 0)) return null;
  return { protein: (p / total) * 100, carbs: (c / total) * 100, fat: (f / total) * 100 };
}

/** One day's split of its macro calories. */
export function daySplit(day: SplitDay): Split | null {
  return splitOf(day);
}

/** The calorie-weighted split over several days: a day with more macro
 *  calories counts for more, which is what "where your calories come from"
 *  means over a period. Null with no complete day. */
export function averageSplit(days: readonly SplitDay[]): Split | null {
  if (days.length === 0) return null;
  const sum = { protein: 0, carbs: 0, fat: 0 };
  for (const day of days) {
    sum.protein += day.protein;
    sum.carbs += day.carbs;
    sum.fat += day.fat;
  }
  return splitOf(sum);
}

/** Whole percentages that still add up to 100, so the headline never reads 97%. */
export function roundedSplit(split: Split): { protein: number; carbs: number; fat: number } {
  const floors = { protein: Math.floor(split.protein), carbs: Math.floor(split.carbs), fat: Math.floor(split.fat) };
  let rest = 100 - floors.protein - floors.carbs - floors.fat;
  const byRemainder = [...MACRO_KEYS].sort(
    (a, b) => split[b] - Math.floor(split[b]) - (split[a] - Math.floor(split[a])),
  );
  for (const key of byRemainder) {
    if (rest <= 0) break;
    floors[key] += 1;
    rest -= 1;
  }
  return floors;
}

/** The split the suggested gram targets add up to, or null without a full set. */
export function targetSplit(targets: MacroTargets | null | undefined): Split | null {
  if (!targets) return null;
  const { protein, carbohydrates, totalFat } = targets;
  if (protein == null || carbohydrates == null || totalFat == null) return null;
  if (!(protein > 0) || !(carbohydrates > 0) || !(totalFat > 0)) return null;
  return splitOf({ protein, carbs: carbohydrates, fat: totalFat });
}

/** One macro's share of the macro calories over several days, in percent. */
export function macroShare(days: readonly SplitDay[], macro: MacroKey): number | null {
  const split = averageSplit(days);
  return split ? split[macro] : null;
}

/** One series per macro: that macro's share of the day's macro calories. */
export function shareSeries(days: readonly SplitDay[]): Record<MacroKey, TrendPoint[]> {
  const out: Record<MacroKey, TrendPoint[]> = { protein: [], carbs: [], fat: [] };
  for (const day of days) {
    const split = daySplit(day);
    if (!split) continue;
    for (const key of MACRO_KEYS) out[key].push({ date: day.date, value: split[key] });
  }
  return out;
}

/** The complete days of a range, oldest first. The range is resolved on the
 *  protein-share series, the same window the balance insight reads. */
function splitWindow(days: readonly SplitDay[], daily: readonly DailyPoint[]): SplitDay[] {
  const byDate = new Map(days.map((day) => [day.date, day] as const));
  const out: SplitDay[] = [];
  for (const point of daily) {
    if (point.raw === null) continue;
    const day = byDate.get(point.date);
    if (day) out.push(day);
  }
  return out;
}

/** The last `max` complete days of a range, oldest first, for the mini bars. */
export function balanceBars(days: readonly SplitDay[], range: TrendRangeId, max = 14): Split[] {
  const window = windowedSplit(days, range).win;
  return window.slice(-max).map((day) => daySplit(day)).filter((split): split is Split => split !== null);
}

function windowedSplit(days: readonly SplitDay[], range: TrendRangeId): { win: SplitDay[]; prior: SplitDay[] } {
  const daily = buildDaily(
    days.map((day) => ({ date: day.date, value: daySplit(day)?.protein ?? null })),
    "none",
  );
  const win = windowDaily(daily, resolveRange(daily, range));
  const firstDay = win.length ? win[0].day : null;
  const priorDaily = firstDay === null ? [] : daily.filter((day) => day.day < firstDay && day.day >= firstDay - win.length);
  return { win: splitWindow(days, win), prior: splitWindow(days, priorDaily) };
}

/** The values a bento sparkline draws: the window's trend values, null where
 *  a day is missing, so the line breaks exactly where TrendChart's does. */
export function sparkValues(
  points: readonly TrendPoint[],
  range: TrendRangeId,
  smoothing: TrendSmoothing = "ema",
): (number | null)[] {
  const daily = buildDaily(points, smoothing);
  return windowDaily(daily, resolveRange(daily, range)).map((day) => day.trend);
}

// ---------- the insight ----------

export interface ChartInsightInput {
  readonly metric: ChartMetricId;
  /** The metric's own series. Ignored for the balance. */
  readonly points?: readonly TrendPoint[];
  /** Complete macro days. Required for the balance; used for "% of kcal". */
  readonly splitDays?: readonly SplitDay[];
  /** The requested (shared) range. */
  readonly range: TrendRangeId;
  /** The kcal goal, or the gram target. */
  readonly target?: number | null;
  readonly macroTargets?: MacroTargets | null;
}

interface Average {
  readonly value: number | null;
  readonly logged: number;
}

function averageOf(days: readonly DailyPoint[]): Average {
  let sum = 0;
  let logged = 0;
  for (const day of days) {
    if (day.raw !== null) {
      sum += day.raw;
      logged += 1;
    }
  }
  return { value: logged ? sum / logged : null, logged };
}

function changeGlyph(direction: ChartDirection): InsightRow["glyph"] {
  return direction === "up" ? "trendUp" : direction === "down" ? "trendDown" : "steady";
}

/** A percent change of one average against the prior period's. Null unless
 *  both periods hold MIN_TREND_DAYS logged days. */
function percentChange(
  current: Average,
  prior: Average | null,
  priorLabel: string | null,
  unit: string,
): ChartChange | null {
  if (current.value === null || current.logged < MIN_TREND_DAYS) return null;
  if (!prior || prior.value === null || prior.logged < MIN_TREND_DAYS || !(prior.value > 0)) return null;
  const amount = pct(((current.value - prior.value) / prior.value) * 100);
  const detail = t("From an average of {from} to {to} {unit} a day.", {
    from: fmtInt(prior.value),
    to: fmtInt(current.value),
    unit,
  });
  const name = priorLabel === null ? t("the prior period") : t(priorLabel);
  if (amount === 0) return { direction: "steady", text: t("– steady"), detail, amount: 0 };
  if (amount > 0) return { direction: "up", text: t("▲ {amount}% vs {name}", { amount, name }), detail, amount };
  return { direction: "down", text: t("▼ {amount}% vs {name}", { amount: -amount, name }), detail, amount };
}

/** The change row when there is nothing honest to compare. */
function noComparison(sparse: string | null, priorLabel: string | null): InsightRow {
  if (sparse) return { kind: "change", glyph: "steady", title: t("No comparison yet"), detail: sparse };
  if (!priorLabel) {
    return { kind: "change", glyph: "steady", title: t("No comparison yet"), detail: t("There is no earlier period to compare with.") };
  }
  return {
    kind: "change",
    glyph: "steady",
    title: t("No comparison yet"),
    detail: t("Fewer than {min} days are logged in the {priorLabel}.", { min: MIN_TREND_DAYS, priorLabel: t(priorLabel) }),
  };
}

function changeRow(change: ChartChange, priorLabel: string | null): InsightRow {
  const period = priorLabel === null ? t("prior period") : t(priorLabel);
  if (change.direction === "steady") {
    return { kind: "change", glyph: "steady", title: t("Steady vs the {period}", { period }), detail: change.detail };
  }
  const verb = change.direction === "up" ? t("Up") : t("Down");
  return {
    kind: "change",
    glyph: changeGlyph(change.direction),
    title: t("{verb} {amount}% from the {period}", { verb, amount: Math.abs(change.amount), period }),
    detail: change.detail,
  };
}

/** Everything the card and the detail page say about one metric in one range. */
export function buildChartInsights(input: ChartInsightInput): ChartInsight {
  const { metric } = input;
  const title = CHART_METRIC_TITLE[metric];
  if (metric === "balance") return balanceInsight(input, title);
  return metricInsight(input, title);
}

function metricInsight(input: ChartInsightInput, title: string): ChartInsight {
  const { metric } = input;
  const daily = buildDaily(input.points ?? [], "ema");
  const range = resolveRange(daily, input.range);
  const win = windowDaily(daily, range);
  const logged = win.filter((day) => day.raw !== null);
  const firstDay = win.length ? win[0].day : null;
  const priorDaily = firstDay === null ? [] : daily.filter((day) => day.day < firstDay && day.day >= firstDay - win.length);
  const prior = priorDaily.length ? averageOf(priorDaily) : null;
  const priorLabel = PRIOR_PERIOD_LABEL[range];
  const sparse = sparseNote(logged.length);
  const average = averageOf(logged);
  const unit = metric === "calories" ? "kcal" : "g";
  const target = input.target != null && input.target > 0 ? input.target : null;
  const change = percentChange(average, prior, priorLabel, unit);

  // "% of kcal" reads the complete split days inside this window.
  const byDate = new Map((input.splitDays ?? []).map((day) => [day.date, day] as const));
  const splitWin: SplitDay[] = [];
  for (const day of logged) {
    const hit = byDate.get(day.date);
    if (hit) splitWin.push(hit);
  }
  const share = metric === "calories" ? null : macroShare(splitWin, metric as MacroKey);

  // ---- footer: the target when one exists, else the share of calories ----
  let targetText: string | null = null;
  if (metric === "calories") {
    if (target) {
      targetText = average.value === null
        ? t("Goal {target} kcal", { target: fmtTarget(target) })
        : t("Goal {target} kcal · {percent}%", { target: fmtTarget(target), percent: pct((average.value / target) * 100) });
    }
  } else if (target) {
    targetText = t("Target {target} g", { target: fmtTarget(target) });
  } else if (share !== null) {
    targetText = t("{percent}% of kcal", { percent: pct(share) });
  }

  // ---- What this means ----
  const rows: InsightRow[] = [];
  const hitDays = logged.filter((day) => (day.raw as number) >= (target ?? Infinity)).length;
  const underDays = logged.filter((day) => (day.raw as number) <= (target ?? -Infinity)).length;
  if (average.value === null) {
    rows.push({
      kind: "target",
      glyph: "target",
      title: target
        ? metric === "calories"
          ? t("Goal {target} kcal", { target: fmtTarget(target) })
          : t("Target {target} g", { target: fmtTarget(target) })
        : t("No days logged yet"),
      detail: null,
    });
  } else if (target) {
    const percent = pct((average.value / target) * 100);
    rows.push(
      metric === "calories"
        ? {
            kind: "target",
            glyph: "target",
            title: t("{percent}% of your {target} kcal goal", { percent, target: fmtTarget(target) }),
            detail: t("You came in under it on {underDays} of {logged} logged days.", { underDays, logged: logged.length }),
          }
        : {
            kind: "target",
            glyph: "target",
            title: t("{percent}% of your {target} g target", { percent, target: fmtTarget(target) }),
            detail: t("You hit it on {hitDays} of {logged} logged days.", { hitDays, logged: logged.length }),
          },
    );
  } else if (share !== null) {
    rows.push({
      kind: "target",
      glyph: "target",
      title: metric === "calories"
        ? t("{value} kcal a day on average", { value: fmtInt(average.value) })
        : t("{percent}% of your kcal", { percent: pct(share) }),
      detail: metric === "calories"
        ? t("No calorie goal is set.")
        : t("{value} g a day on average.", { value: fmtInt(average.value) }),
    });
  } else {
    rows.push({
      kind: "target",
      glyph: "target",
      title: metric === "calories"
        ? t("{value} kcal a day on average", { value: fmtInt(average.value) })
        : t("No complete macro days yet"),
      detail: metric === "calories" ? t("No calorie goal is set.") : t("Some foods did not list all macros."),
    });
  }
  rows.push(change ? changeRow(change, priorLabel) : noComparison(sparse, priorLabel));
  rows.push(extremesRow(logged, unit, metric === "protein" ? "Best" : "Highest"));

  return {
    metric,
    title,
    range,
    periodCaption: win.length ? formatRangeCaption(win[0].date, win[win.length - 1].date) : null,
    loggedDays: logged.length,
    sparse,
    average: average.value,
    split: null,
    averageText: average.value === null ? "—" : fmtInt(average.value),
    averageUnit: metric === "calories" ? t("kcal avg") : t("g avg"),
    dayUnit: t("{unit} a day", { unit }),
    unit,
    targetText,
    change,
    rows,
  };
}

/** Best and lowest day. "Best" is reserved for protein, where more is the
 *  goal; calories, carbs and fat say "Highest", because up is not better. */
function extremesRow(logged: readonly DailyPoint[], unit: string, highLabel: "Best" | "Highest"): InsightRow {
  const value = (day: DailyPoint) => day.raw as number;
  const highLabelText = highLabel === "Best" ? t("Best") : t("Highest");
  if (logged.length === 0) return { kind: "extremes", glyph: "spark", title: t("No days logged yet"), detail: null };
  if (logged.length === 1) {
    const only = logged[0];
    return {
      kind: "extremes",
      glyph: "spark",
      title: t("Only one day logged: {date} · {value} {unit}", { date: formatShort(only.date), value: fmtInt(value(only)), unit }),
      detail: null,
    };
  }
  let high = logged[0];
  let low = logged[0];
  for (const day of logged) {
    if (value(day) > value(high)) high = day;
    if (value(day) < value(low)) low = day;
  }
  return {
    kind: "extremes",
    glyph: "spark",
    title: t("{highLabel} day: {date} · {value} {unit}", { highLabel: highLabelText, date: formatShort(high.date), value: fmtInt(value(high)), unit }),
    detail: t("Lowest: {date} · {value} {unit}", { date: formatShort(low.date), value: fmtInt(value(low)), unit }),
  };
}

function balanceInsight(input: ChartInsightInput, title: string): ChartInsight {
  const days = input.splitDays ?? [];
  const { win, prior } = windowedSplit(days, input.range);
  const daily = buildDaily(
    days.map((day) => ({ date: day.date, value: daySplit(day)?.protein ?? null })),
    "none",
  );
  const range = resolveRange(daily, input.range);
  const sparse = sparseNote(win.length);
  const priorLabel = PRIOR_PERIOD_LABEL[range];
  const split = averageSplit(win);
  const priorSplit = averageSplit(prior);
  const target = targetSplit(input.macroTargets);
  const rounded = split ? roundedSplit(split) : null;

  // The balance has no single number, so its change is the macro share that
  // moved the most, in percentage points. It still needs three days a side.
  let change: ChartChange | null = null;
  if (split && priorSplit && win.length >= MIN_TREND_DAYS && prior.length >= MIN_TREND_DAYS) {
    let mover: MacroKey = "protein";
    for (const key of MACRO_KEYS) {
      if (Math.abs(split[key] - priorSplit[key]) > Math.abs(split[mover] - priorSplit[mover])) mover = key;
    }
    const amount = pct(split[mover] - priorSplit[mover]);
    const detail = t("Compared with the {priorLabel}: {split}.", {
      priorLabel: priorLabel === null ? String(priorLabel) : t(priorLabel),
      split: fmtSplit(priorSplit),
    });
    const name = priorLabel === null ? t("the prior period") : t(priorLabel);
    if (amount === 0) change = { direction: "steady", text: t("– steady"), detail, amount: 0, mover };
    else if (amount > 0) change = { direction: "up", text: t("▲ {macro} +{amount} pts vs {name}", { macro: t(MACRO_NAME[mover]), amount, name }), detail, amount, mover };
    else change = { direction: "down", text: t("▼ {macro} −{amount} pts vs {name}", { macro: t(MACRO_NAME[mover]), amount: -amount, name }), detail, amount, mover };
  }

  const rows: InsightRow[] = [];
  // 1. Against the target split, when one exists; else where the calories come from.
  if (split && target) {
    let farthest: MacroKey = "protein";
    for (const key of MACRO_KEYS) {
      if (Math.abs(split[key] - target[key]) > Math.abs(split[farthest] - target[farthest])) farthest = key;
    }
    const gap = split[farthest] - target[farthest];
    const targetText = `${pct(target.protein)} · ${pct(target.carbs)} · ${pct(target.fat)}%`;
    rows.push(
      Math.abs(gap) < 0.5
        ? { kind: "target", glyph: "target", title: t("In line with your {target} target split", { target: targetText }), detail: t("Your split: {split}.", { split: fmtSplit(split) }) }
        : {
            kind: "target",
            glyph: "target",
            title: t("{macro} is {points} {direction} your target split", {
              macro: t(MACRO_NAME[farthest]),
              points: fmtPoints(gap),
              direction: gap > 0 ? t("above") : t("below"),
            }),
            detail: t("Your target split is {target}.", { target: targetText }),
          },
    );
  } else if (split) {
    rows.push({ kind: "target", glyph: "target", title: t("Where your calories come from"), detail: t("{split} on average.", { split: fmtSplit(split) }) });
  } else {
    rows.push({ kind: "target", glyph: "target", title: t("No complete macro days yet"), detail: t("Some foods did not list all macros.") });
  }
  // 2. Against the prior period.
  if (change && split && priorSplit) {
    const mover = change.mover ?? "protein";
    rows.push(
      change.direction === "steady"
        ? { kind: "change", glyph: "steady", title: t("Steady split vs the {period}", { period: priorLabel === null ? t("prior period") : t(priorLabel) }), detail: change.detail }
        : {
            kind: "change",
            glyph: changeGlyph(change.direction),
            title: t("Biggest shift: {macro} {from}% → {to}%", {
              macro: t(MACRO_NAME[mover]),
              from: pct(priorSplit[mover]),
              to: pct(split[mover]),
            }),
            detail: change.detail,
          },
    );
  } else {
    rows.push(noComparison(sparse, priorLabel));
  }
  // 3. The widest and narrowest protein share: the balance's best and lowest day.
  const shares = win.map((day) => ({ date: day.date, value: daySplit(day)?.protein ?? 0 }));
  if (shares.length >= 2) {
    let high = shares[0];
    let low = shares[0];
    for (const s of shares) {
      if (s.value > high.value) high = s;
      if (s.value < low.value) low = s;
    }
    rows.push({
      kind: "extremes",
      glyph: "spark",
      title: t("Protein share ran from {low}% to {high}%", { low: pct(low.value), high: pct(high.value) }),
      detail: t("Lowest: {low} · Highest: {high}", { low: formatShort(low.date), high: formatShort(high.date) }),
    });
  } else if (shares.length === 1) {
    rows.push({
      kind: "extremes",
      glyph: "spark",
      title: t("Only one complete day logged: {date}", { date: formatShort(shares[0].date) }),
      detail: split ? `${rounded!.protein} · ${rounded!.carbs} · ${rounded!.fat}%` : null,
    });
  } else {
    rows.push({ kind: "extremes", glyph: "spark", title: t("No complete macro days yet"), detail: null });
  }

  return {
    metric: "balance",
    title,
    range,
    periodCaption: win.length ? formatRangeCaption(win[0].date, win[win.length - 1].date) : null,
    loggedDays: win.length,
    sparse,
    average: null,
    split,
    averageText: rounded ? `${rounded.protein} · ${rounded.carbs} · ${rounded.fat}` : "—",
    averageUnit: "%",
    dayUnit: "P · C · F %",
    unit: "",
    targetText: t("Protein · carbs · fat"),
    change,
    rows,
  };
}
