import { beforeEach, describe, expect, it } from "vitest";
import type { MicronutrientScore, MicronutrientSegment } from "../src/components/diaryNutrientPreviewModel";
import type { NutrientId } from "../src/data/nutrients";
import { evaluateDay, earnReaches, emptyDayRecord, newlyCovered, CALORIE_CEILING, MOMENT_GAP_MS, type DayInputs, type DayRecord } from "../src/components/mascot/evaluateCompletion";
import { applyMoment, emptyLedger, grantLoggingItems, sanitizeLedger, MAX_ITEMS_PER_WEEK, ITEM_GAP_MS, type Ledger } from "../src/components/mascot/rewardLedger";
import { loggingDays } from "../src/components/mascot/loggingDays";
import { isSupplementFood } from "../src/components/mascot/earnCoverage";
import { mascotPropsAllowed, MASCOT_EVENT_ALLOWLIST } from "../src/components/mascot/mascotAnalytics";
import { nutrientsAboveLimit } from "../src/lib/upperLimits";
import { allStickerIds, STICKER_TOTAL } from "../src/components/mascot/catalog";

const VIT: NutrientId[] = ["vitaminC", "vitaminD", "thiamin"];
const MIN: NutrientId[] = ["calcium", "iron"];
const ELE: NutrientId[] = ["potassium", "chloride"];

function score(covered: ReadonlySet<NutrientId> = new Set()): MicronutrientScore {
  const mk = (ids: NutrientId[], group: MicronutrientSegment["group"]): MicronutrientSegment[] =>
    ids.map((id) => ({ id, label: id, group, state: covered.has(id) ? "covered" : "low", coverage: covered.has(id) ? 1 : 0.2 }));
  const segments = [...mk(VIT, "vitamin"), ...mk(MIN, "mineral"), ...mk(ELE, "electrolyte")];
  const c = (g: string) => ({ covered: segments.filter((s) => s.group === g && s.state === "covered").length, total: segments.filter((s) => s.group === g).length });
  return { segments, covered: segments.filter((s) => s.state === "covered").length, total: segments.length, score: 50, vitamins: c("vitamin"), minerals: c("mineral"), electrolytes: c("electrolyte"), lowLabels: [] };
}

const DAY = "2026-12-10";
function input(over: Partial<DayInputs> & { cov?: NutrientId[] } = {}): DayInputs {
  const cov = new Set(over.cov ?? []);
  return { dayKey: DAY, todayKey: DAY, isSample: false, hasEntries: true, score: score(cov), earnCovered: cov, aboveLimit: [], caloriesRatio: 0.9, ...over };
}
const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);

