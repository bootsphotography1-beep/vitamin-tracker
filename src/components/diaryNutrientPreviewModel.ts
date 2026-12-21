import { NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import type { NutrientTotal } from "../lib/nutrition";
import type { NutritionProfile } from "../lib/nutrientReference";
import { customMacroSplit, estimateNutritionTargets, GENERAL_REFERENCE_KCAL, MACRO_SPLITS, type MacroSplit, type NutritionTargets } from "../lib/nutritionTargets";
import { EM_DASH, formatAmountWithUnit, formatGroupedInteger, MACRO_ORDER } from "./macroTotalsModel";
import {
  buildProgressRow,
  MICRONUTRIENT_PROGRESS_IDS,
  type NutrientProgressRow,
  type ProgressStatus,
} from "./nutrientProgressModel";
import { resolveReference } from "./reference/referenceState";
import { toneOf, type MicroTone } from "../lib/v7Micros";
import { msg, t } from "../i18n";

/** The Diary's daily-nutrient console (Cronometer target-bar clarity × Mike
 *  open-canvas restraint).
 *
 *  Reuses the authoritative reference model (nutrientProgressModel →
 *  referenceState) and personalized targets so no number is ever invented.
 *  Unknown amounts remain `—`. */

/** Core three readings preserved for compatibility. */
export const DIARY_PREVIEW_NUTRIENTS: NutrientId[] = ["fiber", "iron", "vitaminC"];

/** Extended Cronometer-depth micronutrients displayed alongside core readings. */
export const DIARY_EXTENDED_MICRONUTRIENTS: NutrientId[] = ["calcium", "magnesium", "vitaminD"];

const MACRO_NAMES: Record<string, string> = {
  protein: msg("Protein"),
  carbohydrates: msg("Carbs"),
  totalFat: msg("Fat"),
};

const MACRO_KCAL_PER_G: Record<string, number> = {
  protein: 4,
  carbohydrates: 4,
  totalFat: 9,
};

export interface DiaryPreviewReading {
  id: NutrientId;
  label: string;
  /** "16 of 28 g" for a known amount, an em dash when nothing reported it. */
  text: string;
  /** 0..1, the exact observed ratio against the active reference. */
  fill: number;
  /** The progress state, which drives the below / reached / neutral colour. */
  status: ProgressStatus;
  /** True when the known sum covers only some of the logged foods. */
  partial: boolean;
}

export interface DiaryMacroSegment {
  id: NutrientId;
  slug: "protein" | "carbohydrates" | "total-fat";
  label: string;
  gramsText: string;
  sharePercent: number;
}

export interface DiaryTargetBar {
  id: "energy" | "protein" | "carbohydrates" | "totalFat";
  slug: "energy" | "protein" | "carbohydrates" | "total-fat";
  label: string;
  /** e.g. "2,320 / 2,000 kcal" or "160.8 / 133 g" or "— / 2,000 kcal". */
  text: string;
  /** Rounded percentage of target (may exceed 100), or null when unknown. */
  percent: number | null;
  /** Clamped 0..100 fill width for the horizontal track. */
  fillPercent: number;
  overTarget: boolean;
}

export interface DiaryNutrientPreviewModel {
  /** "1,382 kcal", or "— kcal" when nothing reported energy. */
  energyText: string;
  /** "Protein 86 g · Carbs 119 g · Fat 32 g". */
  macroLine: string;
  macroSegments: DiaryMacroSegment[];
  /** Cronometer-style Energy + Protein + Carbs + Fat progress bars. */
  targetBars: DiaryTargetBar[];
  /** True when targetBars use the user's personalized maintenance estimate. */
  usesPersonalizedTargets: boolean;
  readings: DiaryPreviewReading[];
  extendedReadings: DiaryPreviewReading[];
  hasMissingAmounts: boolean;
}

/** One named macro and its amount, or a dash for missing data. */
export function diaryMacroSegment(id: NutrientId, total: NutrientTotal | undefined): string {
  const amount = total?.sum;
  const grams = amount == null || !Number.isFinite(amount) ? EM_DASH : formatAmountWithUnit(amount, "g");
  return t("{macro} {amount}", { macro: MACRO_NAMES[id] ? t(MACRO_NAMES[id]) : id, amount: grams });
}

export function previewReadingText(id: NutrientId, row: NutrientProgressRow, total: NutrientTotal): string {
  if (row.status === "no-data") return EM_DASH;
  if (row.status === "no-reference" || row.status === "different-forms") {
    const sum = total.sum;
    return sum == null ? EM_DASH : formatAmountWithUnit(sum, NUTRIENT_MAP[id].unit);
  }
  return row.amountText;
}

function buildReading(
  id: NutrientId,
  totals: Record<NutrientId, NutrientTotal>,
  profile: NutritionProfile,
): DiaryPreviewReading {
  const total = totals[id];
  const row = buildProgressRow(id, total, profile);
  return {
    id,
    label: t(row.label),
    text: previewReadingText(id, row, total),
    fill: row.fill,
    status: row.status,
    partial: row.partial,
  };
}

function formatTargetAmount(value: number, unit: "kcal" | "g"): string {
  if (unit === "kcal") return formatGroupedInteger(value);
  return value >= 100 ? formatGroupedInteger(Math.round(value)) : String(Math.round(value * 10) / 10);
}

function buildTargetBar(
  id: DiaryTargetBar["id"],
  slug: DiaryTargetBar["slug"],
  label: string,
  unit: "kcal" | "g",
  sum: number | null | undefined,
  target: number | null,
): DiaryTargetBar {
  const known = sum != null && Number.isFinite(sum);
  const consumedStr = known
    ? unit === "kcal"
      ? formatGroupedInteger(sum)
      : formatAmountWithUnit(sum, "g").replace(/ g$/, "")
    : EM_DASH;
  const targetStr = target != null && Number.isFinite(target) && target > 0
    ? formatTargetAmount(target, unit)
    : null;
  const text = targetStr ? `${consumedStr} / ${targetStr} ${unit}` : `${consumedStr} ${unit}`;
  const pct = known && target != null && target > 0 ? Math.round((sum / target) * 100) : null;
  const fillPercent = pct == null ? 0 : Math.min(100, Math.max(pct > 0 ? 3 : 0, pct));
  return {
    id,
    slug,
    label,
    text,
    percent: pct,
    fillPercent,
    overTarget: pct != null && pct > 100,
  };
}

function targetsFromSplit(split: MacroSplit): NutritionTargets {
  return {
    energy: GENERAL_REFERENCE_KCAL,
    protein: (GENERAL_REFERENCE_KCAL * split.protein) / 4,
    carbohydrates: (GENERAL_REFERENCE_KCAL * split.carbohydrates) / 4,
    totalFat: (GENERAL_REFERENCE_KCAL * split.totalFat) / 9,
  };
}

function ownSplitOnReference(profile: NutritionProfile): NutritionTargets | null {
  if (profile.goal === "track-only") return null;
  const split = customMacroSplit(profile.macroSplit);
  return split ? targetsFromSplit(split) : null;
}

/** Whether the macro targets are the person's own: a calculated goal, or a split they chose. This is the
 *  `personalizedTargets` argument of buildMacroColumns. */
export function hasPersonalMacroTargets(profile: NutritionProfile, personalized: NutritionTargets | null): boolean {
  return personalized != null || ownSplitOnReference(profile) != null;
}

export function selectDiaryTargets(
  profile: NutritionProfile,
  personalized = estimateNutritionTargets(profile),
): NutritionTargets {
  if (personalized) return personalized;
  // No calorie goal to calculate, but the person chose a macro split (Daily targets): it applies to the general
  // reference energy this fallback already uses. It is the same single split, profile.macroSplit.
  const own = ownSplitOnReference(profile);
  if (own) return own;
  // Nothing chosen yet: the goal's own split on the same reference energy. This is exactly what Daily targets shows
  // before a preset is picked (Balanced: 100 / 250 / 67 g), so Today and Daily targets never disagree. Track-only has
  // no split to show, so it keeps the general nutrient references.
  if (profile.goal !== "track-only") return targetsFromSplit(MACRO_SPLITS[profile.goal ?? "maintain"] ?? MACRO_SPLITS.maintain);
  return {
    energy: GENERAL_REFERENCE_KCAL,
    protein: resolveReference("protein", profile).value ?? 50,
    carbohydrates: resolveReference("carbohydrates", profile).value ?? 275,
    totalFat: resolveReference("totalFat", profile).value ?? 78,
  };
}

export function buildDiaryNutrientPreview(
  totals: Record<NutrientId, NutrientTotal>,
  profile: NutritionProfile,
  personalized?: NutritionTargets | null,
): DiaryNutrientPreviewModel {
  const energy = totals.energy?.sum;
  const energyText =
    energy == null || !Number.isFinite(energy) ? `${EM_DASH} kcal` : `${formatGroupedInteger(energy)} kcal`;

  const macroLine = MACRO_ORDER.map((id) => diaryMacroSegment(id, totals[id])).join(" · ");

  const rawMacroKcal = MACRO_ORDER.map((id) => {
    const g = totals[id]?.sum;
    return g != null && Number.isFinite(g) && g > 0 ? g * (MACRO_KCAL_PER_G[id] ?? 4) : 0;
  });
  const totalMacroKcal = rawMacroKcal.reduce((acc, v) => acc + v, 0);
  const macroSegments: DiaryMacroSegment[] = MACRO_ORDER.map((id, idx) => {
    const amount = totals[id]?.sum;
    const gramsText = amount == null || !Number.isFinite(amount) ? EM_DASH : formatAmountWithUnit(amount, "g");
    const slug = id === "totalFat" ? "total-fat" : (id as "protein" | "carbohydrates");
    const sharePercent = totalMacroKcal > 0 ? (rawMacroKcal[idx] / totalMacroKcal) * 100 : 0;
    return {
      id,
      slug,
      label: MACRO_NAMES[id] ? t(MACRO_NAMES[id]) : id,
      gramsText,
      sharePercent,
    };
  });

  // An omitted argument keeps today's behaviour; an explicit value (even
  // null) is trusted so callers with an authoritative resolution can pass it.
  const effectivePersonalized = personalized === undefined ? estimateNutritionTargets(profile) : personalized;
  const targets = selectDiaryTargets(profile, effectivePersonalized);
  const targetBars: DiaryTargetBar[] = [
    buildTargetBar("energy", "energy", t("Energy"), "kcal", totals.energy?.sum, targets.energy),
    buildTargetBar("protein", "protein", t("Protein"), "g", totals.protein?.sum, targets.protein),
    buildTargetBar("carbohydrates", "carbohydrates", t("Carbs"), "g", totals.carbohydrates?.sum, targets.carbohydrates),
    buildTargetBar("totalFat", "total-fat", t("Fat"), "g", totals.totalFat?.sum, targets.totalFat),
  ];

  const readings = DIARY_PREVIEW_NUTRIENTS.map((id) => buildReading(id, totals, profile));
  const extendedReadings = DIARY_EXTENDED_MICRONUTRIENTS.map((id) => buildReading(id, totals, profile));

  const hasMissingAmounts = energy == null
    || MACRO_ORDER.some((id) => totals[id].sum == null)
    || readings.some((reading) => reading.status === "no-data")
    || extendedReadings.some((reading) => reading.status === "no-data");

  return {
    energyText,
    macroLine,
    macroSegments,
    targetBars,
    usesPersonalizedTargets: effectivePersonalized != null,
    readings,
    extendedReadings,
    hasMissingAmounts,
  };
}

/* ---- Today v3: micronutrient score, calories left, macro columns ---- */

/** The micronutrients on the Today score ring: every tracked micronutrient
 *  except sodium, which is a limit rather than a goal. */
export const SCORE_NUTRIENT_IDS: NutrientId[] = MICRONUTRIENT_PROGRESS_IDS.filter((id) => id !== "sodium");

/** The ONE count of micronutrients that REACHED their daily target. It is the rule behind the Today ring, the "N of 28
 *  micros" header line, and every "+N micros" label: a food, a meal or a custom meal shows how many of the 28 scored
 *  nutrients it brings to their daily target on its own (a nutrient counts only at 100% of its reference, never for a
 *  small amount). Pass the totals of just that item; the result is the same `covered` number `buildMicronutrientScore`
 *  gives the Today ring for a day. */
export function countMicrosAtTarget(
  totals: Record<NutrientId, NutrientTotal>,
  profile: NutritionProfile,
): number {
  return buildMicronutrientScore(totals, profile, true).covered;
}

/** What the single number in the middle of the Today gauge shows: the 0 to 100 score, or the
 *  covered count ("2" of 28). Fin chose the score (2026-12-10); flip this to switch. (The v9.1 Figma ring shows the covered count, "13 of 28": still "score" here until Fin decides.) The other
 *  figure stays as the small secondary line. */
export const SCORE_RING_CENTRE: "score" | "covered" = "score";

/** The canonical ring: one segment per scored micronutrient (28) on Today's ring. */
export const MICRONUTRIENT_RING_SEGMENTS = SCORE_NUTRIENT_IDS.length;


export type MicronutrientSegmentState = "covered" | "partial" | "low" | "unknown";

export interface MicronutrientSegment {
  id: NutrientId;
  label: string;
  /** Vitamin, mineral or electrolyte: always `toneOf` (src/lib/v7Micros.ts), the one grouping every screen reads. */
  group: MicroTone;
  state: MicronutrientSegmentState;
  /** 0..1 fill used by the 3D ring's height and colour. Zero for an empty day
   *  or a nutrient with no usable reference (no-data / no-reference /
   *  different-forms), so an unmeasured nutrient never looks covered. */
  coverage: number;
}

export interface MicronutrientScore {
  segments: MicronutrientSegment[];
  covered: number;
  total: number;
  /** 0..100, with partial segments counted half. Null when nothing is logged. */
  score: number | null;
  vitamins: { covered: number; total: number };
  minerals: { covered: number; total: number };
  electrolytes: { covered: number; total: number };
  /** Labels of nutrients measured below their reference, lowest first. */
  lowLabels: string[];
}

/** The flat ring's state for a segment whose coverage is driven from outside
 *  (the log-to-ring animation). Mirrors `segmentStateOf`: full coverage reads as
 *  covered, half or more as partial, anything above zero as low. A zero keeps
 *  the segment's own state, so an unmeasured nutrient never turns into "low". */
export function applySegmentCoverage(segment: MicronutrientSegment, coverage: number): MicronutrientSegment {
  const next = Math.min(1, Math.max(0, Number.isFinite(coverage) ? coverage : 0));
  if (next === segment.coverage) return segment;
  let state: MicronutrientSegmentState = segment.state;
  if (next >= 1) state = "covered";
  else if (next >= 0.5) state = "partial";
  else if (next > 0) state = "low";
  else if (segment.state === "covered" || segment.state === "partial") state = "unknown";
  return { ...segment, coverage: next, state };
}

function segmentStateOf(row: NutrientProgressRow): MicronutrientSegmentState {
  if (row.status === "reached") return "covered";
  if (row.status === "below") return row.fill >= 0.5 ? "partial" : "low";
  return "unknown";
}

/** The Today micronutrient score. With no logged food every segment is
 *  unknown: an empty day is never reported as a low one. */
export function buildMicronutrientScore(
  totals: Record<NutrientId, NutrientTotal>,
  profile: NutritionProfile,
  hasEntries: boolean,
): MicronutrientScore {
  const rows = SCORE_NUTRIENT_IDS.map((id) => ({ row: buildProgressRow(id, totals[id], profile) }));
  const segments: MicronutrientSegment[] = rows.map(({ row }) => {
    const measurable = row.status !== "no-data"
      && row.status !== "no-reference"
      && row.status !== "different-forms";
    const coverage = hasEntries && measurable && Number.isFinite(row.fill)
      ? Math.min(1, Math.max(0, row.fill))
      : 0;
    return {
      id: row.id,
      label: t(row.label),
      group: toneOf(row.id),
      state: hasEntries ? segmentStateOf(row) : "unknown",
      coverage,
    };
  });
  const count = (state: MicronutrientSegmentState) => segments.filter((s) => s.state === state).length;
  const covered = count("covered");
  const partial = count("partial");
  const total = segments.length;
  const groupCount = (group: MicronutrientSegment["group"]) => {
    const members = segments.filter((s) => s.group === group);
    return { covered: members.filter((s) => s.state === "covered").length, total: members.length };
  };
  const lowRows = rows
    .filter(({ row }) => hasEntries && row.status === "below")
    .sort((a, b) => a.row.fill - b.row.fill);
  return {
    segments,
    covered,
    total,
    score: hasEntries && total > 0 ? Math.round(((covered + partial * 0.5) / total) * 100) : null,
    vitamins: groupCount("vitamin"),
    minerals: groupCount("mineral"),
    electrolytes: groupCount("electrolyte"),
    lowLabels: lowRows.map(({ row }) => t(row.label)),
  };
}

/** "+6 vs last week", "−2 vs last week", or an em dash without last week's data. */
export function scoreDeltaText(score: number | null, previous: number | null): string {
  if (score == null || previous == null) return EM_DASH;
  const delta = Math.round(score - previous);
  return delta < 0
    ? t("−{delta} vs last week", { delta: Math.abs(delta) })
    : t("+{delta} vs last week", { delta: Math.abs(delta) });
}

export interface CaloriesLeftModel {
  /** "560", the kcal left, or eaten kcal when trackOnly, or an em dash when energy is unknown. */
  leftText: string;
  /** "1,640 eaten" or an em dash. */
  eatenText: string;
  /** "2,200 target" (empty in track-only mode). */
  targetText: string;
  /** The kcal eaten alone, "1,640", or an em dash: for layouts that set their own words
   *  around it (translations put the number anywhere in `eatenText`). */
  eatenAmount?: string;
  /** The calorie target alone, "2,200" (empty in track-only mode). */
  targetAmount?: string;
  isOver: boolean;
  /** 0..1 of the calorie target already eaten, clamped for the bar. */
  fill: number;
  /** True when goal === "track-only" (no calorie target or budget bar). */
  trackOnly?: boolean;
}

export function buildCaloriesLeft(
  totals: Record<NutrientId, NutrientTotal>,
  targetKcal: number,
  hasEntries: boolean,
  trackOnly = false,
): CaloriesLeftModel {
  const energy = hasEntries ? totals.energy?.sum : 0;
  const known = energy != null && Number.isFinite(energy);
  if (trackOnly) {
    return {
      leftText: known ? formatGroupedInteger(energy) : EM_DASH,
      eatenText: known ? t("{amount} eaten", { amount: formatGroupedInteger(energy) }) : t("{amount} eaten", { amount: EM_DASH }),
      targetText: "",
      eatenAmount: known ? formatGroupedInteger(energy) : EM_DASH,
      targetAmount: "",
      isOver: false,
      fill: 0,
      trackOnly: true,
    };
  }
  const left = known ? targetKcal - energy : null;
  return {
    leftText: left == null ? EM_DASH : formatGroupedInteger(Math.abs(left)),
    eatenText: known ? t("{amount} eaten", { amount: formatGroupedInteger(energy) }) : t("{amount} eaten", { amount: EM_DASH }),
    targetText: t("{amount} target", { amount: formatGroupedInteger(targetKcal) }),
    eatenAmount: known ? formatGroupedInteger(energy) : EM_DASH,
    targetAmount: formatGroupedInteger(targetKcal),
    isOver: left != null && left < 0,
    fill: known && targetKcal > 0 ? Math.min(1, Math.max(0, energy / targetKcal)) : 0,
    trackOnly: false,
  };
}

export interface MacroColumnModel {
  id: "protein" | "carbohydrates" | "totalFat";
  label: string;
  /** "96" grams eaten, or an em dash. */
  valueText: string;
  /** "150 g" target. */
  targetText: string;
  fill: number;
  trackOnly?: boolean;
  /** True only when `targetText` and `fill` measure against the person's own
   *  target (estimateNutritionTargets non-null, goal not track-only). False
   *  means the card shows grams eaten and nothing to compare them to; the
   *  FDA general-reference numbers are never presented as the person's own. */
  personalized: boolean;
  /** Whole grams eaten (rounded), or null when unknown. */
  grams: number | null;
  /** Whole-gram target, or null when there is no personalised target. */
  targetGrams: number | null;
}

const MACRO_COLUMN_LABELS: Array<[MacroColumnModel["id"], string]> = [
  ["protein", msg("Protein")],
  ["carbohydrates", msg("Carbs")],
  ["totalFat", msg("Fat")],
];

export function buildMacroColumns(
  totals: Record<NutrientId, NutrientTotal>,
  targets: NutritionTargets,
  hasEntries: boolean,
  trackOnly = false,
  /** Whether `targets` is the person's own (see selectDiaryTargets). Callers
   *  pass `estimateNutritionTargets(profile) != null`; the default is the
   *  safe one, "not personalised". */
  personalizedTargets = false,
): MacroColumnModel[] {
  const personalized = personalizedTargets && !trackOnly;
  return MACRO_COLUMN_LABELS.map(([id, label]) => {
    const amount = hasEntries ? totals[id]?.sum : 0;
    const known = amount != null && Number.isFinite(amount);
    const goal = targets[id];
    return {
      id,
      label: t(label),
      valueText: known ? formatAmountWithUnit(amount, "g").replace(/ g$/, "") : EM_DASH,
      targetText: trackOnly ? "" : `${formatAmountWithUnit(goal, "g")}`,
      fill: !trackOnly && known && goal > 0 ? Math.min(1, Math.max(0, amount / goal)) : 0,
      trackOnly,
      personalized,
      grams: known ? Math.round(amount) : null,
      targetGrams: personalized && goal > 0 ? Math.round(goal) : null,
    };
  });
}

/** Mean score of the days that have a score, or null when none do. */
export function averageScore(scores: Array<number | null>): number | null {
  const known = scores.filter((s): s is number => s != null);
  if (known.length === 0) return null;
  return Math.round(known.reduce((sum, s) => sum + s, 0) / known.length);
}
