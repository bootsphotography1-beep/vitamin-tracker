import { useEffect, useMemo, useRef, useState } from "react";
import { lowerInSentence, useT } from "../i18n";
import {
  cookedAmountFromGrams,
  cookedWeightInvalid,
  defaultPortion,
  parseCookedWeight,
  parsePortion,
  recipeShare,
  takeShare,
  type CookedUnit,
} from "../lib/cookedWeight";
import { displayMealName } from "../lib/mealDisplay";
import { loadCatalog, loadedCatalogFoods } from "../data/catalogAccess";
import { FOODS } from "../data/foods";
import type { Food, Serving } from "../data/foodTypes";
import { GRAMS_UNIT_VALUE, universalUnitsForFood } from "../lib/portionUnits";
import {
  gramsForLoggedAmount,
  gramsPerUnitForFood,
  loggedAmountOf,
  migrateRowUnits,
  pickerValueForUnit,
  unitForPickerValue,
} from "../lib/loggedAmount";
import type { NutrientId } from "../data/nutrients";
import { customToFood, useFoodResolver } from "../lib/foods";
import { formatNumber } from "../lib/format";
import { haptic } from "../lib/haptics";
import { useDismissOverlays } from "../lib/dismissOverlays";
import { computeTotals, scaleFood } from "../lib/nutrition";
import { filterFoods } from "../lib/search";
import type { CustomFood, CustomRecipe, CustomRecipeIngredient, DiaryEntry } from "../lib/storage";
import type { MealId } from "../lib/diaryMeals";
import { labelMeal, useAppState } from "../state/AppStateContext";
import { useSearchSubmit } from "./search/useSearchSubmit";
import { CompactMacros } from "./CompactMacroLine";
import { countMicrosAtTarget } from "./diaryNutrientPreviewModel";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { WhenControl } from "./v7/WhenControl";
import { whenTimestamp, type LogWhen } from "../lib/logWhen";
import { Icon } from "./ui/Icon";
import { InputField } from "./ui/InputField";
import { MikeSelect } from "./ui/MikeSelect";
import "../styles/cooked-weight.css";
import { useExitGhost } from "./motion/exitGhost";

export interface CustomMealSheetProps {
  open: boolean;
  meal: MealId;
  date: string;
  initialTime?: string;
  editingQuick?: { entry: DiaryEntry; food: CustomFood } | null;
  initialStep?: BuilderStep;
  initialQuickName?: string;
  onClose: () => void;
}

type BuilderStep = "choose" | "ingredients" | "quick";

/** A serving label that is only a gram amount ("100 g", "28g"): logged as grams, not as a one-of-a-label serving. */
function isGramServingLabel(label: string): boolean {
  return /^\d*\.?\d*\s*(?:g|grams?)\.?$/i.test(label.trim());
}

/** The ingredient's amount and unit for the editor. Unlike loggedAmountOf it keeps a cleared (0) amount in its unit. */
function editableAmountOf(ing: CustomRecipeIngredient): { amount: number; unit: string } {
  if (typeof ing.amount === "number" && Number.isFinite(ing.amount) && ing.amount >= 0 && ing.unit?.trim()) {
    return { amount: ing.amount, unit: ing.unit.trim() };
  }
  return loggedAmountOf(ing);
}

/** A new ingredient starts at one of the food's first serving (its own label), or 100 g. */
export function defaultIngredient(food: Food): CustomRecipeIngredient {
  const first = food.servings[0];
  if (first && first.grams > 0 && first.label.trim() && !isGramServingLabel(first.label)) {
    return { foodId: food.id, name: food.name, grams: first.grams, amount: 1, unit: first.label };
  }
  const grams = first && first.grams > 0 ? first.grams : 100;
  return { foodId: food.id, name: food.name, grams, amount: grams, unit: "g" };
}

/** Units an ingredient can be entered in: grams, the universal units, and the food's own servings. */
function unitOptionsFor(foodServings: readonly Serving[], current: string): Array<{ value: string; label: string }> {
  const options = [
    { value: GRAMS_UNIT_VALUE, label: "g" },
    ...universalUnitsForFood(foodServings).map((u) => ({ value: u.id, label: u.shortLabel })),
    ...foodServings.filter((s) => s.label.trim() && !isGramServingLabel(s.label)).map((s) => ({ value: s.label, label: s.label })),
  ];
  const own = pickerValueForUnit(current);
  return options.some((o) => o.value === own) ? options : [...options, { value: own, label: current }];
}

