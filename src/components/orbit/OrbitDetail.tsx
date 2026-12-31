import { cupAmount, servingQuantity } from "../../lib/servingQuantity";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { msg, t as translate, useT } from "../../i18n";
import { useAppState } from "../../state/AppStateContext";
import { useDiaryMeals } from "../../state/useDiaryMeals";
import type { Food } from "../../data/foodTypes";
import { NUTRIENT_MAP, type NutrientId } from "../../data/nutrients";
import { matchingExclusionLabels } from "../../lib/allergens";
import { draftFromFood } from "../../lib/barcodeMiss";
import { addDays, isFuture, todayKey } from "../../lib/dates";
import { mealTag, resolveLogMeal, type MealId } from "../../lib/diaryMeals";
import { useDisclosureState } from "../../lib/disclosureState";
import { useFoodResolver } from "../../lib/foods";
import { foodNameParts } from "../../lib/foodTitle";
import { applyTimeInputToDate, timestampToTimeInput } from "../../lib/format";
import { haptic } from "../../lib/haptics";
import { formatLoggedAmount, loggedAmountOf, pickerValueForUnit, unitForPickerValue, unitSymbol, type LoggedAmount } from "../../lib/loggedAmount";
import { clockLabel, dayName, timeInputOf, whenLabel, whenTimestamp } from "../../lib/logWhen";
import { displayMealName } from "../../lib/mealDisplay";
import { computeTotals, scaleFood } from "../../lib/nutrition";
import { MAX_PLAUSIBLE_GRAMS, MAX_TYPED_GRAMS } from "../../lib/portionLimits";
import { findUniversalUnit, formatConvertedAmount, GRAMS_UNIT_VALUE, resolveServingUnit, universalUnitsForFood } from "../../lib/portionUnits";
import { cue } from "../../lib/sfx";
import { FIRST_AMOUNT, gramsAsPackageServing, isLiquidFood, isPackageServing, lastLoggedRow, servingsWithLoggedUnit, startingAmountFor } from "../../lib/startingAmount";
import type { DiaryEntry } from "../../lib/storage";
import { microShares } from "../../lib/v7Micros";
import { useRouteFooterTarget } from "../AppShell";
import { MICRONUTRIENT_PROGRESS_IDS, buildProgressRow } from "../nutrientProgressModel";
import { selectDiaryTargets } from "../diaryNutrientPreviewModel";
import { formatGroupedInteger } from "../macroTotalsModel";
import { FoodSourceLine } from "../FoodSourceLine";
import { runSheetRoute } from "../motion/sheetRouteTransition";
import { NutritionInServing } from "../NutritionInServing";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { FavouriteStar } from "../ui/FoodRowIcon";
import { Icon } from "../ui/Icon";
import { FoodTile } from "../v7/FoodTile";
import { PortionMicros } from "../v7/PortionMicros";
import { EasedNumber } from "./EasedNumber";
import { servingText, shortSource, unitName } from "./foodLabels";
import { macroArcs, OrbitRing, type OrbitArc } from "./OrbitRing";
import "../../styles/orbit-detail.css";

/** How many target rings show under the macros: three rows of four. The rest of the nutrients are in Full nutrition. */
const SHOWN_TARGETS = 12;
const TARGET_IDS: readonly NutrientId[] = ["fiber", ...MICRONUTRIENT_PROGRESS_IDS.filter((id) => id !== "sodium")];
const MACROS = [
  { id: "protein", slug: "protein", label: msg("Protein") },
  { id: "carbohydrates", slug: "carbs", label: msg("Carbs") },
  { id: "totalFat", slug: "fat", label: msg("Fat") },
] as const;

type Section = "serving" | "time" | "meal";

/** Food search preview only: the detail over the results in a sheet of its own. Without it the screen is the shipped one. */
interface InSheet {
  /** Amount, serving size and meal, with `summary` in place of the rings, targets and full nutrition. */
  compact?: boolean;
  summary?: (scaled: ReturnType<typeof scaleFood>) => ReactNode;
  onClose: () => void;
  onSave: (entry: DiaryEntry) => void;
}