describe("one moment per group and per day", () => {
  it("plays the full moment once, then never again that day", () => {
    const all = [...VIT, ...MIN, ...ELE];
    const plan = evaluateDay(input({ cov: all }), emptyDayRecord(), NOW);
    expect(plan.kind).toBe("full");
    const { ledger } = applyMoment(emptyLedger(), plan, { dayKey: DAY, now: NOW, logging: 0 });
    // An edit pushes the ring across full again later the same day: no replay, no second award.
    const again = evaluateDay(input({ cov: all }), ledger.celebrated[DAY], NOW + 3_600_000);
    expect(again.kind).toBe("none");
    expect(ledger.counters.fullDays).toBe(1);
  });

  it("plays a group once per day and merges two groups into one moment", () => {
    const plan = evaluateDay(input({ cov: [...VIT, ...MIN] }), emptyDayRecord(), NOW);
    expect(plan.kind).toBe("group");
    expect(plan.groups).toEqual(["vitamins", "minerals"]);
    const { ledger } = applyMoment(emptyLedger(), plan, { dayKey: DAY, now: NOW, logging: 0 });
    expect(ledger.celebrated[DAY].moments).toBe(1);
    expect(evaluateDay(input({ cov: [...VIT, ...MIN] }), ledger.celebrated[DAY], NOW + 200_000).kind).toBe("none");
  });

  it("holds a second group back for 90 seconds, then allows it (and never marks the held one as played)", () => {
    const rec: DayRecord = { ...emptyDayRecord(), groups: ["vitamins"], moments: 1, lastMomentAt: NOW };
    const cov = [...VIT, ...MIN];
    expect(evaluateDay(input({ cov }), rec, NOW + 30_000)).toMatchObject({ kind: "none", reason: "cooldown" });
    expect(evaluateDay(input({ cov }), rec, NOW + MOMENT_GAP_MS + 1)).toMatchObject({ kind: "group", groups: ["minerals"] });
  });

  it("allows at most three group moments a day", () => {
    const rec: DayRecord = { ...emptyDayRecord(), groups: [], moments: 3, lastMomentAt: NOW - 1_000_000 };
    expect(evaluateDay(input({ cov: VIT }), rec, NOW)).toMatchObject({ kind: "none", reason: "cap" });
  });

  it("never celebrates or earns for a past day, the sample diary or an empty day", () => {
    const all = [...VIT, ...MIN, ...ELE];
    expect(evaluateDay(input({ cov: all, dayKey: "2026-12-09" }), emptyDayRecord(), NOW)).toMatchObject({ kind: "none", reason: "not-today" });
    expect(evaluateDay(input({ cov: all, isSample: true }), emptyDayRecord(), NOW).kind).toBe("none");
    expect(evaluateDay(input({ cov: all, hasEntries: false }), emptyDayRecord(), NOW).kind).toBe("none");
  });

  it("does not celebrate Macros: only the three micronutrient groups exist", () => {
    const plan = evaluateDay(input({ cov: [...VIT, ...MIN, ...ELE] }), emptyDayRecord(), NOW);
    expect(plan.groups).not.toContain("macros" as never);
  });
});

describe("upper-limit pause", () => {
  it("a nutrient above its upper limit pauses its group, and the full moment, but clean groups still play", () => {
    const plan = evaluateDay(input({ cov: [...VIT, ...MIN, ...ELE], aboveLimit: ["calcium"] }), emptyDayRecord(), NOW);
    expect(plan.kind).toBe("group");
    expect(plan.groups).toEqual(["vitamins", "electrolytes"]);
    expect(plan.groups).not.toContain("minerals");
    expect(plan.headsUp).toEqual(["calcium"]);
  });
  it("announces a heads-up once per nutrient per day", () => {
    const rec: DayRecord = { ...emptyDayRecord(), headsUp: ["calcium"] };
    expect(evaluateDay(input({ cov: [], aboveLimit: ["calcium"] }), rec, NOW).headsUp).toEqual([]);
  });
  it("reads the limit from the registry units and ignores an unknown amount", () => {
    const t = (sum: number | null, unit: "mg" | "mcg" = "mg") => ({ sum, unit });
    expect(nutrientsAboveLimit({ calcium: t(2600), iron: t(30), zinc: t(null), vitaminD: t(120, "mcg") })).toEqual(["vitaminD", "calcium"].sort((a, b) => ["vitaminC", "vitaminD", "vitaminB6", "calcium"].indexOf(a) - ["vitaminC", "vitaminD", "vitaminB6", "calcium"].indexOf(b)));
    expect(nutrientsAboveLimit({ calcium: t(2600, "mcg") as never })).toEqual([]);
  });
});

describe("the 115% calorie nod", () => {
  const cov = [...VIT, ...MIN, ...ELE];
  it("above 115% of the goal is a quiet nod: no moment, nothing earned", () => {
    const plan = evaluateDay(input({ cov, caloriesRatio: CALORIE_CEILING + 0.01 }), emptyDayRecord(), NOW);
    expect(plan.kind).toBe("nod");
    expect(plan.earn).toEqual({ groups: [], full: false });
    const { ledger, awards } = applyMoment(emptyLedger(), plan, { dayKey: DAY, now: NOW, logging: 0 });
    expect(awards).toEqual([]);
    expect(ledger.counters.goalDays).toBe(0);
  });
  it("exactly 115%, or no calorie goal, still celebrates", () => {
    expect(evaluateDay(input({ cov, caloriesRatio: CALORIE_CEILING }), emptyDayRecord(), NOW).kind).toBe("full");
    expect(evaluateDay(input({ cov, caloriesRatio: null }), emptyDayRecord(), NOW).kind).toBe("full");
  });
});

