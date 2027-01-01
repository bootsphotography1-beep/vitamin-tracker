import { cupAmount, servingQuantity } from "../lib/servingQuantity";
import { servingDisplayLabel } from "../lib/servingReader";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { t, useT, lowerInSentence } from "../i18n";
import { displayMealName } from "../lib/mealDisplay";
import { mealIconSpec, mealTag, resolveLogMeal, type MealId } from "../lib/diaryMeals";
import { useDiaryMeals } from "../state/useDiaryMeals";
import { useDisclosureState } from "../lib/disclosureState";
import { createPortal } from "react-dom";
import { runSheetRoute } from "./motion/sheetRouteTransition";
import { useAppState, labelMeal } from "../state/AppStateContext";
import { GramsAmountInput } from "./GramsAmountInput";
import { cue } from "../lib/sfx";
import { useRouteFooterTarget } from "./AppShell";
import { isAgentSnapshot } from "../lib/agentSource";
import { useFoodResolver } from "../lib/foods";
import { computeTotals, scaleFood, type DiaryEntryLike } from "../lib/nutrition";
import { formatAmountWithUnit } from "./macroTotalsModel";
import { buildDiaryNutrientPreview } from "./diaryNutrientPreviewModel";
import { buildProgressRow } from "./nutrientProgressModel";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { DETAIL_NUTRIENT_IDS, NUTRIENT_MAP, NUTRIENTS, type NutrientId } from "../data/nutrients";
import { Button } from "./ui/Button";
import { Icon } from "./ui/Icon";
import { InputField } from "./ui/InputField";
import { MikeSelect, type MikeSelectOption } from "./ui/MikeSelect";
import "../styles/v7/v7.css";
import "../styles/v7/portion-v7.css";
import { AmountCard, type UnitGroup } from "./v7/AmountCard";
import { PortionMicros } from "./v7/PortionMicros";
import { FoodTile } from "./v7/FoodTile";
import { WhenControl } from "./v7/WhenControl";
import { whenLabel, whenTimestamp } from "../lib/logWhen";
import { microShares } from "../lib/v7Micros";
import type { DiaryEntry, SavedPortion } from "../lib/storage";
import { rowGrams, type DraftRowSnapshot, type ServingBasis } from "../lib/firstMeal";
import type { Food } from "../data/foodTypes";
import { sourceLineFor } from "../data/catalogAccess";
import { matchingExclusionLabels } from "../lib/allergens";
import { formatShort } from "../lib/dates";
import { applyTimeInputToDate, timestampToTimeInput } from "../lib/format";
import { haptic } from "../lib/haptics";
import { foodPhotoFor } from "../lib/foodPhotos";
import {
  CUSTOM_FOOD_UNITS,
  GRAMS_UNIT_VALUE,
  findUniversalUnit,
  formatConvertedAmount,
  resolveServingUnit,
  universalUnitsForFood,
} from "../lib/portionUnits";
import { NutritionInServing } from "./NutritionInServing";
import { MeasureGuideSheet } from "./MeasureGuideSheet";
import { setPendingHelpAnchor } from "../data/measuringGuides";
import { CustomFoodVerificationBlock } from "./CustomFoodVerificationBlock";
import { draftFromFood } from "../lib/barcodeMiss";
import { FoodSourceLine } from "./FoodSourceLine";
import { FavouriteStar } from "./ui/FoodRowIcon";
import { foodNameParts } from "../lib/foodTitle";
import { FoodNameText, wholeGrams } from "./MacroColumns";
import {
  formatLoggedAmount,
  isLoggedAmount,
  pickerValueForUnit,
  unitForPickerValue,
  type LoggedAmount,
} from "../lib/loggedAmount";
import "../styles/portion-inspicado.css";
import "../styles/food-logging-v3.css";

/** Calories and macronutrients: the first thing under the portion controls. */
const PORTION_SUMMARY = ["energy", "protein", "carbohydrates", "totalFat", "fiber"] as const;
/** The v9.1 nutrients (fat breakdown, sugar, cholesterol, net carbs) live in the "Nutrition in this serving" card and are never
 *  counted or listed as micronutrients. */
const SERVING_CARD_IDS = DETAIL_NUTRIENT_IDS;
/** The vitamins and minerals the phone lists before Full nutrition, biggest share of the day first. */
const SHOWN_MICROS = 6;
const PORTION_MICROS = ["iron", "vitaminC", "calcium", "magnesium"] as const;

/** "1.09", "0.44", "173": a vitamin or mineral amount on the food detail. */
function formatMicroAmount(n: number): string {
  if (n >= 100) return String(Math.round(n));
  if (n >= 10) return String(Math.round(n * 10) / 10);
  return String(Math.round(n * 100) / 100);
}

/** Height of the pinned summary bar (matches .food-pinned, without the safe area). */
const PINNED_SUMMARY_HEIGHT = 60;

/** Beyond 10 kg a diary portion is a data-entry mistake, not a meal. The
 *  limit is inclusive: exactly 10 kg is still accepted. */
const MAX_PLAUSIBLE_GRAMS = 10_000;

/** A typed gram amount is capped at 3 kg. A serving count may reach the 10 kg limit. */
const MAX_TYPED_GRAMS = 3000;

function portionError(grams: number, mode: "grams" | "servings"): string | null {
  if (!Number.isFinite(grams) || grams <= 0) return t("Enter an amount greater than 0.");
  if (mode === "grams" && grams > MAX_TYPED_GRAMS) return t("Enter up to 3,000 g.");
  if (grams > MAX_PLAUSIBLE_GRAMS) return t("Portions over 10 kg aren't plausible. Enter a smaller amount.");
  return null;
}

export interface PortionDraftProps {
  food: Food;
  meal: MealId;
  portion?: { amount: number; basis: ServingBasis };
  /** A new food's starting weight, e.g. a photo estimate (grams mode). */
  presetGrams?: number;
  onDone: (row: { amount: number; basis: ServingBasis; food: DraftRowSnapshot }) => void;
}