export function amountError(grams: number, unit: string): string | null {
  if (!Number.isFinite(grams) || grams <= 0) return translate("Enter an amount greater than 0.");
  if (unit === GRAMS_UNIT_VALUE && grams > MAX_TYPED_GRAMS) return translate("Enter up to 3,000 g.");
  if (grams > MAX_PLAUSIBLE_GRAMS) return translate("Portions over 10 kg aren't plausible. Enter a smaller amount.");
  return null;
}

/** "13", "6.5", "0.44". */
function figure(n: number): string {
  if (n >= 10) return String(Math.round(n));
  return String(Math.round(n * (n >= 1 ? 10 : 100)) / (n >= 1 ? 10 : 100));
}

/** What the person had before this food, then this food, as two arcs that together never pass a full circle. */
function beforeAndNow(before: number, now: number, target: number, color: string, beforeColor?: string, gap = 0): OrbitArc[] {
  const a = target > 0 ? Math.min(1, Math.max(0, before) / target) : 0;
  const b = target > 0 ? Math.min(1 - a, Math.max(0, now) / target) : 0;
  const space = a > 0 && b > gap ? gap : 0;
  return [
    { key: "before", from: 0, length: a, color: beforeColor ?? color, opacity: beforeColor ? 1 : 0.42 },
    { key: "now", from: a + space, length: Math.max(0, b - space), color },
  ];
}

/** The food detail on the phone, "Open orbit" (Fin's pick B1, 2026-12-22): four plain rows for what is logged, the day's
 *  calories and this food's macros as two rings, the macros, then the day's targets with this food. The same screen adds a
 *  new food and edits a logged one. It lives in the Add food sheet; desktop and the first-meal draft use PortionScreen. */
export function OrbitDetail() {
  const t = useT();
  const { state } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const live = state.portion ? { target: state.portion, food: getFood(state.portion.foodId) } : null;
  // The sheet slides away after a save or close has cleared `state.portion`: keep drawing the last food until it is gone.
  const last = useRef<{ target: NonNullable<typeof state.portion>; food: Food; entry: DiaryEntry | null } | null>(null);
  const { dispatch } = useAppState();
  if (live?.food) {
    const entry = live.target.entryId ? state.diary.find((e) => e.id === live.target.entryId) ?? null : null;
    last.current = { target: live.target, food: live.food, entry };
  }
  if (!last.current || (live && !live.food)) {
    if (!state.portion) return null;
    return (
      <div className="orbd">
        <div className="orbd-nav">
          <button type="button" className="orbd-icon" aria-label={t("Close")} onClick={() => dispatch({ type: "closePortion" })}><Icon name="close" size={20} /></button>
          <p className="orbd-name">{t("Not found")}</p>
        </div>
        <p className="orbd-note">{t("This food is no longer available.")}</p>
      </div>
    );
  }
  const { target, food, entry } = last.current;
  return <Detail key={`${target.entryId ?? "new"}|${food.id}`} target={target} food={food} entry={entry} getFood={getFood} />;
}

/** A new food's detail inside a sheet the caller draws; the caller logs what it saves. */
export function OrbitDetailInSheet({ food, meal, ...sheet }: InSheet & { food: Food; meal: MealId }) {
  const { state } = useAppState();
  const [target] = useState({ foodId: food.id, meal });
  return <Detail target={target} food={food} entry={null} getFood={useFoodResolver(state.customFoods)} sheet={sheet} />;
}