describe("the supplement cap", () => {
  it("counts supplements at most 50% of the target toward earning", () => {
    expect(earnReaches(0.4, 5)).toBe(false); // 0.4 + 0.5 = 0.9
    expect(earnReaches(0.5, 0.5)).toBe(true);
    expect(earnReaches(0.5, 3)).toBe(true);
    expect(earnReaches(0, 10)).toBe(false); // supplements alone never earn
    expect(earnReaches(1, 0)).toBe(true);
    expect(earnReaches(null, null)).toBe(false);
  });
  it("a day that only reaches the ring with supplements celebrates but earns nothing", () => {
    const all = [...VIT, ...MIN, ...ELE];
    const inp = input({ cov: all });
    const capped = new Set<NutrientId>(all.filter((id) => id !== "iron"));
    const plan = evaluateDay({ ...inp, earnCovered: capped }, emptyDayRecord(), NOW);
    expect(plan.kind).toBe("full"); // the ring is full, so the buddy still celebrates
    expect(plan.earn.full).toBe(false); // but iron only got there through supplements
    expect(plan.earn.groups).toEqual(["vitamins", "electrolytes"]);
  });
  it("finds supplements by name", () => {
    expect(isSupplementFood({ name: "Multivitamin gummies" })).toBe(true);
    expect(isSupplementFood({ name: "Vitamin D softgel" })).toBe(true);
    expect(isSupplementFood({ name: "Oranges, raw" })).toBe(false);
  });
});

describe("item caps and ladders", () => {
  const plan = (n: number) => ({ kind: "group" as const, groups: ["vitamins" as const], earn: { groups: ["vitamins" as const], full: false }, headsUp: [], n });
  it("awards one item a day, queues the rest, and gaps awards by ten minutes", () => {
    let l: Ledger = emptyLedger();
    l = applyMoment(l, plan(1), { dayKey: DAY, now: NOW, logging: 0 }).ledger; // goal day 1 -> headband
    expect(l.owned).toEqual(["headband"]);
    const second = applyMoment(l, { ...plan(2), groups: ["minerals"], earn: { groups: ["minerals"], full: false } }, { dayKey: DAY, now: NOW + ITEM_GAP_MS + 1, logging: 7 });
    expect(second.ledger.owned).toEqual(["headband"]); // one a day: the beanie waits
    expect(grantLoggingItems(second.ledger, { dayKey: DAY, now: NOW + 2 * ITEM_GAP_MS, logging: 7 }).awards).toEqual([]);
    const nextDay = grantLoggingItems(second.ledger, { dayKey: "2026-12-11", now: NOW + 86_400_000, logging: 7 });
    expect(nextDay.awards).toEqual([{ kind: "cosmetic", id: "bandana" }]); // the oldest rung due comes first
  });
  it("never awards more than four items in a week", () => {
    let l = emptyLedger();
    for (let i = 0; i < 6; i++) {
      const day = `2026-12-0${i + 1}`;
      l = grantLoggingItems(l, { dayKey: day, now: NOW + i * 86_400_000, logging: 100 }).ledger;
    }
    expect(l.owned.length).toBe(MAX_ITEMS_PER_WEEK);
  });
  it("earns stickers at the 1st completion and never for an over-target or supplement-only group", () => {
    const r = applyMoment(emptyLedger(), plan(1), { dayKey: DAY, now: NOW, logging: 0 });
    expect(r.awards).toContainEqual({ kind: "sticker", id: "vitamins:1" });
    const none = applyMoment(emptyLedger(), { kind: "group", groups: ["vitamins"], earn: { groups: [], full: false }, headsUp: [] }, { dayKey: DAY, now: NOW, logging: 0 });
    expect(none.awards).toEqual([]);
  });
  it("has 18 stickers: three groups of four plus six full days", () => {
    expect(allStickerIds().length).toBe(STICKER_TOTAL);
    expect(STICKER_TOTAL).toBe(18);
  });
  it("sanitises a damaged or future ledger instead of trusting it", () => {
    expect(sanitizeLedger({ v: 99, owned: ["beanie"] }).owned).toEqual([]);
    expect(sanitizeLedger({ v: 1, owned: ["beanie", 5], equipped: { head: "scarf" } }).equipped).toEqual({});
  });
  it("stores ids and day keys only: no nutrient values", () => {
    const { ledger } = applyMoment(emptyLedger(), plan(1), { dayKey: DAY, now: NOW, logging: 0 });
    const json = JSON.stringify(ledger);
    ["vitaminC", "calcium", "kcal", "score", "covered"].forEach((w) => expect(json).not.toContain(w));
  });
});