/** The energy split of a portion: kcal per macro (4/4/9 kcal per gram) and its share. */
function macroSplit(protein: number | null, carbs: number | null, fat: number | null) {
  const pKcal = protein != null && protein > 0 ? protein * 4 : 0;
  const cKcal = carbs != null && carbs > 0 ? carbs * 4 : 0;
  const fKcal = fat != null && fat > 0 ? fat * 9 : 0;
  const total = pKcal + cKcal + fKcal;
  const pPct = total > 0 ? Math.round((pKcal / total) * 100) : 0;
  const cPct = total > 0 ? Math.round((cKcal / total) * 100) : 0;
  const fPct = total > 0 ? Math.max(0, 100 - pPct - cPct) : 0;
  return {
    total,
    protein: { pct: pPct },
    carbs: { pct: cPct },
    fat: { pct: fPct },
  };
}

/** The calorie split donut. Its centre is the energy of this portion. */
function PortionEnergyRing({
  energy,
  split,
  protein,
  carbs,
  fat,
}: {
  energy: number | null;
  split: ReturnType<typeof macroSplit>;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
}) {
  const t = useT();
  const pKcal = protein != null && protein > 0 ? protein * 4 : 0;
  const cKcal = carbs != null && carbs > 0 ? carbs * 4 : 0;
  const fKcal = fat != null && fat > 0 ? fat * 9 : 0;

  const r = 42;
  const circ = 2 * Math.PI * r;
  const share = (kcal: number) => (split.total > 0 ? (kcal / split.total) * circ : 0);
  const pLen = share(pKcal);
  const cLen = share(cKcal);
  const fLen = share(fKcal);
  const gap = split.total > 0 ? 2 : 0;

  return (
    <div className="food-hero-donut" data-testid="portion-energy-summary">
      <div className="portion-ring-wrap">
        <svg viewBox="0 0 104 104" className="portion-ring-svg" role="img" aria-label={energy == null ? t("Energy unknown") : t("Energy {kcal} kcal", { kcal: Math.round(energy) })}>
          <g transform="rotate(-90 52 52)">
            <circle cx="52" cy="52" r={r} className="portion-ring-track" strokeWidth="10" fill="none" />
            {pLen > 0 ? (
              <circle
                cx="52"
                cy="52"
                r={r}
                className="portion-ring-seg is-protein"
                strokeWidth="10"
                fill="none"
                strokeDasharray={`${Math.max(pLen - gap, 0)} ${circ}`}
                strokeDashoffset={0}
              />
            ) : null}
            {cLen > 0 ? (
              <circle
                cx="52"
                cy="52"
                r={r}
                className="portion-ring-seg is-carbohydrates"
                strokeWidth="10"
                fill="none"
                strokeDasharray={`${Math.max(cLen - gap, 0)} ${circ}`}
                strokeDashoffset={-pLen}
              />
            ) : null}
            {fLen > 0 ? (
              <circle
                cx="52"
                cy="52"
                r={r}
                className="portion-ring-seg is-total-fat"
                strokeWidth="10"
                fill="none"
                strokeDasharray={`${Math.max(fLen - gap, 0)} ${circ}`}
                strokeDashoffset={-(pLen + cLen)}
              />
            ) : null}
          </g>
        </svg>
        <div className="portion-ring-center" aria-hidden="true">
          <strong>{energy == null ? "—" : Math.round(energy)}</strong>
          <span>kcal</span>
        </div>
      </div>
    </div>
  );
}

