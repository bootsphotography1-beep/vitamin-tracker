import { useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAppState, useFoodLogRecovery, labelMeal } from "../state/AppStateContext";
import { useRouteFooterTarget } from "./AppShell";
import { useFoodResolver } from "../lib/foods";
import { computeTotals, scaleFood, type DiaryEntryLike, type MealSlot } from "../lib/nutrition";
import { formatAmountWithUnit } from "./macroTotalsModel";
import { buildDiaryNutrientPreview } from "./diaryNutrientPreviewModel";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { NUTRIENT_MAP, NUTRIENTS, type NutrientId } from "../data/nutrients";
import { Button } from "./ui/Button";
import { FieldIcon } from "./ui/FieldIcon";
import { InputField } from "./ui/InputField";
import { MealIcon } from "./ui/MealIcon";
import { MikeSelect, type MikeSelectOption } from "./ui/MikeSelect";
import type { DiaryEntry, SavedPortion } from "../lib/storage";
import { rowGrams, type DraftRowSnapshot, type ServingBasis } from "../lib/firstMeal";
import type { Food } from "../data/foodTypes";
import { sourceLineFor } from "../data/catalogAccess";
import { matchingExclusionLabels } from "../lib/allergens";
import { formatShort } from "../lib/dates";
import { newFoodLogDraftId, type FoodLogDraft } from "../lib/foodLogDraft";
import {
  GRAMS_UNIT_VALUE,
  findUniversalUnit,
  formatConvertedAmount,
  resolveServingUnit,
  universalUnitsForFood,
} from "../lib/portionUnits";
import { ConfirmRemoveDialog, DirtyExitDialog } from "./FoodLogDraft";

const MEAL_OPTIONS: { id: MealSlot; label: string }[] = [
  { id: "breakfast", label: "Breakfast" },
  { id: "lunch", label: "Lunch" },
  { id: "dinner", label: "Dinner" },
  { id: "snacks", label: "Snacks" },
];

const PORTION_SUMMARY = ["energy", "protein", "carbohydrates", "totalFat", "fiber"] as const;
const PORTION_MICROS = ["iron", "vitaminC", "calcium", "magnesium"] as const;

/** Beyond 10 kg a diary portion is a data-entry mistake, not a meal. The
 *  limit is inclusive: exactly 10 kg is still accepted. */
const MAX_PLAUSIBLE_GRAMS = 10_000;

function portionError(grams: number): string | null {
  if (!Number.isFinite(grams) || grams <= 0) return "Enter an amount greater than 0.";
  if (grams > MAX_PLAUSIBLE_GRAMS) return "Portions over 10 kg aren't plausible. Enter a smaller amount.";
  return null;
}

export interface PortionDraftProps {
  food: Food;
  meal: MealSlot;
  portion?: { amount: number; basis: ServingBasis };
  onDone: (row: { amount: number; basis: ServingBasis; food: DraftRowSnapshot }) => void;
}

/** Compact SVG Energy Summary donut ring (Cronometer-style energy + macro split,
 *  drawn in Mike's Emerald / Teal / Coral palette — zero violet). */