describe("days logged with a grace day", () => {
  const set = (...d: string[]) => new Set(d);
  it("counts a plain run ending today, or yesterday while today is empty", () => {
    expect(loggingDays(set("2026-12-08", "2026-12-09", "2026-12-10"), DAY).days).toBe(3);
    expect(loggingDays(set("2026-12-08", "2026-12-09"), DAY).days).toBe(2);
    expect(loggingDays(set("2026-12-07"), DAY).days).toBe(0);
  });
  it("bridges one missed day, but only one in any rolling 7 days", () => {
    expect(loggingDays(set("2026-12-10", "2026-12-08", "2026-12-07"), DAY)).toMatchObject({ days: 3, bridged: ["2026-12-09"] });
    expect(loggingDays(set("2026-12-10", "2026-12-08", "2026-12-06", "2026-12-05"), DAY).days).toBe(2);
  });
  it("does not shift a day across daylight saving changes", () => {
    const keys = ["2026-03-07", "2026-03-08", "2026-03-09", "2026-11-01", "2026-11-02"];
    expect(loggingDays(set("2026-03-07", "2026-03-08", "2026-03-09"), "2026-03-09").days).toBe(3);
    expect(loggingDays(set(keys[3], keys[4]), "2026-11-02").days).toBe(2);
  });
});

describe("tier 1 and analytics", () => {
  it("lists nutrients that just became covered, collapsing a batch", () => {
    expect(newlyCovered(new Set<NutrientId>(["vitaminC"]), score(new Set<NutrientId>(["vitaminC", "vitaminD", "calcium"])))).toEqual(["vitaminD", "calcium"]);
  });
  it("only allows the five enumerated events with enumerated values or catalog ids", () => {
    expect(Object.keys(MASCOT_EVENT_ALLOWLIST).sort()).toEqual(["mascot_cap_tab_opened", "mascot_hidden", "mascot_item_equipped", "mascot_reward_earned", "mascot_shown"]);
    expect(mascotPropsAllowed("mascot_hidden", { via: "swipe" })).toBe(true);
    expect(mascotPropsAllowed("mascot_reward_earned", { reward_kind: "cosmetic", reward_id: "beanie" })).toBe(true);
    // Health data, group names, scores and counts are rejected, whatever the event.
    expect(mascotPropsAllowed("mascot_reward_earned", { reward_kind: "cosmetic", reward_id: "beanie", group: "vitamins" })).toBe(false);
    expect(mascotPropsAllowed("mascot_reward_earned", { reward_kind: "cosmetic", reward_id: "beanie", score: 28 })).toBe(false);
    expect(mascotPropsAllowed("mascot_item_equipped", { slot: "head", item_id: "Vitamin C 28 of 28" })).toBe(false);
    expect(mascotPropsAllowed("mascot_hidden", { via: 3 })).toBe(false);
  });
});

beforeEach(() => { /* pure tests: no shared state */ });