function parseNonNeg(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

/** Custom meal sheet offering two fast paths for any meal slot:
 *  - Step 2A: Combine multiple ingredients (with optional recipe saving)
 *  - Step 2B: Quick P/C/F macro log (also reopened when tapping a Quick row) */
/** Typed servings: a number above 0 (decimals allowed, "1,5" reads as 1.5), at most 100; anything else is null. */
export function parseServings(raw: string): number | null {
  const value = Number(raw.trim().replace(",", "."));
  if (!raw.trim() || !Number.isFinite(value) || value <= 0 || value > 100) return null;
  return Math.round(value * 100) / 100;
}

export function CustomMealSheet({
  open,
  meal,
  date,
  initialTime = "",
  editingQuick = null,
  initialStep = "choose",
  initialQuickName = "",
  onClose,
}: CustomMealSheetProps) {
  const t = useT();
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const [step, setStep] = useState<BuilderStep>("choose");
  const [when, setWhen] = useState<LogWhen>({ meal, date, time: initialTime });

  // Step 2A (Ingredients) state
  const [mealName, setMealName] = useState("");
  const [ingredients, setIngredients] = useState<CustomRecipeIngredient[]>([]);
  const [servings, setServings] = useState(1);
  /** Servings as typed; `servings` keeps the last usable number while the field is mid-edit. */
  const [servingsText, setServingsText] = useState("1");
  /** Optional weight of the finished meal: as typed, and the last usable number (null = servings maths). */
  const [cookedText, setCookedText] = useState("");
  const [cookedAmount, setCookedAmount] = useState<number | null>(null);
  const [cookedUnit, setCookedUnit] = useState<CookedUnit>("g");
  /** The person's own portion of that weight; null follows cooked weight / servings. */
  const [portion, setPortion] = useState<number | null>(null);
  const [portionText, setPortionText] = useState<string | null>(null);
  /** The saved meal that was tapped, so saving it again under its name updates it. */
  const appliedRecipe = useRef<CustomRecipe | null>(null);
  const shownPortion = useRef("");
  const [saveRecipe, setSaveRecipe] = useState(false);
  const [pickingIngredient, setPickingIngredient] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [catalogFoods, setCatalogFoods] = useState(loadedCatalogFoods);

  // Step 2B (Quick P/C/F) state
  const [quickName, setQuickName] = useState("");
  const [proteinText, setProteinText] = useState("");
  const [carbsText, setCarbsText] = useState("");
  const [fatText, setFatText] = useState("");
  const [calorieOverride, setCalorieOverride] = useState<string | null>(null);
  const [quickError, setQuickError] = useState<string | null>(null);

  useEffect(() => {
    if (open) setWhen({ meal, date, time: initialTime });
  }, [open, meal, date, initialTime]);

  useEffect(() => {
    if (!open) return;
    if (editingQuick) {
      const { food } = editingQuick;
      const p = food.perServing.protein;
      const c = food.perServing.carbohydrates;
      const f = food.perServing.totalFat;
      const e = food.perServing.energy;
      setStep("quick");
      setQuickName(food.name);
      setProteinText(p != null ? String(p) : "");
      setCarbsText(c != null ? String(c) : "");
      setFatText(f != null ? String(f) : "");
      const computedAuto = p != null || c != null || f != null
        ? Math.round((p ?? 0) * 4 + (c ?? 0) * 4 + (f ?? 0) * 9)
        : null;
      if (e != null && e !== computedAuto) {
        setCalorieOverride(String(e));
      } else {
        setCalorieOverride(null);
      }
      setQuickError(null);
      return;
    }

    setStep(initialStep);
    setMealName("");
    setIngredients([]);
    setServings(1);
    setServingsText("1");
    setCookedText("");
    setCookedAmount(null);
    setCookedUnit("g");
    setPortion(null);
    setPortionText(null);
    appliedRecipe.current = null;
    setSaveRecipe(false);
    setPickingIngredient(false);
    setSearchQuery("");
    setQuickName(initialStep === "quick" ? initialQuickName : "");
    setProteinText("");
    setCarbsText("");
    setFatText("");
    setCalorieOverride(null);
    setQuickError(null);
  }, [open, editingQuick, meal, date, initialStep, initialQuickName]);

  useEffect(() => {
    if (!open || !pickingIngredient || catalogFoods) return;
    let active = true;
    void loadCatalog()
      .then((loaded) => {
        if (active) setCatalogFoods(loaded);
      })
      .catch(() => {
        // Keep base curated + custom foods if catalog fetch fails.
      });
    return () => {
      active = false;
    };
  }, [open, pickingIngredient, catalogFoods]);

  useDismissOverlays(open, onClose);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const searchableFoods = useMemo<Food[]>(() => {
    const custom = state.customFoods.filter((c) => !c.quickMacro && !c.archived).map(customToFood);
    return [...custom, ...(catalogFoods ?? FOODS)];
  }, [state.customFoods, catalogFoods]);

  const searchMatches = useMemo(
    () => filterFoods(searchableFoods, searchQuery, "all"),
    [searchableFoods, searchQuery],
  );
  const search = useSearchSubmit({ query: searchQuery, preview: 12, total: () => searchMatches.length });
  const searchResults = searchMatches.slice(0, search.limit);

  const { profile } = useNutritionProfile();
  // A typed portion wins while it fits the cooked weight; otherwise the meal splits by servings.
  const ownPortion = cookedAmount !== null && portion !== null ? parsePortion(String(portion), cookedAmount) : null;
  const share = recipeShare(servings, cookedAmount, ownPortion);
  // Totals for ingredients per 1 serving
  const perServingSummary = useMemo(() => {
    if (ingredients.length === 0) {
      return { kcal: null as number | null, per100g: {} as Partial<Record<NutrientId, number | null>>, micros: 0 };
    }
    const scaledLikes = ingredients.map((ing, i) => ({
      id: `ing-${i}`,
      date,
      foodId: ing.foodId,
      grams: takeShare(ing.grams, share),
      name: ing.name,
      meal,
      addedAt: 0,
    }));
    const computed = computeTotals(scaledLikes, getFood);
    const per100g: Partial<Record<NutrientId, number | null>> = {
      protein: computed.totals.protein.sum,
      carbohydrates: computed.totals.carbohydrates.sum,
      totalFat: computed.totals.totalFat.sum,
    };
    const coveredMicros = countMicrosAtTarget(computed.totals, profile);
    return {
      kcal: computed.totals.energy.sum,
      per100g,
      micros: coveredMicros,
    };
  }, [ingredients, share.eaten, share.whole, date, meal, getFood, profile]);

  const parsedP = parseNonNeg(proteinText);
  const parsedC = parseNonNeg(carbsText);
  const parsedF = parseNonNeg(fatText);
  const hasAnyMacro = parsedP != null || parsedC != null || parsedF != null;
  const autoKcal = hasAnyMacro
    ? Math.round((parsedP ?? 0) * 4 + (parsedC ?? 0) * 4 + (parsedF ?? 0) * 9)
    : null;
  const displayedCalorieValue = calorieOverride !== null ? calorieOverride : (autoKcal != null ? String(autoKcal) : "");
  const isAutoCalories = calorieOverride === null;

  // React removes this overlay in one commit; a copy plays the exit (motion/exitGhost.ts).
  const exitRef = useExitGhost<HTMLDivElement>("sheet", { panel: ".mike-add-sheet" });

  if (!open) return null;

  // Kept while the row folds away, so it never fades out empty.
  if (cookedAmount !== null) shownPortion.current = portionText ?? String(ownPortion ?? defaultPortion(cookedAmount, servings));

  const typeCookedWeight = (raw: string) => {
    setCookedText(raw);
    const typed = parseCookedWeight(raw, cookedUnit);
    if (typed) setCookedAmount(typed.amount);
    else if (!raw.trim()) {
      setCookedAmount(null);
      setPortion(null);
      setPortionText(null);
    }
  };

  const addIngredient = (food: Food) => {
    setIngredients((prev) => [...prev, defaultIngredient(food)]);
    setPickingIngredient(false);
    setSearchQuery("");
  };

  /** A typed amount: the unit stays as chosen, grams (the nutrition basis) follow from amount x grams per unit. */
  const updateIngredientAmount = (idx: number, raw: string) => {
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return;
    setIngredients((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const logged = editableAmountOf(item);
        const grams = gramsForLoggedAmount({ amount: n, unit: logged.unit }, servingsOf(item.foodId));
        return { ...item, amount: n, unit: logged.unit, grams: grams ?? item.grams };
      }),
    );
  };

  /** Switching the unit keeps the same quantity of food (grams unchanged) and re-expresses it in the new unit. */
  const updateIngredientUnit = (idx: number, pickerValue: string) => {
    const unit = unitForPickerValue(pickerValue);
    setIngredients((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const perUnit = gramsPerUnitForFood(unit, servingsOf(item.foodId));
        if (perUnit == null) return item;
        const amount = Math.round((item.grams / perUnit) * 1000) / 1000;
        return { ...item, amount, unit };
      }),
    );
  };

  const servingsOf = (foodId: string): readonly Serving[] => getFood(foodId)?.servings ?? [];

  const applySavedRecipe = (recipe: CustomRecipe) => {
    setMealName(recipe.name);
    setServings(recipe.servings);
    setServingsText(String(recipe.servings));
    setIngredients(recipe.ingredients.map(migrateRowUnits));
    const unit = recipe.cookedUnit ?? "g";
    const amount = recipe.cookedGrams ? cookedAmountFromGrams(recipe.cookedGrams, unit) : null;
    setCookedUnit(unit);
    setCookedAmount(amount);
    setCookedText(amount === null ? "" : String(amount));
    setPortion(null);
    setPortionText(null);
    appliedRecipe.current = recipe;
  };

  const handleLogIngredients = () => {
    const validIngredients = ingredients.filter((ing) => ing.grams > 0);
    if (validIngredients.length === 0) return;
    haptic("light");
    const now = whenTimestamp(when.date, when.time);
    if (saveRecipe) {
      const name = mealName.trim() || t("Custom {meal}", { meal: lowerInSentence(displayMealName(labelMeal(when.meal))) });
      // Saving a tapped saved meal under the same name is an edit of it, not a second copy.
      const edited = state.customRecipes.find((r) => r.id === appliedRecipe.current?.id && r.name === name);
      const cooked = cookedAmount === null ? null : parseCookedWeight(String(cookedAmount), cookedUnit);
      dispatch({
        type: "saveCustomRecipe",
        recipe: {
          id: edited?.id ?? `recipe-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          name,
          servings,
          ingredients: validIngredients,
          ...(cooked ? { cookedGrams: cooked.grams, cookedUnit } : {}),
          createdAt: edited?.createdAt ?? now,
        },
      });
    }
    const entries: DiaryEntry[] = validIngredients.map((ing, idx) => ({
      id: `entry-${now.toString(36)}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
      date: when.date,
      foodId: ing.foodId,
      grams: Math.max(0.1, Math.round(takeShare(ing.grams, share) * 10) / 10),
      // The same share of the typed amount, in the unit the ingredient was entered in.
      amount: Math.max(0.001, Math.round(takeShare(loggedAmountOf(ing).amount, share) * 1000) / 1000),
      unit: loggedAmountOf(ing).unit,
      name: ing.name,
      meal: when.meal,
      addedAt: now + idx,
    }));
    dispatch({
      type: "saveEntries",
      entries,
      land: true,
    });
    onClose();
  };

  const handleLogQuick = () => {
    const parsedCal = calorieOverride !== null ? parseNonNeg(calorieOverride) : autoKcal;
    if (!hasAnyMacro && parsedCal == null) {
      setQuickError(t("Enter protein, carbs, fat, or calories."));
      return;
    }
    haptic("light");
    const label = quickName.trim() || t("Custom {meal}", { meal: lowerInSentence(displayMealName(labelMeal(when.meal))) });
    const perServing: CustomFood["perServing"] = {
      energy: parsedCal,
      protein: parsedP,
      carbohydrates: parsedC,
      totalFat: parsedF,
    };

    if (editingQuick) {
      const updatedFood: CustomFood = {
        ...editingQuick.food,
        name: label,
        quickMacro: true,
        servingGrams: 100,
        servingLabel: "1 serving",
        perServing,
      };
      dispatch({
        type: "updateCustomFood",
        food: updatedFood,
        entryId: editingQuick.entry.id,
        entryName: label,
      });
      onClose();
      return;
    }

    const now = whenTimestamp(when.date, when.time);
    const foodId = `quick-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const food: CustomFood = {
      id: foodId,
      name: label,
      servingGrams: 100,
      servingLabel: "1 serving",
      quickMacro: true,
      perServing,
      createdAt: now,
    };
    const entry: DiaryEntry = {
      id: `entry-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      date: when.date,
      foodId,
      grams: 100,
      amount: 1,
      unit: "serving",
      name: label,
      meal: when.meal,
      addedAt: now,
    };
    dispatch({
      type: "saveQuickMacroEntry",
      food,
      entry,
      land: true,
    });
    onClose();
  };

  const mealLabel = displayMealName(labelMeal(step === "choose" ? meal : when.meal));

  return (
    <div
      ref={exitRef}
      className="mike-add-sheet-backdrop is-open"
      role="presentation"
      data-testid="custom-meal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="mike-add-sheet mike-custom-meal-sheet is-entering"
        role="dialog"
        aria-modal="true"
        aria-label={t("Add custom meal to {meal}", { meal: mealLabel })}
        data-testid="custom-meal-sheet"
      >
        <div className="mike-add-sheet-grab-bar" aria-hidden="true" />
        <div className="mike-sheet-head">
          {step !== "choose" && !editingQuick ? (
            <button
              type="button"
              className="mike-sheet-back"
              onClick={() => setStep("choose")}
            >
              {t("Back")}
            </button>
          ) : null}
          <h2 className="mike-sheet-title">
            {editingQuick
              ? t("Edit custom meal")
              : step === "choose"
                ? t("Add custom meal to {meal}", { meal: mealLabel })
                : step === "ingredients"
                  ? t("Build meal from ingredients")
                  : t("Custom meal")}
          </h2>
          <button type="button" className="mike-close-btn" aria-label={t("Close")} onClick={onClose}>
            <Icon name="close" size={20} />
          </button>
        </div>

        {step !== "choose" && !editingQuick ? (
          <div className="mike-custom-when">
            <WhenControl testId="custom-meal-when" value={when} onChange={(next) => setWhen((current) => ({ ...current, ...next }))} />
          </div>
        ) : null}

        {step === "choose" ? (
          <div className="mike-add-sheet-body mike-custom-choice-body">
            <button
              type="button"
              className="mike-choice-card"
              data-testid="custom-meal-choose-ingredients"
              onClick={() => setStep("ingredients")}
            >
              <span className="mike-choice-icon" aria-hidden="true">
                <Icon name="leaf" size={20} />
              </span>
              <span className="mike-choice-copy">
                <strong>{t("Add all ingredients")}</strong>
                <span>{t("Search and combine foods into one meal. Save it for next time if you like.")}</span>
              </span>
            </button>
            <button
              type="button"
              className="mike-choice-card"
              data-testid="custom-meal-choose-quick"
              onClick={() => setStep("quick")}
            >
              <span className="mike-choice-icon" aria-hidden="true">
                <Icon name="target" size={20} />
              </span>
              <span className="mike-choice-copy">
                <strong>{t("Just enter protein, carbs & fat")}</strong>
                <span>{t("Enter the numbers when you already know them.")}</span>
              </span>
            </button>
          </div>
        ) : step === "ingredients" ? (
          <>
            <div className="mike-add-sheet-scroll mike-custom-scroll">
              {state.customRecipes.length > 0 ? (
                <div className="mike-saved-recipes">
                  <p className="mike-copy-day-label">{t("Saved meals")}</p>
                  <div className="mike-saved-recipe-chips">
                    {state.customRecipes.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        className="mike-recipe-chip"
                        onClick={() => applySavedRecipe(r)}
                      >
                        {r.name}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              <InputField
                label={t("Meal name")}
                placeholder={t("e.g. Oats & berries bowl")}
                value={mealName}
                onChange={(e) => setMealName(e.target.value)}
              />

              <div className="mike-ing-list">
                {ingredients.map((ing, idx) => {
                  const food = getFood(ing.foodId);
                  const kcal = food ? scaleFood(food, ing.grams).energy : null;
                  const logged = editableAmountOf(ing);
                  return (
                    <div key={`${ing.foodId}-${idx}`} className="mike-ing-row">
                      <span className="mike-ing-name">{ing.name}</span>
                      <div className="mike-ing-controls">
                        <input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          step="any"
                          className="mike-ing-grams"
                          aria-label={t("Amount of {name}", { name: ing.name })}
                          value={logged.amount}
                          onChange={(e) => updateIngredientAmount(idx, e.target.value)}
                        />
                        <select
                          className="mike-ing-unit-select"
                          aria-label={t("Unit for {name}", { name: ing.name })}
                          value={pickerValueForUnit(logged.unit)}
                          onChange={(e) => updateIngredientUnit(idx, e.target.value)}
                        >
                          {unitOptionsFor(food?.servings ?? [], logged.unit).map((opt) => (
                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                          ))}
                        </select>
                        <span className="mike-ing-kcal">
                          {kcal != null ? `${formatNumber(kcal, "kcal")} kcal` : "—"}
                        </span>
                        <button
                          type="button"
                          className="mike-ing-remove"
                          aria-label={t("Remove {name}", { name: ing.name })}
                          onClick={() => setIngredients((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          <Icon name="close" size={16} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {pickingIngredient ? (
                <div className="mike-ing-picker" data-testid="custom-meal-ing-picker">
                  <input
                    type="search"
                    className="mike-ing-search"
                    placeholder={t("Search foods…")}
                    aria-label={t("Search ingredient")}
                    enterKeyHint="search"
                    value={searchQuery}
                    onKeyDown={search.onKeyDown}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                  <div className="mike-ing-results" data-all={search.submitted ? "true" : undefined}>
                    {searchResults.map((food) => (
                      <button
                        key={food.id}
                        type="button"
                        className="mike-ing-result"
                        data-testid={`ing-pick-${food.id}`}
                        onClick={() => addIngredient(food)}
                      >
                        <span>{food.name}</span>
                        <span>
                          {food.per100g.energy != null ? `${Math.round(food.per100g.energy)} kcal` : "—"}
                        </span>
                      </button>
                    ))}
                    {search.more()}
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="mike-button mike-button-quiet mike-button-full"
                  data-testid="custom-meal-add-ingredient"
                  onClick={() => setPickingIngredient(true)}
                >
                  {t("+ Add ingredient")}
                </button>
              )}

              <div className="mike-ing-totals">
                <div className="mike-ing-totals-head">
                  <strong className="mike-ing-total-kcal">
                    {perServingSummary.kcal != null ? `${formatNumber(perServingSummary.kcal, "kcal")} kcal` : "— kcal"}
                  </strong>
                  {/* Only nutrients this meal brings to their daily target; nothing when none do. */}
                  {perServingSummary.micros > 0 ? (
                    <span className="mike-ing-total-micros">
                      {servings > 1 && ownPortion === null
                        ? t("+{count} micros · per serving", { count: perServingSummary.micros })
                        : t("+{count} micros", { count: perServingSummary.micros })}
                    </span>
                  ) : null}
                </div>
                <CompactMacros per100g={perServingSummary.per100g} grams={100} />
              </div>

              <div className="mike-servings-row">
                <label className="field-label" htmlFor="custom-meal-servings-input">{t("Servings")}</label>
                <input
                  id="custom-meal-servings-input"
                  className="mike-servings-input mike-servings-aligned"
                  data-testid="custom-meal-servings"
                  inputMode="decimal"
                  autoComplete="off"
                  value={servingsText}
                  aria-invalid={servingsText.trim() !== "" && parseServings(servingsText) === null ? true : undefined}
                  onChange={(event) => {
                    setServingsText(event.target.value);
                    const typed = parseServings(event.target.value);
                    if (typed !== null) setServings(typed);
                  }}
                  onBlur={() => setServingsText(String(servings))}
                />
              </div>

              <div className="mike-cooked">
                <div className="mike-servings-row">
                  <label className="field-label" htmlFor="custom-meal-cooked">{t("Cooked weight")}</label>
                  <span className="mike-cooked-controls">
                    <input
                      id="custom-meal-cooked"
                      className="mike-servings-input"
                      data-testid="custom-meal-cooked"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder={t("Optional")}
                      value={cookedText}
                      aria-invalid={cookedWeightInvalid(cookedText, cookedUnit) ? true : undefined}
                      onChange={(event) => typeCookedWeight(event.target.value)}
                      onBlur={() => {
                        if (cookedWeightInvalid(cookedText, cookedUnit)) setCookedText(cookedAmount === null ? "" : String(cookedAmount));
                      }}
                    />
                    <MikeSelect
                      id="custom-meal-cooked-unit"
                      ariaLabel={t("Cooked weight unit")}
                      className="mike-cooked-unit"
                      compact
                      value={cookedUnit}
                      options={[{ value: "g", label: "g" }, { value: "oz", label: "oz" }]}
                      onChange={(next) => setCookedUnit(next === "oz" ? "oz" : "g")}
                    />
                  </span>
                </div>
                <div className="cooked-unfold" data-open={cookedAmount !== null ? "true" : "false"} aria-hidden={cookedAmount !== null ? undefined : true}>
                  <div>
                    <div className="mike-servings-row mike-cooked-portion">
                      <label className="field-label" htmlFor="custom-meal-portion">{t("Your portion")}</label>
                      <span className="mike-cooked-controls">
                        <input
                          id="custom-meal-portion"
                          className="mike-servings-input"
                          data-testid="custom-meal-portion"
                          inputMode="decimal"
                          autoComplete="off"
                          value={shownPortion.current}
                          aria-invalid={portionText !== null && cookedAmount !== null && parsePortion(portionText, cookedAmount) === null ? true : undefined}
                          aria-describedby="custom-meal-portion-unit"
                          onChange={(event) => {
                            setPortionText(event.target.value);
                            const typed = cookedAmount === null ? null : parsePortion(event.target.value, cookedAmount);
                            if (typed !== null) setPortion(typed);
                          }}
                          onBlur={() => setPortionText(null)}
                        />
                        <span className="mike-cooked-unit" id="custom-meal-portion-unit">{cookedUnit}</span>
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={saveRecipe}
                className="settings-row"
                data-testid="custom-meal-save-recipe"
                onClick={() => setSaveRecipe((v) => !v)}
              >
                <span className="settings-row-copy">
                  <strong>{t("Save as custom meal")}</strong>
                  <span>{t("Reuse these ingredients quickly next time")}</span>
                </span>
                <span className="settings-row-state" data-on={saveRecipe ? "true" : undefined} aria-hidden="true">
                  {saveRecipe ? t("On") : t("Off")}
                </span>
              </button>
            </div>

            <div className="mike-add-sheet-footer">
              <button
                type="button"
                className="mike-button mike-button-full"
                data-testid="custom-meal-log-ingredients"
                disabled={ingredients.filter((i) => i.grams > 0).length === 0}
                onClick={handleLogIngredients}
              >
                {t("Log to {meal}", { meal: mealLabel })}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="mike-add-sheet-scroll mike-custom-scroll">
              <InputField
                label={t("Meal name (optional)")}
                placeholder={t("Custom {meal}", { meal: lowerInSentence(mealLabel) })}
                data-testid="quick-macro-name"
                value={quickName}
                onChange={(e) => setQuickName(e.target.value)}
              />

              <div className="mike-quick-macro-grid">
                <label className="mike-quick-macro-field">
                  <span className="mike-quick-macro-label is-protein">{t("Protein g")}</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    placeholder="—"
                    data-testid="quick-macro-protein"
                    value={proteinText}
                    onChange={(e) => {
                      setQuickError(null);
                      setProteinText(e.target.value);
                    }}
                  />
                </label>
                <label className="mike-quick-macro-field">
                  <span className="mike-quick-macro-label is-carbohydrates">{t("Carbs g")}</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    placeholder="—"
                    data-testid="quick-macro-carbs"
                    value={carbsText}
                    onChange={(e) => {
                      setQuickError(null);
                      setCarbsText(e.target.value);
                    }}
                  />
                </label>
                <label className="mike-quick-macro-field">
                  <span className="mike-quick-macro-label is-total-fat">{t("Fat g")}</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    placeholder="—"
                    data-testid="quick-macro-fat"
                    value={fatText}
                    onChange={(e) => {
                      setQuickError(null);
                      setFatText(e.target.value);
                    }}
                  />
                </label>
              </div>

              <label className="mike-quick-kcal-field">
                <span className="mike-quick-kcal-label-row">
                  <span className="field-label">{t("Calories")}</span>
                  {isAutoCalories && autoKcal != null ? (
                    <span className="mike-auto-chip" data-testid="quick-macro-auto-chip">{t("auto")}</span>
                  ) : null}
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  placeholder="—"
                  data-testid="quick-macro-kcal"
                  value={displayedCalorieValue}
                  onChange={(e) => {
                    setQuickError(null);
                    const next = e.target.value;
                    setCalorieOverride(next === "" ? null : next);
                  }}
                />
              </label>

              <p className="mike-quick-honesty">{t("Vitamins and minerals stay unrecorded (—).")}</p>
              {quickError ? <p className="field-error" role="alert">{quickError}</p> : null}
            </div>

            <div className="mike-add-sheet-footer">
              <button
                type="button"
                className="mike-button mike-button-full"
                data-testid="quick-macro-submit"
                onClick={handleLogQuick}
              >
                {editingQuick ? t("Save changes") : t("Log to {meal}", { meal: mealLabel })}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