function PortionEnergyRing({
  energy,
  protein,
  carbs,
  fat,
}: {
  energy: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
}) {
  const pKcal = protein != null && protein > 0 ? protein * 4 : 0;
  const cKcal = carbs != null && carbs > 0 ? carbs * 4 : 0;
  const fKcal = fat != null && fat > 0 ? fat * 9 : 0;
  const totalMacroKcal = pKcal + cKcal + fKcal;

  const pPct = totalMacroKcal > 0 ? Math.round((pKcal / totalMacroKcal) * 100) : 0;
  const cPct = totalMacroKcal > 0 ? Math.round((cKcal / totalMacroKcal) * 100) : 0;
  const fPct = totalMacroKcal > 0 ? Math.max(0, 100 - pPct - cPct) : 0;

  const r = 42;
  const circ = 2 * Math.PI * r;
  const pLen = totalMacroKcal > 0 ? (pKcal / totalMacroKcal) * circ : 0;
  const cLen = totalMacroKcal > 0 ? (cKcal / totalMacroKcal) * circ : 0;
  const fLen = totalMacroKcal > 0 ? (fKcal / totalMacroKcal) * circ : 0;
  const gap = totalMacroKcal > 0 ? 2 : 0;

  return (
    <div className="portion-energy-summary" data-testid="portion-energy-summary">
      <div className="portion-ring-wrap">
        <svg viewBox="0 0 104 104" className="portion-ring-svg" role="img" aria-label={`Energy ${energy == null ? "unknown" : `${Math.round(energy)} kcal`}`}>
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

      <div className="portion-ring-legend">
        {totalMacroKcal > 0 ? (
          <p className="portion-ring-basis">% of calories (4/4/9 kcal/g)</p>
        ) : null}
        <p className="portion-ring-legend-row">
          <span className="portion-ring-dot is-protein" aria-hidden="true" />
          <span className="portion-ring-macro is-protein">Protein{totalMacroKcal > 0 ? ` (${pPct}%)` : ""}</span>
          <span className="portion-ring-val">{formatAmountWithUnit(protein, "g")}</span>
        </p>
        <p className="portion-ring-legend-row">
          <span className="portion-ring-dot is-carbohydrates" aria-hidden="true" />
          <span className="portion-ring-macro is-carbohydrates">Carbs{totalMacroKcal > 0 ? ` (${cPct}%)` : ""}</span>
          <span className="portion-ring-val">{formatAmountWithUnit(carbs, "g")}</span>
        </p>
        <p className="portion-ring-legend-row">
          <span className="portion-ring-dot is-total-fat" aria-hidden="true" />
          <span className="portion-ring-macro is-total-fat">Fat{totalMacroKcal > 0 ? ` (${fPct}%)` : ""}</span>
          <span className="portion-ring-val">{formatAmountWithUnit(fat, "g")}</span>
        </p>
      </div>
    </div>
  );
}

/** Portion editor: Cronometer-inspired single unit selector (`g` or food
 *  servings), live Energy Summary donut ring, running Daily Total projection
 *  with this food, and collapsible Macronutrients / Vitamins & Minerals. */