/** Protein, carbs and fat for this portion: grams, share of calories, and a bar. */
function MacroColumns({
  split,
  protein,
  carbs,
  fat,
}: {
  split: ReturnType<typeof macroSplit>;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
}) {
  const t = useT();
  const rows = [
    { slug: "protein", label: t("Protein"), value: protein, pct: split.protein.pct },
    { slug: "carbohydrates", label: t("Carbs"), value: carbs, pct: split.carbs.pct },
    { slug: "total-fat", label: t("Fat"), value: fat, pct: split.fat.pct },
  ] as const;
  return (
    <ul className="food-macros" aria-label={t("Macronutrients for this portion")}>
      {rows.map((row) => {
        const known = row.value != null && split.total > 0;
        return (
          <li key={row.slug} className={`food-macro is-${row.slug}`}>
            <span className="food-macro-name">{row.label}</span>
            <span className="food-macro-value">{formatAmountWithUnit(row.value ?? null, "g")}</span>
            <span className="food-macro-bar" aria-hidden="true">
              <span style={{ width: `${known ? row.pct : 0}%` }} />
            </span>
            <span className="food-macro-pct">{known ? t("{pct}% of kcal", { pct: row.pct }) : "—"}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Portion editor: photo, name, portion controls, then calories, the calorie
 *  split and macros, then micronutrients below the fold. A solid summary pins
 *  once the calorie block scrolls away, and the sticky CTA logs the portion. */
export function PortionScreen({ draft, desktop = false }: { draft?: PortionDraftProps; desktop?: boolean } = {}) {
  const t = useT();
  const { state, dispatch } = useAppState();
  const diaryMeals = useDiaryMeals();
  const { profile, targets: profileTargets } = useNutritionProfile();
  const liveTarget = draft ? { foodId: draft.food.id, meal: draft.meal } : state.portion;
  const getFood = useFoodResolver(state.customFoods);
  const liveFood = draft ? draft.food : liveTarget ? getFood(liveTarget.foodId) : undefined;
  // The last valid (target, food). A save or close clears `state.portion` while
  // the sheet is still sliding away; this keeps that exit frame showing the real
  // portion instead of flashing "Not found".
  const lastValid = useRef<{ target: NonNullable<typeof liveTarget>; food: Food } | null>(null);
  if (liveTarget && liveFood) lastValid.current = { target: liveTarget, food: liveFood };
  const closing = !draft && !state.portion;
  const target = liveTarget ?? (closing ? lastValid.current?.target : undefined);
  const food = liveFood ?? (closing ? lastValid.current?.food : undefined);

  const existing = useMemo<DiaryEntry | null>(
    () => (target?.entryId ? state.diary.find((e) => e.id === target.entryId) ?? null : null),
    [target, state.diary],
  );

  const startingBasis = draft?.portion?.basis;
  /* The amount and unit the row was logged in (an entry being edited) or the search's chosen serving (a new log): the
   * field opens in that unit, so 5.5 oz stays 5.5 oz. Grams, and a unit this food can no longer resolve, open in grams. */
  const customUnit = food?.customServingUnitId && !draft && !existing && !target?.presetGrams && !target?.presetAmount
    ? CUSTOM_FOOD_UNITS.find((u) => u.id === food.customServingUnitId)
    : undefined;
  const startingLogged: LoggedAmount | undefined = draft ? undefined
    : existing ? (isLoggedAmount(existing) ? existing : undefined)
    : target?.presetAmount ?? (customUnit && food?.customServingAmount
      ? { amount: food.customServingAmount, unit: customUnit.shortLabel }
      : undefined);
  const startingUnit = startingLogged && startingLogged.unit !== "g" && food
    ? resolveServingUnit(pickerValueForUnit(startingLogged.unit), food.servings)
    : undefined;
  const startingGrams = existing?.grams ?? target?.presetGrams
    ?? (customUnit ? food?.servings[0]?.grams : undefined)
    ?? (startingLogged?.unit === "g" ? startingLogged.amount : undefined)
    ?? (startingLogged && startingUnit ? startingLogged.amount * startingUnit.grams : undefined)
    ?? draft?.presetGrams ?? food?.servings[0]?.grams ?? 100;
  const initialMode = startingBasis?.kind === "serving" || startingUnit ? "servings" : "grams";
  const initialServingLabel = startingUnit?.label
    ?? (startingBasis?.kind === "serving" ? startingBasis.label : food?.servings[0]?.label ?? "");
  const initialAmount = startingLogged && startingUnit
    ? startingLogged.unit === "cup" ? cupAmount(startingLogged.amount) : String(startingLogged.amount)
    : String(draft?.portion?.amount ?? startingGrams);
  const initialGrams = draft?.portion
      ? rowGrams(draft.portion.amount, draft.portion.basis)
      : startingGrams;

  const [mode, setMode] = useState<"grams" | "servings">(initialMode);
  const [amount, setAmount] = useState(initialAmount);
  const [grams, setGrams] = useState(() => (Number.isFinite(initialGrams) ? initialGrams : NaN));
  const [servingLabel, setServingLabel] = useState(initialServingLabel);
  const [meal, setMeal] = useState<MealId>(existing?.meal ?? resolveLogMeal(diaryMeals.config, target?.meal));
  // The day a NEW log goes to starts as the Log food day (or the selected day) and can be changed in the When control.
  const [logDate, setLogDate] = useState(() => existing?.date ?? (state.quickLog.open ? state.quickLog.date : state.selectedDate));
  const date = existing?.date ?? logDate;
  const initialTimeInput = existing ? timestampToTimeInput(existing.addedAt) : (state.quickLog.open ? (state.quickLog.time ?? "") : "");
  const [timeInput, setTimeInput] = useState(initialTimeInput);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [microsOpen, setMicrosOpen] = useDisclosureState<boolean>(existing ? "edit-micros" : "portion-micros", true);
  const [showAllMicros, setShowAllMicros] = useDisclosureState<boolean>("portion-micros-all", false);
  const [fullOpen, setFullOpen] = useDisclosureState<boolean>(existing ? "edit-full-nutrition" : "portion-full-nutrition", Boolean(existing));
  const [measureGuideOpen, setMeasureGuideOpen] = useState(false);

  /* The calorie block is the hero. Once it scrolls out of view, a solid
   * summary bar pins to the top (no glass: the content must not show through). */
  const heroRef = useRef<HTMLElement>(null);
  const [heroPassed, setHeroPassed] = useState(false);
  const foodId = food?.id;
  useEffect(() => {
    if (!desktop || !foodId || target?.entryId) return;
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(".desktop-portion .portion-commit-lane button")?.focus({ preventScroll: true }));
  }, [desktop, foodId, target?.entryId]);
  useEffect(() => {
    const node = heroRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    // The viewport's top edge sits under the pinned bar, so the bar takes over
    // as soon as the calorie block has scrolled beneath it.
    const observer = new IntersectionObserver(
      ([entry]) => setHeroPassed(!entry.isIntersecting && entry.boundingClientRect.top < 0),
      { rootMargin: `-${PINNED_SUMMARY_HEIGHT}px 0px 0px 0px` },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [foodId]);

  const footerTarget = useRouteFooterTarget();
  // The pinned summary is part of the Add food sheet when the portion is shown in it, so it mounts
  // inside the sheet's dialog (in its accessibility tree and under its inert/modal rules). Shown
  // full-page it has no sheet and stays on body.
  const summaryAnchor = useRef<HTMLSpanElement>(null);
  const [summaryHost, setSummaryHost] = useState<HTMLElement | null>(null);
  const [draftFooterHost, setDraftFooterHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setSummaryHost(summaryAnchor.current?.closest<HTMLElement>(".mike-add-sheet") ?? null);
    if (draft) setDraftFooterHost(summaryAnchor.current?.closest<HTMLElement>(".fm-overlay") ?? null);
  });
  const isNewPortion = !draft && !target?.entryId;
  const closePortion = () => dispatch({ type: "closePortion" });

  // Running daily totals with this food (for the target day).
  const dayEntries = useMemo(
    () => state.diary.filter((e) => e.date === date),
    [state.diary, date],
  );
  const projectedDailyPreview = useMemo(() => {
    if (!food) return null;
    const validGrams = Number.isFinite(grams) && grams > 0 && grams <= MAX_PLAUSIBLE_GRAMS;
    const projected: DiaryEntryLike[] = existing
      ? dayEntries.map((e) => (e.id === existing.id ? { ...e, grams: validGrams ? grams : e.grams, meal } : e))
      : validGrams
        ? [...dayEntries, { foodId: food.id, grams, meal }]
        : dayEntries;
    const totals = computeTotals(projected, getFood);
    return buildDiaryNutrientPreview(totals.totals, profile, profileTargets);
  }, [food, dayEntries, existing, grams, meal, getFood, profile, profileTargets]);

  if (!target && !food) return null;
  if (!target || !food) {
    return (
      <>
        <div className="screen-head">
          <p className="heading">{t("Not found")}</p>
          <button
            type="button"
            className="mike-close-btn"
            aria-label={t("Close")}
            onClick={closePortion}
          >
            <Icon name="close" size={20} />
          </button>
        </div>
        <p className="screen-sub">{t("This food is no longer available.")}</p>
      </>
    );
  }

  const servings = food.servings;
  const resolvedSelected = resolveServingUnit(servingLabel, servings) ?? (
    servings[0] ? { label: servings[0].label, grams: servings[0].grams, universal: false } : undefined
  );
  const selectedServing = resolvedSelected;
  const photo = foodPhotoFor({ id: food.id, name: food.name });

  /* × goes back at once. Unsaved changes are dropped and a saved entry stays as it was. */
  const requestClose = closePortion;
  /* A food opened from search goes back to the same search, the chevron the Figma draws (and the left-edge swipe). */
  const backToSearch = Boolean(target.fromSearch) && !existing;

  const recomputeGrams = (raw: string, m: "grams" | "servings", sv: { grams: number } | undefined) => {
    const n = servingQuantity(raw);
    if (raw.trim() === "" || !Number.isFinite(n) || n <= 0) return NaN;
    if (m === "servings") return n * (sv?.grams ?? 0);
    return n;
  };

  const onAmount = (raw: string) => {
    const nextGrams = recomputeGrams(raw, mode, selectedServing);
    setAmount(raw);
    setGrams(nextGrams);
  };

  /** Single Serving Size unit handler supporting grams, every universal
   *  weight/volume unit (oz, lb, ml, fl oz, tsp, tbsp, cup), and any
   *  food-specific household servings. */
  const onUnitChange = (value: string) => {
    haptic("selection");
    if (value === GRAMS_UNIT_VALUE) {
      const nextAmount = Number.isFinite(grams) ? String(Math.round(grams * 10) / 10) : amount;
      const nextGrams = recomputeGrams(nextAmount, "grams", selectedServing);
      setMode("grams");
      setAmount(nextAmount);
      setGrams(nextGrams);
      return;
    }
    const sv = resolveServingUnit(value, servings);
    if (!sv) return;
    let nextAmount = amount;
    let nextGrams = grams;
    if (Number.isFinite(grams) && sv.grams > 0) {
      nextAmount = formatConvertedAmount(grams / sv.grams, sv.universal);
      nextGrams = recomputeGrams(nextAmount, "servings", sv);
    } else {
      nextGrams = recomputeGrams(amount, "servings", sv);
    }
    setMode("servings");
    setServingLabel(sv.label);
    setAmount(nextAmount);
    setGrams(nextGrams);
  };

  const error = portionError(grams, mode);
  const scaled = scaleFood(food, error ? NaN : grams);
  const micronutrientRegistry = NUTRIENTS.filter((n) => !SERVING_CARD_IDS.has(n.id));
  const listedNutrientCount = micronutrientRegistry.filter((n) => food.per100g[n.id] != null).length;

  /** The amount and unit to store: exactly what the person typed and picked. Grams describe nutrition only. An edit that
   *  leaves the grams alone keeps the row's own amount and unit, even one this food no longer lists. */
  const loggedNow = (): LoggedAmount => {
    if (existing && isLoggedAmount(existing) && !startingUnit && existing.unit !== "g" && grams === existing.grams) {
      return { amount: existing.amount, unit: existing.unit };
    }
    if (mode === "grams") return { amount: Math.round(grams * 100) / 100, unit: "g" };
    const universal = selectedServing?.universal ? findUniversalUnit(selectedServing.label) : undefined;
    const unit = unitForPickerValue(universal ? universal.id : (selectedServing?.label ?? GRAMS_UNIT_VALUE));
    const typed = servingQuantity(amount);
    return unit === "g" || !Number.isFinite(typed) || typed <= 0
      ? { amount: Math.round(grams * 100) / 100, unit: "g" }
      : { amount: typed, unit };
  };

  const savePortion = () => {
    if (error) return;
    const portion: SavedPortion = {
      id: `saved-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      foodId: food.id,
      grams,
      ...loggedNow(),
      name: food.name,
      qualifier: food.qualifier,
      savedAt: Date.now(),
    };
    setSavedKey(`${food.id}|${Math.round(grams * 100) / 100}`);
    dispatch({ type: "saveSavedPortion", portion });
  };
  const currentPortionKey = `${food.id}|${Math.round(grams * 100) / 100}`;
  const portionSaved = !error && !state.storageError && savedKey === currentPortionKey;

  const save = () => {
    if (error) return;
    // A NEW log has no celebration step: the app goes straight back to Today and
    // the log-to-ring motion (LogToRingMotion) fires the success haptic at 0 ms,
    // so it is not fired twice. An edit and a draft row keep their own tick.
    if (!isNewPortion) {
      haptic("success");
      cue("success", { haptics: false });
    }
    if (draft) {
      const basis: ServingBasis = mode === "servings" && selectedServing
        ? { kind: "serving", label: selectedServing.label, grams: selectedServing.grams }
        : { kind: "grams" };
      const enteredAmount = servingQuantity(amount);
      draft.onDone({
        amount: basis.kind === "serving"
          ? (rowGrams(enteredAmount, basis) === grams ? enteredAmount : grams / basis.grams)
          : grams,
        basis,
        food: {
          foodId: food.id,
          name: food.name,
          qualifier: food.qualifier,
          per100g: { ...food.per100g },
        },
      });
      return;
    }
    const entry: DiaryEntry = {
      id: existing?.id ?? `entry-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      date,
      foodId: food.id,
      grams,
      ...loggedNow(),
      name: food.name,
      qualifier: food.qualifier,
      meal,
      addedAt: existing
        ? (timeInput && timeInput !== initialTimeInput
          ? applyTimeInputToDate(existing.addedAt, date, timeInput)
          : existing.addedAt)
        : whenTimestamp(date, timeInput),
    };
    dispatch({
      type: "saveEntry",
      entry,
    });
  };

  const portionGrams = `${Math.round(grams * 10) / 10} g`;
  const activeUniversal = mode === "servings" && selectedServing?.universal
    ? findUniversalUnit(selectedServing.label)
    : undefined;
  const unitValue = mode === "grams"
    ? GRAMS_UNIT_VALUE
    : activeUniversal
      ? activeUniversal.id
      : (selectedServing?.label ?? GRAMS_UNIT_VALUE);
  const activeMeasureUnit = mode === "grams"
    ? GRAMS_UNIT_VALUE
    : (activeUniversal?.id ?? selectedServing?.label ?? GRAMS_UNIT_VALUE);
  const amountFieldLabel = activeUniversal ? t("Amount ({unit})", { unit: activeUniversal.shortLabel }) : t("Number of servings");
  const portionBasisSummary = error
    ? "—"
    : mode === "servings" && activeUniversal
      ? `${amount} ${activeUniversal.shortLabel} (${portionGrams})`
      : mode === "servings" && servingQuantity(amount) !== 1
        ? `${amount} × ${selectedServing?.grams ?? 0} g = ${portionGrams}`
        : portionGrams;

  /** A nutrient line. Unknown values read "—"; a nutrient the food never
   *  reports also says "not reported". Nothing is ever filled in. A known
   *  value against an active target also shows its share of that target;
   *  when no honest percentage exists (no reference, different chemical
   *  form, sodium limit) the line stays amount-only. */
  const nutrientRow = (id: NutrientId) => {
    const nutrient = NUTRIENT_MAP[id];
    const value = scaled[id];
    const reported = food.per100g[id] != null;
    const targetRow = value == null || error
      ? null
      : buildProgressRow(
          id,
          { id, label: nutrient.label, unit: nutrient.unit, sum: value, complete: true },
          profile,
        );
    const targetText = targetRow && targetRow.percent != null ? t("{percent} of daily target", { percent: targetRow.percentText }) : null;
    return (
      <div key={id} className="portion-row">
        <p className="portion-label">{t(nutrient.label)}</p>
        {value == null ? (
          <p className="portion-value is-unreported">
            <span aria-hidden="true">—</span>
            {reported ? null : <span className="portion-unreported"> {t("not reported")}</span>}
          </p>
        ) : (
          <div className="portion-value-stack">
            <p className="portion-value">{formatAmountWithUnit(value, nutrient.unit)}</p>
            {targetText ? <p className="portion-target-pct" data-testid={`portion-target-${id}`}>{targetText}</p> : null}
          </div>
        )}
      </div>
    );
  };

  const split = macroSplit(scaled.protein ?? null, scaled.carbohydrates ?? null, scaled.totalFat ?? null);
  const energyText = error || scaled.energy == null ? "—" : String(Math.round(scaled.energy));
  /** Phone Add food and Edit entry use the v7 layout; onboarding drafts and desktop keep theirs. */
  const v7Phone = !draft && !desktop;
  const logLabel = draft?.portion
    ? t("Update portion")
    : existing
      ? (v7Phone ? t("Save") : t("Save changes"))
      : v7Phone
        ? t("Log to {meal}", { meal: lowerInSentence(displayMealName(diaryMeals.nameOf(meal))) })
        : t("Add to {meal} · {kcal} kcal", {
            meal: draft && meal === "snacks" ? t("snack") : lowerInSentence(displayMealName(labelMeal(meal))),
            kcal: energyText,
          });

  const correctionBarcode = !draft && !existing && !food.custom ? food.gtinUpc : undefined;
  const forLabel = error
    ? "—"
    : mode === "grams"
      ? formatLoggedAmount({ amount: Math.round(grams * 10) / 10, unit: "g" })
      : formatLoggedAmount({ amount: servingQuantity(amount), unit: unitForPickerValue(unitValue) });
  const macroGrams = [
    { slug: "protein", label: t("Protein"), grams: error ? null : scaled.protein },
    { slug: "carbohydrates", label: t("Carbs"), grams: error ? null : scaled.carbohydrates },
    { slug: "total-fat", label: t("Fat"), grams: error ? null : scaled.totalFat },
  ];
  const labelNutrients = food.labelRegion || food.gtinUpc || food.supplement
    ? food.per100g.energy == null ? scaleFood(food, 100) : food.per100g
    : undefined;
  const phoneMicros = v7Phone && !error ? microShares(food, grams) : [];

  const commitHost = draftFooterHost ?? footerTarget;
  const commitLane = (
    <div className={`portion-commit-lane${draft ? " food-v3-draft-commit" : ""}`} data-testid="portion-commit-lane">
      <Button className="btn-dominant" disabled={!!error} onClick={save}>
        {logLabel}
      </Button>
    </div>
  );

  const shownMicros = new Set<NutrientId>([...PORTION_SUMMARY, ...PORTION_MICROS]);
  const extraReported = micronutrientRegistry
    .filter((n) => !shownMicros.has(n.id) && food.per100g[n.id] != null)
    .map((n) => n.id);

  const calibratedUniversalUnits = universalUnitsForFood(servings);
  const foodSpecificServings = servings.filter((s) => !findUniversalUnit(s.label));
  const unitOptions: MikeSelectOption[] = [
    { value: GRAMS_UNIT_VALUE, label: t("g (grams)") },
    ...calibratedUniversalUnits.map((u) => ({
      value: u.id,
      label: t(u.label),
      detail: u.detail,
    })),
    ...foodSpecificServings.map(({ label, grams: servingGrams }) => ({
      value: label,
      label: servingDisplayLabel(label),
      detail: /\bg\b/i.test(label) ? undefined : `${Math.round(servingGrams * 10) / 10} g`,
    })),
  ];

  const v7Groups: UnitGroup[] = (() => {
    const clean = (detail?: string) => (detail ?? "").replace(/^~/, "").replace(/\s*est\.$/, "");
    const toOpt = (o: MikeSelectOption, label?: string) => ({ id: o.value, label: label ?? String(o.label), grams: clean(o.detail) });
    const universal = unitOptions.filter((o) => o.value.startsWith("__unit:"));
    const byId = (id: string) => universal.find((o) => o.value === `__unit:${id}__`);
    const short = (id: string, fallback: string) => CUSTOM_FOOD_UNITS.find((u) => u.id === id)?.shortLabel ?? fallback;
    const serving = unitOptions.filter((o) => o.value !== GRAMS_UNIT_VALUE && !o.value.startsWith("__unit:")).map((o) => toOpt(o));
    const weight = [
      { id: GRAMS_UNIT_VALUE, label: "g", grams: "1 g", name: t("grams") },
      ...(["oz", "lb"] as const).flatMap((id) => { const o = byId(id); return o ? [toOpt(o, short(id, id))] : []; }),
    ];
    const volume = (["ml", "fl_oz", "tsp", "tbsp", "cup"] as const).flatMap((id) => { const o = byId(id); return o ? [toOpt(o, short(id, id))] : []; });
    return [
      ...(serving.length ? [{ label: t("Serving"), options: serving }] : []),
      { label: t("Weight"), options: weight },
      ...(volume.length ? [{ label: t("Volume"), options: volume }] : []),
    ];
  })();

  // The person's visible meals in their order. An entry sitting in a hidden or removed meal keeps it as one extra, tagged
  // option at the end, so the dropdown never shows a blank.
  const mealSelectOptions: MikeSelectOption[] = diaryMeals.visible.map((m) => {
    const spec = mealIconSpec(m.id);
    return {
      value: m.id,
      label: displayMealName(diaryMeals.nameOf(m.id)),
      icon: <span className="meal-icon" data-slot={spec.slot} aria-hidden="true"><Icon name={spec.icon} size={20} /></span>,
    };
  });
  if (!diaryMeals.visible.some((m) => m.id === meal)) {
    const spec = mealIconSpec(meal);
    const tag = mealTag(diaryMeals.statusOf(meal));
    mealSelectOptions.push({
      value: meal,
      label: tag ? `${displayMealName(diaryMeals.nameOf(meal))} (${tag})` : displayMealName(diaryMeals.nameOf(meal)),
      icon: <span className="meal-icon" data-slot={spec.slot} aria-hidden="true"><Icon name={spec.icon} size={20} /></span>,
    });
  }

  /** The phone's controls sit with the Log button, in thumb reach and always on screen: meal, time, then the amount. */
  const phoneDock = v7Phone ? (
    <div className="v7 ins-dock" data-mike-amount-editor data-testid="portion-dock">
      <div data-testid="portion-rows">
        <WhenControl
          variant="dock"
          lowerMeridiem
          testId="portion-when"
          dateLocked={Boolean(existing)}
          value={{ meal, date, time: timeInput }}
          onChange={(next) => {
            if (next.meal) setMeal(next.meal);
            if (next.date) setLogDate(next.date);
            if (next.time !== undefined) setTimeInput(next.time);
          }}
        />
      </div>
      <AmountCard
        layout="dock"
        value={amount}
        onValueChange={onAmount}
        maxAmount={mode === "grams" ? MAX_TYPED_GRAMS : MAX_PLAUSIBLE_GRAMS / (selectedServing?.grams || 1)}
        unitId={unitValue}
        groups={v7Groups}
        onUnitChange={onUnitChange}
        perLabel={t("For {amount}", { amount: forLabel })}
        amountLabel={mode === "grams" ? t("Amount (g)") : amountFieldLabel}
        error={error}
        unitTestId="portion-unit-select"
      />
    </div>
  ) : null;

  return (
    <div className={`food-detail food-v3-portion${draft ? " food-v3-portion-draft" : ""}${desktop ? " desktop-portion" : ""}`}>
      {v7Phone ? (
        <div className="ins-detail-top">
          <div className="ins-detail-head">
            <button
              type="button"
              className="ins-icon-btn"
              aria-label={backToSearch ? t("Back to search") : t("Close")}
              onClick={backToSearch ? () => runSheetRoute("pop", () => dispatch({ type: "backToSearch" })) : requestClose}
            >
              <Icon name="chevronLeft" size={24} />
            </button>
            <p className="ins-detail-title" data-testid="portion-title">{existing ? t("Edit entry") : t("Food details")}</p>
            {!isAgentSnapshot(food.id) && <FavouriteStar foodId={food.id} name={food.name} qualifier={food.qualifier} className="ins-detail-star" />}
          </div>
          <div className="ins-detail-id">
            <span className="ins-detail-tile" aria-hidden="true">
              <FoodTile name={food.name} id={food.id} size={88} radius={26} />
            </span>
            <div className="ins-detail-text">
              <h1 className="ins-detail-name" tabIndex={-1} data-testid="portion"><FoodNameText {...foodNameParts(food)} /></h1>
              <p className="sr-only" data-testid="portion-summary-caption">{t("For {amount}", { amount: forLabel })}</p>
              <p className="ins-detail-kcal" data-testid="portion-summary-kcal"><strong>{energyText}</strong> kcal</p>
            </div>
          </div>
        </div>
      ) : (
      <>
      {/* 1 · Photo, or the neutral glyph when no photo is on record. */}
      <div className="food-detail-photo">
        {photo ? (
          <img src={photo} alt={t("Photo of {name}", { name: food.name })} />
        ) : (
          <span className="food-detail-glyph" aria-hidden="true">
            <Icon name="leaf" size={24} />
          </span>
        )}
        {draft ? null : (
          <button
            type="button"
            className="mike-close-btn food-detail-close"
            aria-label={t("Close")}
            onClick={requestClose}
          >
            <Icon name="close" size={20} />
          </button>
        )}
      </div>

      {/* 2 · Name and brand. */}
      <div className="food-detail-title">
        {draft && <FoodTile name={food.name} id={food.id} size={44} radius={13} />}
        <h1 className="heading" tabIndex={-1} data-testid="portion">{food.name}</h1>
        <p className="food-detail-brand">{food.brand ? food.brand : sourceLineFor(food)}</p>
        {food.custom && !isAgentSnapshot(food.id) ? <CustomFoodVerificationBlock foodId={food.id} /> : null}
      </div>

      </>
      )}

      {correctionBarcode ? (
        <button
          type="button"
          className="text-link portion-correct-label"
          onClick={() => {
            haptic("selection");
            dispatch({ type: "openCustom", draft: draftFromFood(food, correctionBarcode) });
          }}
        >
          {t("Correct package values")}
        </button>
      ) : null}

      {v7Phone && matchingExclusionLabels(food, state.preferences.exclusions).length === 0 ? null : (
      <div className="portion-meta-strip">
        {(() => {
          const labels = matchingExclusionLabels(food, state.preferences.exclusions);
          if (labels.length === 0) return null;
          return <p className="portion-allergen-pill">{t("Contains {items}", { items: labels.join(", ") })}</p>;
        })()}
        {!draft && !v7Phone ? (
          <div className="portion-edit-actions">
            {existing ? <p className="mike-note">{t("Editing {date}", { date: formatShort(date) })}</p> : null}
            {existing ? (
              <>
                <button
                  type="button"
                  className="portion-remove-entry"
                  data-testid="portion-remove-entry"
                  onClick={() => dispatch({ type: "removeEntry", entryId: existing.id })}
                >
                  <Icon name="trash" size={16} />
                  <span>{t("Delete entry")}</span>
                </button>
                <p className="mike-note" data-testid="portion-delete-note">{t("Deletes right away. Undo shows on Today for a few seconds.")}</p>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
      )}

      {/* 3 · Grams, alternate units and (for a new log) meal. */}
      <div className="portion-form-rows" data-mike-amount-editor={v7Phone ? undefined : true}>
        {v7Phone ? (
          <div className="v7 ins-detail-body">
            <section className="ins-detail-energy" aria-label={t("Calories and macros")} data-testid="portion-summary-card">
              <div className="ins-macro-cols">
                {macroGrams.map((m) => (
                  <div key={m.slug} className={`ins-macro-col is-${m.slug}`}>
                    <p className="ins-macro-col-val">{wholeGrams(m.grams)}</p>
                    <p className="ins-macro-col-key">{m.label}</p>
                  </div>
                ))}
              </div>
            </section>
            {existing ? (
              <p className="ins-detail-logged" data-testid="portion-logged-line">
                {t("Logged to {meal} · {when}", { meal: displayMealName(diaryMeals.nameOf(meal)), when: whenLabel(date, timeInput) })}
              </p>
            ) : null}
          </div>
        ) : (
        <>
        <div className="portion-form-row">
          {mode === "grams" ? (
            <GramsAmountInput label={t("Amount (g)")} value={amount} error={error} onChange={onAmount} max={MAX_TYPED_GRAMS} />
          ) : (
            <InputField
              label={amountFieldLabel}
              inputMode={activeUniversal?.shortLabel === "cup" ? "text" : "decimal"}
              value={amount}
              error={error}
              onChange={(e) => onAmount(e.target.value)}
              autoComplete="off"
            />
          )}
        </div>

        <div className="portion-form-row">
          <div className="field">
            <div className="mike-field-label-row">
              <label className="field-label" htmlFor="portion-serving" id="portion-serving-label">
                {t("Serving Size")}
              </label>
              <button
                type="button"
                className="mike-measure-link"
                data-testid="portion-how-to-measure"
                onClick={() => setMeasureGuideOpen(true)}
              >
                {t("How to measure this")}
              </button>
            </div>
            <MikeSelect
              id="portion-serving"
              testId="portion-unit-select"
              ariaLabel={t("Serving Size: {unit}", { unit: mode === "grams" ? "g" : (selectedServing?.label ?? "g") })}
              value={unitValue}
              options={unitOptions}
              onChange={onUnitChange}
            />
            {mode === "servings" && selectedServing?.estimatedDensity ? (
              <p className="micro-note" data-testid="portion-volume-estimate-note">
                {t("Volume estimate uses water weight (~1 g/ml) for this food — use g, oz, or a package serving for exact weight.")}
              </p>
            ) : null}
          </div>
        </div>

        </>
        )}

        {draft || v7Phone ? null : (<>
          <div className="portion-form-row">
            <div className="field">
              <label className="field-label" htmlFor="portion-meal" id="portion-meal-label">
                {t("Meal")}
              </label>
              <MikeSelect
                id="portion-meal"
                testId="portion-meal-select"
                ariaLabel={t("Meal")}
                value={meal}
                options={mealSelectOptions}
                onChange={(nextValue) => {
                  const nextMeal: MealId = nextValue;
                  setMeal(nextMeal);
                }}
              />
            </div>
          </div>
          {existing ? (
            <div className="portion-form-row">
              <div className="mike-time-field">
                <label className="field-label" htmlFor="portion-time-logged">
                  {t("Time logged")}
                </label>
                <input
                  id="portion-time-logged"
                  type="time"
                  className="mike-time-input"
                  data-testid="portion-time-input"
                  value={timeInput}
                  onChange={(e) => setTimeInput(e.target.value)}
                />
              </div>
            </div>
          ) : null}
        </>)}
      </div>

      {v7Phone ? (
          <div className="v7 ins-detail-sections">
            <section className="ins-disclosure" aria-label={t("Vitamins and minerals")}>
              <button type="button" className="ins-disclosure-head" aria-expanded={microsOpen} data-testid="portion-micros-toggle" onClick={() => setMicrosOpen(!microsOpen)}>
                <span>{t("Vitamins and minerals")}</span>
                {phoneMicros.length > 0 ? <span className="ins-disclosure-note" aria-hidden={!microsOpen}>{t("% daily value")}</span> : null}
                <Icon name="chevronDown" size={20} />
              </button>
              <div className="ins-reveal" aria-hidden={!microsOpen}><div>
                {phoneMicros.length > 0 ? (
                  <ul className="ins-micro-list" data-testid="portion-micros-list">
                    {phoneMicros.slice(0, SHOWN_MICROS).map((row) => (
                      <li key={row.id} className="ins-micro-row">
                        <span className="ins-micro-name">{t(row.label)}</span>
                        <span className="ins-micro-amt">{formatMicroAmount(row.amount)} {row.unit}</span>
                        <span className="ins-micro-pct">{row.pct}%</span>
                        <span className="ins-micro-bar" data-tone={row.tone} aria-hidden="true"><i style={{ width: `${Math.min(100, row.pct)}%` }} /></span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="ins-micro-empty">{t("No vitamins or minerals reported for this amount.")}</p>}
              </div></div>
            </section>
            <section className="ins-disclosure" aria-label={t("Full nutrition")}>
              <button type="button" className="ins-disclosure-head is-full" aria-expanded={fullOpen} data-testid="portion-full-nutrition-toggle" onClick={() => setFullOpen(!fullOpen)}>
                <span>{t("Full nutrition")}</span>
                <Icon name="chevronDown" size={20} />
              </button>
              <div className="ins-reveal" aria-hidden={!fullOpen}><div>
                <div className="ins-full-body">
                  <NutritionInServing scaled={error ? {} : scaled} per100g={labelNutrients} region={food.labelRegion} supplement={food.supplement} />
                  {phoneMicros.length > SHOWN_MICROS ? <PortionMicros rows={phoneMicros.slice(SHOWN_MICROS)} /> : null}
                </div>
              </div></div>
            </section>
            <FoodSourceLine food={food} plain />
            {existing ? (
              <div className="v7-portion-delete">
                <button
                  type="button"
                  className="v7-delete-entry"
                  data-testid="portion-remove-entry"
                  onClick={() => dispatch({ type: "removeEntry", entryId: existing.id })}
                >
                  {t("Delete entry")}
                </button>
                <p className="v7-delete-note" data-testid="portion-delete-note">{t("Deletes right away. Undo shows on Today for a few seconds.")}</p>
              </div>
            ) : null}
          </div>
      ) : (
      <>
      {/* 4 · Calories, the calorie split and macros: the hero of the screen. */}
      <section className="portion-nutrition food-hero" aria-label={t("Calories and macronutrients")} ref={heroRef}>
        <p className="portion-basis-caption">{t("Per {amount}", { amount: portionBasisSummary })}</p>
        <PortionEnergyRing
          energy={scaled.energy ?? null}
          split={split}
          protein={scaled.protein ?? null}
          carbs={scaled.carbohydrates ?? null}
          fat={scaled.totalFat ?? null}
        />
        <MacroColumns
          split={split}
          protein={scaled.protein ?? null}
          carbs={scaled.carbohydrates ?? null}
          fat={scaled.totalFat ?? null}
        />
        <NutritionInServing scaled={error ? {} : scaled} />
      </section>

      {isNewPortion ? (
        <div className="portion-save-block">
          <Button variant="secondary" disabled={!!error} data-testid="portion-save-portion" onClick={savePortion}>
            {portionSaved ? t("Saved portion") : t("Save portion")}
          </Button>
          <p className="portion-reuse-note" data-testid="portion-reuse-note">
            {t("Reuse this amount from Quick Log › Saved.")}
          </p>
        </div>
      ) : null}

      {/* Running Daily Total with this food (always shows full day total logged!) */}
      {!draft && projectedDailyPreview ? (
        <section className="portion-daily-total" aria-label={t("Daily total with this food")} data-testid="portion-daily-total">
          <div className="portion-daily-total-head">
            <h2>{t("Daily total with this food")}</h2>
            {!error && scaled.energy != null ? (
              <span className="portion-daily-delta">
                {existing ? formatShort(date) : `+${Math.round(scaled.energy)} kcal`}
              </span>
            ) : null}
          </div>
          <div className="mike-target-bars">
            {projectedDailyPreview.targetBars.map((bar) => (
              <div key={bar.id} className="mike-target-bar-row">
                <div className="mike-target-bar-head">
                  <span className="mike-target-bar-name">
                    <strong>{bar.label}</strong>
                    <span className="mike-target-bar-amount"> — {bar.text}</span>
                  </span>
                  <span className={`mike-target-bar-pct${bar.overTarget ? " is-over" : ""}`}>
                    {bar.percent == null ? "—" : `${bar.percent}%`}
                  </span>
                </div>
                <span className="mike-target-bar-track" role="presentation">
                  <span
                    className={`mike-target-bar-fill is-${bar.slug}`}
                    style={{ transform: `scaleX(${bar.fillPercent / 100})` }}
                  />
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* 5 · Micronutrients, below the fold. The header peeks in first. */}
      <section className="portion-nutrition food-micros" aria-label={t("Vitamins and minerals for this portion")}>
        <button
          type="button"
          className="food-micros-head"
          aria-expanded={microsOpen}
          onClick={() => setMicrosOpen(!microsOpen)}
        >
          <span className="food-micros-title">{t("Micronutrients")}</span>
          <span className="food-micros-meta">{t("{listed} of {total} found", { listed: listedNutrientCount, total: micronutrientRegistry.length })}</span>
          <span className="food-micros-more">
            {microsOpen ? t("Less") : t("More")} <Icon name={microsOpen ? "chevronUp" : "chevronDown"} size={16} />
          </span>
        </button>
        {microsOpen ? (
          <div className="food-micros-body">
            {PORTION_MICROS.map(nutrientRow)}
            {extraReported.length > 0 ? (
              <>
                {showAllMicros ? extraReported.map(nutrientRow) : null}
                <button
                  type="button"
                  className="text-link portion-micros-toggle"
                  aria-expanded={showAllMicros}
                  data-testid="portion-micros-toggle"
                  onClick={() => setShowAllMicros(!showAllMicros)}
                >
                  {showAllMicros
                    ? t("Show fewer micronutrients")
                    : t("Show all reported micronutrients ({count} more)", { count: extraReported.length })}
                </button>
              </>
            ) : null}
            <p className="card-body muted-note">{t("Amounts are rounded for display. Values that are not reported stay unknown.")}</p>
          </div>
        ) : null}
      </section>

      </>
      )}

      {commitHost ? createPortal(<>{phoneDock}{commitLane}</>, commitHost) : <>{phoneDock}{commitLane}</>}

      {/* The pinned summary: solid, not glass. Name, kcal and the macro split. */}
      <span ref={summaryAnchor} hidden aria-hidden="true" />
      {heroPassed && !draft && typeof document !== "undefined" ? createPortal(
        <div className="food-pinned" role="region" aria-label={t("Summary")} data-testid="food-pinned-summary">
          <span className="food-pinned-name">{food.name}</span>
          <span className="food-pinned-kcal">{energyText} kcal</span>
          <span className="food-pinned-macros" aria-hidden="true">
            <span className="is-protein" style={{ width: `${split.total > 0 ? split.protein.pct : 0}%` }} />
            <span className="is-carbohydrates" style={{ width: `${split.total > 0 ? split.carbs.pct : 0}%` }} />
            <span className="is-total-fat" style={{ width: `${split.total > 0 ? split.fat.pct : 0}%` }} />
          </span>
        </div>,
        summaryHost ?? document.body,
      ) : null}

      {measureGuideOpen ? (
        <MeasureGuideSheet
          unit={activeMeasureUnit}
          onClose={() => setMeasureGuideOpen(false)}
          onOpenHelp={
            draft
              ? undefined
              : (anchor) => {
                  setMeasureGuideOpen(false);
                  setPendingHelpAnchor(anchor);
                  dispatch({ type: "navigate", view: "help" });
                }
          }
        />
      ) : null}
    </div>
  );
}