function Detail({ target, food, entry, getFood, sheet }: {
  target: NonNullable<ReturnType<typeof useAppState>["state"]["portion"]>;
  food: Food;
  entry: DiaryEntry | null;
  getFood: (id: string) => Food | undefined;
  sheet?: InSheet;
}) {
  const t = useT();
  const { state, dispatch } = useAppState();
  const diaryMeals = useDiaryMeals();
  const { profile, targets: personalTargets } = useNutritionProfile();
  const footer = useRouteFooterTarget();
  const ids = useId();
  const liquid = useMemo(() => isLiquidFood(food), [food]);

  /* What the food opens with, read once: the logged entry as it is, an amount the caller chose, or the starting rule. */
  const [start] = useState(() => {
    if (entry) return { ...loggedAmountOf(entry), grams: entry.grams, from: "logged" as const, row: entry };
    if (target.presetAmount) return { ...target.presetAmount, grams: target.presetGrams ?? NaN, from: "preset" as const, row: undefined };
    if (target.presetGrams) return { ...gramsAsPackageServing(food, target.presetGrams) ?? { amount: target.presetGrams, unit: "g", grams: target.presetGrams, from: "preset" as const }, row: undefined };
    return { ...startingAmountFor(food, state.diary), row: lastLoggedRow(food.id, state.diary) };
  });
  const servings = useMemo(() => servingsWithLoggedUnit(food.servings, start.row), [food, start]);
  const startUnit = pickerValueForUnit(start.unit);
  const startAmount = startUnit === "__unit:cup__" ? cupAmount(start.amount) : String(start.amount);

  const [amount, setAmount] = useState(startAmount);
  const [unit, setUnit] = useState(startUnit);
  /** The person typed an amount, or it was theirs already: changing the serving size then keeps the nutrition the same. */
  const [ownAmount, setOwnAmount] = useState(start.from !== "default" && start.from !== "package");
  const [meal, setMeal] = useState<MealId>(entry?.meal ?? resolveLogMeal(diaryMeals.config, target.meal));
  const [date, setDate] = useState(entry?.date ?? (state.quickLog.open ? state.quickLog.date : state.selectedDate));
  const startTime = entry ? timestampToTimeInput(entry.addedAt) : state.quickLog.open ? state.quickLog.time ?? "" : "";
  const [time, setTime] = useState(startTime);
  const [open, setOpen] = useState<Section | null>(null);
  const [fullOpen, setFullOpen] = useDisclosureState<boolean>(entry ? "edit-full-nutrition" : "portion-full-nutrition", Boolean(entry));
  const amountInput = useRef<HTMLInputElement>(null);

  // "Now" follows the clock while the screen is open.
  const [, tick] = useState(0);
  useEffect(() => {
    if (time) return undefined;
    const timer = window.setInterval(() => tick((n) => n + 1), 15_000);
    return () => window.clearInterval(timer);
  }, [time]);

  const perUnit = unit === GRAMS_UNIT_VALUE ? 1 : resolveServingUnit(unit, servings)?.grams ?? NaN;
  const typed = servingQuantity(amount);
  const unchanged = Boolean(entry) && unit === startUnit && typed === start.amount;
  // An untouched entry keeps the exact grams it was logged with, even when the food's serving weight has changed since.
  const grams = unchanged ? start.grams : amount.trim() === "" ? NaN : typed * perUnit;
  const error = amountError(grams, unit);
  const logged: LoggedAmount = unchanged
    ? { amount: start.amount, unit: start.unit }
    : unit === GRAMS_UNIT_VALUE
      ? { amount: Math.round(typed * 100) / 100, unit: "g" }
      : { amount: typed, unit: unitForPickerValue(unit) };

  const scaled = scaleFood(food, error ? NaN : grams);
  const isToday = date === todayKey();
  const before = useMemo(
    () => computeTotals(state.diary.filter((e) => e.date === date && e.id !== entry?.id), getFood).totals,
    [state.diary, date, entry, getFood],
  );
  const targets = selectDiaryTargets(profile, personalTargets);

  /* The nutrients this food brings, biggest share of the day first, each against the day's own reference. The order is by
   * the food, not the amount, so rings never trade places while an amount is typed. */
  const targetRows = useMemo(() => {
    const per100 = scaleFood(food, 100);
    return TARGET_IDS.flatMap((id) => {
      const value = per100[id];
      if (value == null || value <= 0) return [];
      const row = buildProgressRow(id, { id, label: NUTRIENT_MAP[id].label, unit: NUTRIENT_MAP[id].unit, sum: value, complete: true }, profile);
      return row.percent != null && row.percent > 0 ? [{ id, label: row.label, perPercent: value / row.percent, share: row.percent }] : [];
    }).sort((a, b) => b.share - a.share).slice(0, SHOWN_TARGETS);
  }, [food, profile]);

  const changeUnit = (next: string) => {
    haptic("selection");
    setOpen(null);
    if (next === unit) return;
    const weight = next === GRAMS_UNIT_VALUE ? 1 : resolveServingUnit(next, servings)?.grams;
    if (!weight) return;
    setUnit(next);
    const measured = next === GRAMS_UNIT_VALUE || next === "__unit:ml__";
    if (!ownAmount || !Number.isFinite(grams) || grams <= 0) {
      // Untouched: one of the new unit. Grams and mL show what the package serving weighs, or 100 without one.
      setAmount(!measured ? "1" : start.from === "package" ? String(Math.round((start.grams / weight) * 10) / 10) : String(FIRST_AMOUNT));
    }
    else if (next === GRAMS_UNIT_VALUE) setAmount(String(Math.round(grams * 10) / 10));
    else setAmount(formatConvertedAmount(grams / weight, Boolean(findUniversalUnit(next))));
  };
  const typeAmount = (raw: string) => {
    const clean = unit === "__unit:cup__" ? raw.slice(0, 16) : raw.replace(/,/g, ".").replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1").slice(0, 8);
    setOwnAmount(true);
    setAmount(clean);
  };
  const toggle = (section: Section) => {
    haptic("selection");
    amountInput.current?.blur();
    setOpen((current) => (current === section ? null : section));
  };

  const units = useMemo(() => {
    const universal = new Map(universalUnitsForFood(servings).map((u) => [u.id as string, u]));
    const round = (n: number) => (n >= 10 ? Math.round(n) : Math.round(n * 10) / 10);
    const base = (id: string) => ({
      id,
      label: unitName(id),
      detail: id === GRAMS_UNIT_VALUE || id === "__unit:ml__" ? "" : liquid && universal.get(id)?.ml
        ? `${round(universal.get(id)!.ml!)} mL`
        : `${round(universal.get(id)!.grams)} g`,
    });
    const household = servings.filter(isPackageServing).map((s) => {
      const { name: label, weight: detail } = servingText(s);
      return { id: s.label, label, detail };
    });
    const weights = [GRAMS_UNIT_VALUE, "__unit:oz__", "__unit:lb__"];
    const volumes = ["__unit:cup__", "__unit:tbsp__", "__unit:tsp__", "__unit:fl_oz__", "__unit:ml__"];
    return liquid
      ? [base("__unit:ml__"), ...household, ...["__unit:fl_oz__", "__unit:cup__", "__unit:tbsp__", "__unit:tsp__", ...weights].map(base)]
      : [base(GRAMS_UNIT_VALUE), ...household, ...[...weights.slice(1), ...volumes].map(base)];
  }, [servings, liquid]);

  // An entry in a hidden or removed meal keeps it as one extra, tagged choice.
  const meals = diaryMeals.visible.map((m) => ({ id: m.id, name: displayMealName(diaryMeals.nameOf(m.id)) }));
  if (!meals.some((m) => m.id === meal)) {
    const tag = mealTag(diaryMeals.statusOf(meal));
    const name = displayMealName(diaryMeals.nameOf(meal));
    meals.push({ id: meal, name: tag ? `${name} (${tag})` : name });
  }
  const mealName = displayMealName(diaryMeals.nameOf(meal));

  const save = () => {
    if (error) return;
    // A new log answers with the log-to-ring motion on Today, which has its own haptic.
    if (entry) {
      haptic("success");
      cue("success", { haptics: false });
    }
    const next: DiaryEntry = {
      ...(entry ?? {}),
      id: entry?.id ?? `entry-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      date,
      foodId: food.id,
      grams,
      ...logged,
      name: food.name,
      qualifier: food.qualifier,
      meal,
      addedAt: entry
        ? time && time !== startTime ? applyTimeInputToDate(entry.addedAt, date, time) : entry.addedAt
        : whenTimestamp(date, time),
    };
    if (sheet) sheet.onSave(next);
    else dispatch({ type: "saveEntry", entry: next });
  };
  const back = () => {
    if (sheet) sheet.onClose();
    else if (target.fromSearch && !entry) runSheetRoute("pop", () => dispatch({ type: "backToSearch" }));
    else dispatch({ type: "closePortion" });
  };

  const name = foodNameParts(food);
  const kcal = scaled.energy;
  const kcalText = kcal == null ? "—" : String(Math.round(kcal));
  const eaten = formatGroupedInteger((before.energy?.sum ?? 0) + (kcal ?? 0));
  const goal = targets.energy > 0 ? formatGroupedInteger(targets.energy) : null;
  const dayLine = goal
    ? isToday ? t("{eaten} of {target} kcal today", { eaten, target: goal }) : t("{eaten} of {target} kcal on {day}", { eaten, target: goal, day: dayName(date) })
    : isToday ? t("{eaten} kcal today", { eaten }) : t("{eaten} kcal on {day}", { eaten, day: dayName(date) });
  const labelFood = Boolean(food.labelRegion || food.gtinUpc || food.supplement);
  const hiddenMicros = error ? [] : microShares(food, grams).filter((row) => !targetRows.some((shown) => shown.id === row.id));
  const exclusions = matchingExclusionLabels(food, state.preferences.exclusions);
  const correctionBarcode = !entry && !food.custom ? food.gtinUpc : undefined;
  const ownServing = servings.find((s) => s.label === unit && isPackageServing(s));
  const unitValue = ownServing ? Object.values(servingText(ownServing)).filter(Boolean).join(" · ") : unitName(unit);
  const unitText = findUniversalUnit(unit) || unit === GRAMS_UNIT_VALUE ? unitSymbol(unitForPickerValue(unit)) : "";
  const estimated = !liquid && Boolean(resolveServingUnit(unit, servings)?.estimatedDensity);

  const row = (section: Section, label: string, value: string, testId: string, body: ReactNode, menu = true) => (
    <>
      <button
        type="button"
        id={`${ids}-${section}`}
        className="orbd-row"
        aria-expanded={open === section}
        aria-controls={`${ids}-${section}-choices`}
        data-testid={testId}
        onClick={() => toggle(section)}
      >
        <span className="orbd-label">{label}</span>
        <span className="orbd-value"><span>{value}</span><Icon name="chevronDown" size={16} /></span>
      </button>
      <Unfold open={open === section} id={`${ids}-${section}-choices`} labelledBy={`${ids}-${section}`} menu={menu}>{body}</Unfold>
    </>
  );

  const compact = sheet?.compact === true;
  const cta = (
    <div className="portion-commit-lane orbd-cta" data-testid="portion-commit-lane">
      <button type="button" className="orbd-add" disabled={Boolean(error)} onClick={save}>
        {entry ? t("Save changes") : t("Add to {meal}", { meal: mealName })}
      </button>
    </div>
  );

  return (
    <div className="orbd" data-editing={entry ? "true" : undefined} data-compact={compact ? "true" : undefined}>
      <p className="sr-only" data-testid="portion-title">{entry ? t("Edit entry") : t("Food details")}</p>
      <div className="orbd-nav">
        <button type="button" className="orbd-icon" aria-label={target.fromSearch && !entry ? t("Back to search") : t("Close")} onClick={back}>
          <Icon name={sheet ? "close" : "chevronLeft"} size={sheet ? 20 : 24} />
        </button>
        <FoodTile className="orbd-art" id={food.id} name={food.name} size={38} radius={10} customMeal={food.customMeal} />
        <div className="orbd-title">
          <h1 className="orbd-name" tabIndex={-1} data-testid="portion">{name.head}{name.rest ? <span className="sr-only">, {name.rest}</span> : null}</h1>
          <p className="orbd-sub"><span aria-hidden="true">{name.rest ? `${name.rest.charAt(0).toUpperCase()}${name.rest.slice(1)} · ` : ""}</span>{shortSource(food)}</p>
        </div>
        <FavouriteStar foodId={food.id} name={food.name} qualifier={food.qualifier} className="orbd-star" />
      </div>
      {exclusions.length > 0 ? <p className="portion-allergen-pill orbd-allergen">{t("Contains {items}", { items: exclusions.join(", ") })}</p> : null}

      <div className="orbd-rows" data-testid="portion-rows">
        <label className="orbd-row" data-mike-amount-editor>
          <span className="orbd-label">{t("Amount")}</span>
          <span className="orbd-value">
            <span className="orbd-amount" data-invalid={error ? "true" : undefined}>
              <input
                ref={amountInput}
                className="orbd-input"
                data-testid="portion-amount-input"
                type="text"
                inputMode={unit === "__unit:cup__" ? "text" : "decimal"}
                enterKeyHint="done"
                autoComplete="off"
                value={amount}
                style={{ width: `${Math.max(1, amount.length)}ch` }}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${ids}-error` : undefined}
                onChange={(event) => typeAmount(event.target.value)}
                onFocus={(event) => {
                  setOpen(null);
                  event.currentTarget.select();
                }}
                onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
              />
            </span>
            {unitText ? <span className="orbd-unit">{unitText}</span> : null}
          </span>
        </label>
        {error ? <p className="orbd-error" id={`${ids}-error`} role="alert">{error}</p> : null}
        {row("serving", t("Serving size"), unitValue, "portion-unit-select", units.map((option) => (
          <Choice key={option.id} label={option.label} detail={option.detail} checked={option.id === unit} onPick={() => changeUnit(option.id)} />
        )))}
        {estimated ? <p className="orbd-note" data-testid="portion-volume-estimate-note">{t("Volume estimate uses water weight (~1 g/ml) for this food — use g, oz, or a package serving for exact weight.")}</p> : null}
        {compact ? null : row("time", t("Timestamp"), whenLabel(date, time), "portion-when", (
          <>
            {entry ? null : (
              <Choice role="button" label={t("Now, {time}", { time: clockLabel("") })} checked={!time} onPick={() => { haptic("selection"); setTime(""); setOpen(null); }} />
            )}
            <label className="orbd-choice orbd-time">
              <span>{t("Time")}</span>
              <span className="orbd-time-field">
                <span aria-hidden="true">{clockLabel(time)}</span>
                <input type="time" data-testid="portion-when-time-input" value={time || timeInputOf(Date.now())} onChange={(event) => setTime(event.target.value)} />
              </span>
            </label>
            {entry ? null : (
              <div className="orbd-choice orbd-day">
                <span>{t("Day")}</span>
                <span className="orbd-stepper">
                  <button type="button" className="orbd-icon" aria-label={t("Previous day")} onClick={() => { haptic("selection"); setDate(addDays(date, -1)); }}><Icon name="chevronLeft" size={20} /></button>
                  <span aria-live="polite">{dayName(date)}</span>
                  <button type="button" className="orbd-icon" aria-label={t("Next day")} disabled={isFuture(addDays(date, 1))} onClick={() => { haptic("selection"); setDate(addDays(date, 1)); }}><Icon name="chevronRight" size={20} /></button>
                </span>
              </div>
            )}
          </>
        ), false)}
        {row("meal", t("Meal"), meals.find((m) => m.id === meal)?.name ?? mealName, "portion-meal", meals.map((option) => (
          <Choice key={option.id} mealId={option.id} label={option.name} checked={option.id === meal} onPick={() => { haptic("selection"); setMeal(option.id); setOpen(null); }} />
        )))}
      </div>

      {compact ? sheet?.summary?.(scaled) : <section className="orbd-orbit" aria-label={t("Calories and macros")} data-testid="portion-summary-card">
        <p className="sr-only" data-testid="portion-summary-caption">{t("For {amount}", { amount: error ? "—" : formatLoggedAmount(logged) })}</p>
        <p className="sr-only" data-testid="portion-summary-kcal"><strong>{kcalText}</strong> kcal</p>
        <OrbitRing
          size={184}
          rings={[
            { width: 7, track: true, arcs: beforeAndNow(before.energy?.sum ?? 0, kcal ?? 0, targets.energy, "var(--orb-now)", "var(--orb-before)", 0.006) },
            { inset: 12, width: 10, arcs: macroArcs(scaled.protein, scaled.carbohydrates, scaled.totalFat) },
          ]}
        >
          {kcal == null ? <span className="orbd-kcal">—</span> : <EasedNumber className="orbd-kcal" value={kcal} format={(n) => String(Math.round(n))} />}
          <span className="orbd-kcal-unit">kcal</span>
        </OrbitRing>
        <p className="orbd-day-line">{dayLine}</p>
        <div className="orbd-macros">
          {MACROS.map((macro) => {
            const now = scaled[macro.id];
            const [was, is] = beforeAndNow(before[macro.id]?.sum ?? 0, now ?? 0, targets[macro.id], `var(--orb-${macro.slug})`);
            return (
              <div key={macro.id} data-macro={macro.slug} data-testid={`portion-macro-${macro.slug}`}>
                <p>
                  <b>{now == null ? "—" : <><EasedNumber value={now} format={figure} /><span className="sr-only">{figure(now)}</span> g</>}</b>
                  {" "}<span>{t(macro.label)}</span>
                </p>
                <span className="orbd-bar" aria-hidden="true">
                  <i style={{ width: `${was!.length * 100}%`, opacity: 0.42 }} />
                  <i style={{ left: `${was!.length * 100}%`, width: `${is!.length * 100}%` }} />
                </span>
              </div>
            );
          })}
        </div>
      </section>}

      {!compact && targetRows.length > 0 ? (
        <section className="orbd-targets" aria-labelledby={`${ids}-targets`}>
          <h2 id={`${ids}-targets`}>{isToday ? t("Today’s targets with this food") : t("Daily targets with this food")}</h2>
          <ul data-testid="portion-targets">
            {targetRows.map((item) => {
              const was = before[item.id]?.sum ?? 0;
              const now = scaled[item.id] ?? 0;
              const percent = (was + now) / item.perPercent;
              return (
                <li key={item.id}>
                  <OrbitRing size={54} rings={[{ width: 3.5, track: true, arcs: beforeAndNow(was, now, item.perPercent * 100, "var(--orb-micro)") }]}>
                    <EasedNumber className="orbd-percent" value={percent} format={(n) => `${Math.round(n)}%`} />
                  </OrbitRing>
                  <span className="orbd-target-name" aria-hidden="true">{item.label}</span>
                  <span className="sr-only">{t("{nutrient}, {percent}% of the daily target", { nutrient: item.label, percent: Math.round(percent) })}</span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {compact ? null : <div className="orbd-rows orbd-more">
        <button type="button" className="orbd-row" aria-expanded={fullOpen} aria-controls={`${ids}-full`} data-testid="portion-full-nutrition-toggle" onClick={() => { haptic("selection"); setFullOpen(!fullOpen); }}>
          <span className="orbd-label">{t("Full nutrition")}</span>
          <span className="orbd-value"><Icon name="chevronDown" size={16} /></span>
        </button>
        <Unfold open={fullOpen} id={`${ids}-full`} plain>
          <NutritionInServing scaled={error ? {} : scaled} per100g={labelFood ? (food.per100g.energy == null ? scaleFood(food, 100) : food.per100g) : undefined} region={food.labelRegion} supplement={food.supplement} />
          <PortionMicros rows={hiddenMicros} />
        </Unfold>
      </div>}
      {compact ? null : <FoodSourceLine food={food} plain />}
      {correctionBarcode && !sheet ? (
        <button type="button" className="orbd-link" onClick={() => { haptic("selection"); dispatch({ type: "openCustom", draft: draftFromFood(food, correctionBarcode) }); }}>
          {t("Correct package values")}
        </button>
      ) : null}
      {entry ? (
        <div className="orbd-delete">
          <button type="button" className="orbd-link is-delete" data-testid="portion-remove-entry" onClick={() => dispatch({ type: "removeEntry", entryId: entry.id })}>{t("Delete entry")}</button>
          <p className="orbd-note" data-testid="portion-delete-note">{t("Deletes right away. Undo shows on Today for a few seconds.")}</p>
        </div>
      ) : null}

      {footer && !sheet ? createPortal(cta, footer) : cta}
    </div>
  );
}

/** Choices that unfold under their row (grid 0fr to 1fr) and fold back; nothing pops in. */
function Unfold({ open, id, labelledBy, menu = false, plain = false, children }: { open: boolean; id: string; labelledBy?: string; menu?: boolean; plain?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Folded choices leave the tab order and the accessibility tree (React 18 has no `inert` prop).
    if (box.current) box.current.inert = !open;
  }, [open]);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!menu || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[role='menuitemradio']")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    event.preventDefault();
    items[(at + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  };
  return (
    <div className="orbd-unfold" data-open={open} ref={box} id={id} aria-hidden={open ? undefined : true}>
      <div>
        <div className={plain ? "orbd-unfold-plain" : "orbd-choices"} role={menu ? "menu" : undefined} aria-labelledby={menu ? labelledBy : undefined} onKeyDown={onKeyDown}>{children}</div>
      </div>
    </div>
  );
}

function Choice({ label, detail, checked, onPick, mealId, role = "menuitemradio" }: { label: string; detail?: string; checked: boolean; onPick: () => void; mealId?: string; role?: "menuitemradio" | "button" }) {
  return (
    <button
      type="button"
      className="orbd-choice"
      role={role === "button" ? undefined : role}
      aria-checked={role === "button" ? undefined : checked}
      aria-pressed={role === "button" ? checked : undefined}
      data-checked={checked}
      data-meal={mealId}
      onClick={onPick}
    >
      <span>{label}</span>
      {detail ? <span className="orbd-detail">{detail}</span> : null}
      <Icon name="check" size={16} />
    </button>
  );
}