export function PortionScreen({ draft }: { draft?: PortionDraftProps } = {}) {
  const { state, dispatch } = useAppState();
  const recovery = useFoodLogRecovery();
  const { profile } = useNutritionProfile();
  const target = draft ? { foodId: draft.food.id, meal: draft.meal } : state.portion;
  const getFood = useFoodResolver(state.customFoods);
  const food = draft ? draft.food : target ? getFood(target.foodId) : undefined;

  const existing = useMemo<DiaryEntry | null>(
    () => (target?.entryId ? state.diary.find((e) => e.id === target.entryId) ?? null : null),
    [target, state.diary],
  );

  const restored = target?.restored;
  const startingBasis = draft?.portion?.basis;
  const startingGrams = existing?.grams ?? target?.presetGrams ?? food?.servings[0]?.grams ?? 100;
  const initialMode: "grams" | "servings" = restored?.mode ?? (startingBasis?.kind === "serving" ? "servings" : "grams");
  const initialServingLabel = restored?.servingLabel ??
    (startingBasis?.kind === "serving" ? startingBasis.label : food?.servings[0]?.label ?? "");
  const initialAmount = restored?.amount ?? String(draft?.portion?.amount ?? startingGrams);
  const initialGrams = restored
    ? restored.mode === "servings" && restored.servingGrams > 0
      ? Number(restored.amount) * restored.servingGrams
      : Number(restored.amount)
    : draft?.portion
      ? rowGrams(draft.portion.amount, draft.portion.basis)
      : startingGrams;

  const [mode, setMode] = useState<"grams" | "servings">(initialMode);
  const [amount, setAmount] = useState(initialAmount);
  const [grams, setGrams] = useState(() => (Number.isFinite(initialGrams) ? initialGrams : NaN));
  const [servingLabel, setServingLabel] = useState(initialServingLabel);
  const [meal, setMeal] = useState<MealSlot>(existing?.meal ?? target?.meal ?? "breakfast");
  const date = existing?.date ?? (state.quickLog.open ? state.quickLog.date : state.selectedDate);
  const discardDialog = useRef<HTMLDialogElement>(null);
  const discardTitle = useId();

  const [exitOpen, setExitOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [energyOpen, setEnergyOpen] = useState(true);
  const [macrosOpen, setMacrosOpen] = useState(true);
  const [microsOpen, setMicrosOpen] = useState(true);
  const [showAllMicros, setShowAllMicros] = useState(false);

  const footerTarget = useRouteFooterTarget();
  const initialPortion = useRef({ amount: initialAmount, mode: initialMode, servingLabel: initialServingLabel, meal });
  const isNewPortion = !draft && !target?.entryId;
  const isDirty = isNewPortion && (
    amount !== initialPortion.current.amount ||
    mode !== initialPortion.current.mode ||
    servingLabel !== initialPortion.current.servingLabel ||
    meal !== initialPortion.current.meal
  );
  const hasUnconfirmedSessionDraft = isNewPortion && !restored &&
    state.activeFoodLogDraftId !== null &&
    state.foodLogDrafts.some((d) => d.id === state.activeFoodLogDraftId);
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
    return buildDiaryNutrientPreview(totals.totals, profile);
  }, [food, dayEntries, existing, grams, meal, getFood, profile]);

  if (!target || !food) {
    return (
      <>
        <div className="screen-head">
          <p className="heading">Not found</p>
          <button
            type="button"
            className="mike-close-btn"
            aria-label="Close"
            onClick={closePortion}
          >
            <FieldIcon name="close" size={18} />
          </button>
        </div>
        <p className="screen-sub">This food is no longer available.</p>
      </>
    );
  }

  const servings = food.servings;
  const resolvedSelected = resolveServingUnit(servingLabel, servings) ?? (
    servings[0] ? { label: servings[0].label, grams: servings[0].grams, universal: false } : undefined
  );
  const selectedServing = resolvedSelected;

  const checkpointPortion = (next: {
    amount: string;
    mode: "grams" | "servings";
    servingLabel: string;
    grams: number;
    meal: MealSlot;
  }) => {
    if (!isNewPortion) return { ok: true, error: null };
    const serving = resolveServingUnit(next.servingLabel, servings);
    const source = state.foodLogDrafts.find((d) => d.id === state.activeFoodLogDraftId) ?? null;
    const nextDraft: FoodLogDraft = {
      id: state.activeFoodLogDraftId ?? newFoodLogDraftId(),
      step: "portion",
      query: source?.query ?? "",
      tab: source?.tab ?? "all",
      food: { foodId: food.id, name: food.name, qualifier: food.qualifier, per100g: { ...food.per100g } },
      amount: next.amount,
      mode: next.mode,
      servingLabel: next.servingLabel,
      servingGrams: next.mode === "servings" ? (serving?.grams ?? 0) : 0,
      meal: next.meal,
      date: source?.date ?? date,
      quickLog: source?.quickLog ?? state.quickLog.open,
      updatedAt: Date.now(),
    };
    return recovery.checkpoint(nextDraft);
  };

  const requestClose = () => {
    if (isDirty || hasUnconfirmedSessionDraft) {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      setExitOpen(true);
    } else {
      closePortion();
    }
  };

  const recomputeGrams = (raw: string, m: "grams" | "servings", sv: { grams: number } | undefined) => {
    const n = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(n) || n <= 0) return NaN;
    if (m === "servings") return n * (sv?.grams ?? 0);
    return n;
  };

  const onAmount = (raw: string) => {
    const nextGrams = recomputeGrams(raw, mode, selectedServing);
    setAmount(raw);
    setGrams(nextGrams);
    checkpointPortion({ amount: raw, mode, servingLabel, grams: nextGrams, meal });
  };

  /** Single Serving Size unit handler supporting grams, every universal
   *  weight/volume unit (oz, lb, ml, fl oz, tsp, tbsp, cup), and any
   *  food-specific household servings. */
  const onUnitChange = (value: string) => {
    if (value === GRAMS_UNIT_VALUE) {
      const nextAmount = Number.isFinite(grams) ? String(Math.round(grams * 10) / 10) : amount;
      const nextGrams = recomputeGrams(nextAmount, "grams", selectedServing);
      setMode("grams");
      setAmount(nextAmount);
      setGrams(nextGrams);
      checkpointPortion({ amount: nextAmount, mode: "grams", servingLabel, grams: nextGrams, meal });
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
    checkpointPortion({ amount: nextAmount, mode: "servings", servingLabel: sv.label, grams: nextGrams, meal });
  };

  const error = portionError(grams);
  const scaled = scaleFood(food, error ? NaN : grams);
  const listedNutrientCount = NUTRIENTS.filter((n) => food.per100g[n.id] != null).length;

  const savePortion = () => {
    if (error) return;
    const portion: SavedPortion = {
      id: `saved-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      foodId: food.id,
      grams,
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
    if (draft) {
      const basis: ServingBasis = mode === "servings" && selectedServing
        ? { kind: "serving", label: selectedServing.label, grams: selectedServing.grams }
        : { kind: "grams" };
      const enteredAmount = Number(amount);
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
      name: food.name,
      qualifier: food.qualifier,
      meal,
      addedAt: existing?.addedAt ?? Date.now(),
    };
    dispatch({
      type: "saveEntry",
      entry,
      ...(isNewPortion && state.activeFoodLogDraftId ? { draftId: state.activeFoodLogDraftId } : {}),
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
  const amountFieldLabel = mode === "grams"
    ? "Amount (g)"
    : activeUniversal
      ? `Amount (${activeUniversal.shortLabel})`
      : "Number of servings";
  const portionBasisSummary = error
    ? "—"
    : mode === "servings" && activeUniversal
      ? `${amount} ${activeUniversal.shortLabel} (${portionGrams})`
      : mode === "servings" && Number(amount) !== 1
        ? `${amount} × ${selectedServing?.grams ?? 0} g = ${portionGrams}`
        : portionGrams;
  const nutrientRow = (id: NutrientId) => {
    const nutrient = NUTRIENT_MAP[id];
    const value = scaled[id];
    const text = formatAmountWithUnit(value ?? null, nutrient.unit);
    return (
      <div key={id} className="portion-row">
        <p className="portion-label">{nutrient.label}</p>
        <p className="portion-value">{text}</p>
      </div>
    );
  };

  const commitLane = (
    <div className="portion-commit-lane" data-testid="portion-commit-lane">
      <Button className="btn-dominant" disabled={!!error} onClick={save}>
        {draft?.portion ? "Update portion" : existing ? "Save changes" : `Add to ${labelMeal(meal).toLowerCase()}`}
      </Button>
    </div>
  );

  const shownMicros = new Set<NutrientId>([...PORTION_SUMMARY, ...PORTION_MICROS]);
  const extraReported = NUTRIENTS
    .filter((n) => !shownMicros.has(n.id) && food.per100g[n.id] != null)
    .map((n) => n.id);

  const calibratedUniversalUnits = universalUnitsForFood(servings);
  const foodSpecificServings = servings.filter((s) => !findUniversalUnit(s.label));
  const unitOptions: MikeSelectOption[] = [
    { value: GRAMS_UNIT_VALUE, label: "g (grams)" },
    ...calibratedUniversalUnits.map((u) => ({
      value: u.id,
      label: u.label,
      detail: u.detail,
    })),
    ...foodSpecificServings.map(({ label, grams: servingGrams }) => ({
      value: label,
      label,
      detail: /\bg\b/i.test(label) ? undefined : `${Math.round(servingGrams * 10) / 10} g`,
    })),
  ];

  const mealSelectOptions: MikeSelectOption[] = MEAL_OPTIONS.map((m) => ({
    value: m.id,
    label: m.label,
    icon: <MealIcon meal={m.id} size={20} />,
  }));

  return (
    <>
      <div className="screen-head">
        <h1 className="heading" tabIndex={-1} data-testid="portion">{food.name}</h1>
        {draft ? null : (
          <button
            type="button"
            className="mike-close-btn"
            aria-label="Close"
            onClick={() => {
              if (existing && (grams !== existing.grams || meal !== existing.meal)) {
                discardDialog.current?.showModal();
                return;
              }
              requestClose();
            }}
          >
            <FieldIcon name="close" size={18} />
          </button>
        )}
      </div>

      {/* Compact Cronometer-style stacked form rows (flat hairlines, no card boxes) */}
      <div className="portion-form-rows" data-mike-amount-editor>
        <div className="portion-form-row">
          <InputField
            label={amountFieldLabel}
            inputMode="decimal"
            value={amount}
            error={error}
            onChange={(e) => onAmount(e.target.value)}
            autoComplete="off"
          />
        </div>

        <div className="portion-form-row">
          <div className="field">
            <label className="field-label" htmlFor="portion-serving" id="portion-serving-label">
              Serving Size
            </label>
            <MikeSelect
              id="portion-serving"
              testId="portion-unit-select"
              ariaLabel={`Serving Size: ${mode === "grams" ? "g" : (selectedServing?.label ?? "g")}`}
              value={unitValue}
              options={unitOptions}
              onChange={onUnitChange}
            />
            {mode === "servings" && selectedServing?.estimatedDensity ? (
              <p className="micro-note" data-testid="portion-volume-estimate-note">
                Volume estimate uses water weight (~1 g/ml) for this food — use g, oz, or a package serving for exact weight.
              </p>
            ) : null}
          </div>
        </div>

        {draft ? null : (
          <div className="portion-form-row">
            <div className="field">
              <label className="field-label" htmlFor="portion-meal" id="portion-meal-label">
                Meal
              </label>
              <MikeSelect
                id="portion-meal"
                testId="portion-meal-select"
                ariaLabel="Meal"
                value={meal}
                options={mealSelectOptions}
                onChange={(nextValue) => {
                  const nextMeal = nextValue as MealSlot;
                  setMeal(nextMeal);
                  checkpointPortion({ amount, mode, servingLabel, grams, meal: nextMeal });
                }}
              />
            </div>
          </div>
        )}
      </div>

      {state.foodLogDraftError ? (
        <p className="foodlog-error" role="alert">{state.foodLogDraftError}</p>
      ) : null}

      {/* Provenance & metadata strip */}
      <div className="portion-meta-strip">
        {(() => {
          const labels = matchingExclusionLabels(food, state.preferences.exclusions);
          if (labels.length === 0) return null;
          return <p className="portion-allergen-pill">Contains {labels.join(", ")}</p>;
        })()}
        <p className="screen-sub">
          {listedNutrientCount} nutrients · {food.brand ? food.brand : food.source === "usda" ? "USDA food database" : sourceLineFor(food)}
        </p>
        {!draft ? (
          <div className="portion-edit-actions">
            <p className="mike-note">
              {existing ? `Editing ${formatShort(date)}` : `Logging to ${formatShort(date)}`}
            </p>
            {existing ? (
              <button
                type="button"
                className="portion-remove-entry"
                data-testid="portion-remove-entry"
                onClick={() => setRemoveOpen(true)}
              >
                <FieldIcon name="trash" size={16} />
                <span>Remove entry</span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {draft ? commitLane : null}

      {isNewPortion ? (
        <div className="portion-save-block">
          <Button variant="secondary" disabled={!!error} data-testid="portion-save-portion" onClick={savePortion}>
            {portionSaved ? "Saved portion" : "Save portion"}
          </Button>
          <p className="portion-reuse-note" data-testid="portion-reuse-note">
            Reuse this amount from Quick Log › Saved.
          </p>
        </div>
      ) : null}

      {/* Collapsible Energy Summary donut ring (Cronometer Screenshot 2 style) */}
      <section className="portion-accordion" aria-label="Energy Summary">
        <button
          type="button"
          className="portion-accordion-head"
          aria-expanded={energyOpen}
          onClick={() => setEnergyOpen((v) => !v)}
        >
          <span>Energy Summary</span>
          <span className={`mike-chevron${energyOpen ? "" : " is-collapsed"}`} aria-hidden="true">⌃</span>
        </button>
        {energyOpen ? (
          <div className="portion-accordion-body">
            <p className="portion-basis-caption">
              Nutritional information per {portionBasisSummary}
            </p>
            <PortionEnergyRing
              energy={scaled.energy}
              protein={scaled.protein}
              carbs={scaled.carbohydrates}
              fat={scaled.totalFat}
            />
          </div>
        ) : null}
      </section>

      {/* Running Daily Total with this food (always shows full day total logged!) */}
      {!draft && projectedDailyPreview ? (
        <section className="portion-daily-total" aria-label="Daily total with this food" data-testid="portion-daily-total">
          <div className="portion-daily-total-head">
            <h2>Daily total with this food</h2>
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

      {/* Collapsible Macronutrients breakdown */}
      <section className="portion-accordion portion-nutrition" aria-label="Macronutrient targets">
        <button
          type="button"
          className="portion-accordion-head"
          aria-expanded={macrosOpen}
          onClick={() => setMacrosOpen((v) => !v)}
        >
          <span>Macronutrients</span>
          <span className={`mike-chevron${macrosOpen ? "" : " is-collapsed"}`} aria-hidden="true">⌃</span>
        </button>
        {macrosOpen ? (
          <div className="portion-accordion-body">
            <div className="portion-row">
              <p className="portion-label">For your portion</p>
              <p className="portion-value">{portionBasisSummary}</p>
            </div>
            {PORTION_SUMMARY.map(nutrientRow)}
          </div>
        ) : null}
      </section>

      {draft ? null : footerTarget ? createPortal(commitLane, footerTarget) : commitLane}

      {/* Collapsible Vitamins & Minerals breakdown */}
      <section className="portion-accordion portion-nutrition" aria-label="Vitamins and minerals for this portion">
        <button
          type="button"
          className="portion-accordion-head"
          aria-expanded={microsOpen}
          onClick={() => setMicrosOpen((v) => !v)}
        >
          <span>Vitamins &amp; minerals</span>
          <span className={`mike-chevron${microsOpen ? "" : " is-collapsed"}`} aria-hidden="true">⌃</span>
        </button>
        {microsOpen ? (
          <div className="portion-accordion-body">
            {PORTION_MICROS.map(nutrientRow)}
            {extraReported.length > 0 ? (
              <>
                {showAllMicros ? extraReported.map(nutrientRow) : null}
                <button
                  type="button"
                  className="text-link portion-micros-toggle"
                  aria-expanded={showAllMicros}
                  data-testid="portion-micros-toggle"
                  onClick={() => setShowAllMicros((v) => !v)}
                >
                  {showAllMicros
                    ? "Show fewer micronutrients"
                    : `Show all reported micronutrients (${extraReported.length} more)`}
                </button>
              </>
            ) : null}
            <p className="card-body muted-note">Amounts are rounded for display. Values that are not reported stay unknown.</p>
          </div>
        ) : null}
      </section>

      {existing && !draft ? (
        <>
          <dialog ref={discardDialog} className="mike-confirm-dialog" role="alertdialog" aria-labelledby={discardTitle}>
            <h2 id={discardTitle}>Discard your changes?</h2>
            <p>Your diary will keep the saved portion and meal.</p>
            <form method="dialog" className="mike-confirm-dialog-actions">
              <button type="submit" className="mike-button">Keep editing</button>
              <button type="button" className="mike-button mike-button-quiet" onClick={closePortion}>Discard changes</button>
            </form>
          </dialog>
          <ConfirmRemoveDialog
            open={removeOpen}
            title="Remove this entry?"
            description={`${food.name} · ${Number.isFinite(grams) ? portionGrams : "amount needed"} · ${labelMeal(meal)} · ${formatShort(date)}`}
            testId="portion-remove-confirm"
            keepTestId="portion-remove-keep"
            removeTestId="portion-remove-confirm-delete"
            onKeep={() => setRemoveOpen(false)}
            onRemove={() => {
              setRemoveOpen(false);
              dispatch({ type: "removeEntry", entryId: existing.id });
            }}
          />
        </>
      ) : null}
      {draft ? (
        <p className="micro-note">This food joins the meal you are building. Nothing is logged until you save it.</p>
      ) : (
        <p className="micro-note">Editing an entry? Save changes updates this day only.</p>
      )}

      <DirtyExitDialog
        open={exitOpen}
        title="Leave this portion?"
        description={`${food.name} · ${Number.isFinite(grams) ? portionGrams : "amount needed"} · ${labelMeal(meal)} · ${formatShort(date)}`}
        error={state.foodLogDraftError}
        testId="foodlog-portion-exit"
        onKeepEditing={() => {
          setExitOpen(false);
          requestAnimationFrame(() => document.querySelector<HTMLInputElement>("[data-mike-amount-editor] input")?.focus());
        }}
        onSaveForLater={() => {
          const outcome = checkpointPortion({ amount, mode, servingLabel, grams, meal });
          if (!outcome.ok) return;
          recovery.endSession();
          setExitOpen(false);
          closePortion();
        }}
        onDiscard={() => {
          const outcome = recovery.discard(state.activeFoodLogDraftId ?? null);
          if (!outcome.ok) return;
          setExitOpen(false);
          closePortion();
        }}
      />
    </>
  );
}
