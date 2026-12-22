import { InlineReveal } from "../motion/InlineReveal";
import { useT } from "../../i18n";
import { FoodTile } from "../v7/FoodTile";
import { quickLogEnabled } from "../../lib/mikeFeatures";
import { useQuickLogGate } from "../../lib/useQuickLogGate";
import { UNAVAILABLE_MESSAGES } from "../../lib/premiumGate";
import { FirstMealQuickLog } from "./FirstMealQuickLog";
import { OnboardingBackButton } from "../onboarding/OnboardingIdentity";
import { WHEEL_FOODS } from "./foodWheelData";
import { Icon } from "../ui/Icon";
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { FirstMealApi } from "../../state/useFirstMeal";
import { SearchScreen } from "../SearchScreen";
import { CustomFoodScreen } from "../CustomFoodScreen";
import { webRoutingAvailable } from "../../lib/webRoutes";
import { PortionScreen } from "../PortionScreen";
import { SigninScreen } from "../SigninScreen";
import { useAppState } from "../../state/AppStateContext";
import { useFoodResolver } from "../../lib/foods";
import { formatShort } from "../../lib/dates";
import type { Food } from "../../data/foodTypes";
import { computeDraftNutrientTotals, type DraftRow, type DraftRowSnapshot, type ServingBasis } from "../../lib/firstMeal";
import { findUniversalUnit } from "../../lib/portionUnits";
import { deferLabel, draftFoodEnergy, mealChipLabel, mealNoun, portionLabel } from "./firstMealFormat";
import { transitionOnboarding } from "./transitionOnboarding";
import { MealStepProgress } from "./MealStepProgress";
import { MealNutrientRing } from "./MealNutrientRing";
import { mealCoverage } from "./mealCoverage";
import { trackEvent } from "../../lib/analytics";
import { cue } from "../../lib/sfx";
import { haptic } from "../../lib/haptics";
import { familyColor, familySoft, MEAL_FAMILY } from "../../lib/nutrientFamilies";
import "../../styles/food-logging-v3.css";

export interface FirstMealAddFoodProps {
  api: FirstMealApi;
  /** Leave the walkthrough (the draft stays resumable). */
  onExit: () => void;
  /** Open the change-meal chooser. */
  onChangeMeal: () => void;
  /** Discard the draft at once. */
  onDiscard: () => void;
  /** Move to the review step. */
  onReview: () => void;
  initialEditRowId?: string;
  /** First run: the meal progress drawn in this step's top row. */
  progress?: { step: number; total: number };
  /** First run: save straight from here instead of going to a review page. */
  onSave?: () => void;
}

type Mode = "list" | "search" | "portion";

/** The meal being built (design: Your lunch / Food search and portion).
 *
 *  The draft holds a BATCH: several foods, each with its own portion. The
 *  existing search and portion surfaces are reused as the draft
 *  destination, so the catalogue, the quiet search and the live nutrient
 *  panel behave exactly as they do elsewhere. */
export function FirstMealAddFood({ api, onExit, onChangeMeal, onDiscard, onReview, initialEditRowId, progress, onSave }: FirstMealAddFoodProps) {
  const t = useT();
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const initialRow = api.draft?.rows.find((row) => row.rowId === initialEditRowId);
  const [mode, setMode] = useState<Mode>(initialRow ? "portion" : "list");
  const [direction, setDirection] = useState<"forward" | "back">();
  const [query, setQuery] = useState("");
  const [quick, setQuick] = useState(false);
  // Everyone gets Quick Log during first-run setup (Fin, 2026-12-21). Outside it, including this
  // walkthrough replayed from You, Quick Log stays Premium-only and opening it asks the gate first.
  const firstRun = !!onSave;
  const gateQuickLog = useQuickLogGate();
  const [quickNotice, setQuickNotice] = useState<string | null>(null);
  const toggleQuick = () => {
    if (quick) {
      setQuick(false);
      return;
    }
    if (firstRun) {
      setQuick(true);
      return;
    }
    setQuickNotice(null);
    void gateQuickLog({ feedback: "caller" }).then(({ allowed, result }) => {
      if (allowed) setQuick(true);
      else if (!result.allowed) setQuickNotice(result.webMessage ?? UNAVAILABLE_MESSAGES.quick_log);
    });
  };
  const [selected, setSelected] = useState<Food | null>(() => initialRow ? foodForDraftRow(initialRow, getFood(initialRow.food.foodId)) : null);
  const [editingRowId, setEditingRowId] = useState<string | null>(initialRow?.rowId ?? null);
  const [signinOpen, setSigninOpen] = useState(false);
  /** The search opens straight on the barcode scanner (the "Scan" tile). */
  const [startScan, setStartScan] = useState(false);
  /** Grams a portion screen opens at. */
  const [presetGrams, setPresetGrams] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const addFoodRef = useRef<HTMLButtonElement>(null);
  const draft = api.draft;
  const panel = useRef<HTMLDivElement>(null);
  const screen = signinOpen ? "signin" : mode === "search" && state.customOpen ? "custom" : mode;
  const previousScreen = useRef(screen);

  useLayoutEffect(() => {
    if (previousScreen.current === screen) return;
    previousScreen.current = screen;
    const overlay = panel.current?.closest(".fm-overlay");
    if (overlay) overlay.scrollTop = 0;
    panel.current?.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  }, [screen]);

  const openMode = (next: Mode, prepare?: () => void, foodId = selected?.id, rowId = editingRowId) => {
    const direction = next === "list" ? "back" : "forward";
    transitionOnboarding(direction, () => {
      if (next !== "search") setStartScan(false);
      if (next !== "portion") setPresetGrams(null);
      prepare?.();
      setDirection(direction);
      setMode(next);
    }, "food", { foodId, rowId: rowId ?? undefined });
  };

  /* Removing a food row acts at once, with no question. A failed write keeps the row and says so. */
  const removeRowNow = (rowId: string) => {
    const outcome = api.removeRow(rowId);
    if (!outcome.ok) {
      setError(t("Couldn't remove the food. Try again."));
      return;
    }
    setError(null);
    window.requestAnimationFrame(() => addFoodRef.current?.focus({ preventScroll: true }));
  };

  if (!draft) {
    return null;
  }

  const meal = draft.meal;
  const family = MEAL_FAMILY[meal];
  const mealColors = {
    "--food-meal-color": familyColor(family),
    "--food-meal-soft": familySoft(family),
  } as CSSProperties;
  // One white chip for every food view (food step, search, portion): the
  // family dot, then the singular meal and the date.
  const mealChip = (
    <span className="food-v3-meal-chip" style={mealColors}>
      <span className="food-v3-meal-dot" aria-hidden="true" />
      <span className="food-v3-meal-chip-text">{mealChipLabel(meal, formatShort(draft.date))}</span>
    </span>
  );

  if (signinOpen) {
    return (
      <div ref={panel} className="fm-inner">
        {mealChip}
        <SigninScreen
          onBack={() => setSigninOpen(false)}
          onSuccess={() => setSigninOpen(false)}
          onContinueAsGuest={() => setSigninOpen(false)}
        />
      </div>
    );
  }

  if (mode === "search" && state.customOpen) {
    return (
      <div ref={panel} className="fm-inner">
        {mealChip}
        <CustomFoodScreen
          mobile={!webRoutingAvailable()}
          fromFirstMeal
          onSignIn={() => {
            dispatch({ type: "closeCustom" });
            setSigninOpen(true);
          }}
        />
      </div>
    );
  }

  if (mode === "search") {
    return (
      <div ref={panel} className="fm-inner fm-food-view fm-search-view" data-testid="fm-search" data-enter={!!direction} data-direction={direction} style={mealColors}>
        <div className="fm-top">
          <button type="button" className="fm-back" onClick={() => openMode("list")}>
            {t("Back")}
          </button>
        </div>
        {mealChip}
        <h1 className="fm-title" tabIndex={-1}>{t("What's in your {meal}?", { meal: mealNoun(meal) })}</h1>
        <SearchScreen
          startInBarcode={startScan}
          draft={{
            query,
            meal,
            onQueryChange: setQuery,
            onSelect: (food) => openMode("portion", () => {
              setSelected(food);
              setEditingRowId(null);
            }, food.id),
            onQuickAdd: (food, grams) => {
              const outcome = api.addRow({
                amount: grams,
                basis: { kind: "grams" },
                food: {
                  foodId: food.id,
                  name: food.name,
                  qualifier: food.qualifier,
                  per100g: { ...food.per100g },
                },
              });
              setError(outcome.error);
              if (outcome.ok) {
                openMode("list", () => {
                  setSelected(null);
                  setEditingRowId(null);
                }, food.id);
              }
            },
            onCreateCustom: (customDraft) => {
              dispatch({ type: "openCustom", draft: customDraft });
            },
          }}
        />
      </div>
    );
  }

  if (mode === "portion" && selected) {
    const editingRow = draft.rows.find((row) => row.rowId === editingRowId);
    return (
      <div ref={panel} className="fm-inner fm-food-view" data-testid="fm-portion" style={mealColors} data-enter={!!direction} data-direction={direction}>
        <div className="fm-top food-v3-portion-top">
          <button type="button" className="fm-back" onClick={() => openMode("list")}>
            {t("Back")}
          </button>
          {mealChip}
        </div>
        {error ? <p className="fm-error" role="alert">{error}</p> : null}
        <PortionScreen
          draft={{
            food: selected,
            meal,
            portion: editingRow,
            ...(presetGrams != null && !editingRow ? { presetGrams } : {}),
            onDone: (row: { amount: number; basis: ServingBasis; food: DraftRowSnapshot }) => {
              const outcome = editingRowId ? api.updateRow(editingRowId, row) : api.addRow(row);
              setError(outcome.error);
              if (!outcome.ok) return;
              openMode("list", () => {
                setSelected(null);
                setEditingRowId(null);
              });
            },
          }}
        />
      </div>
    );
  }

  const rows = draft.rows;
  const empty = rows.length === 0;
  const coverage = !empty && onSave ? mealCoverage(computeDraftNutrientTotals(draft).totals) : null;

  return (
    <>
    <div ref={panel} className={`fm-inner fm-food-view${empty ? " food-v3-empty" : ""}`} data-meal={meal} style={mealColors} data-testid="fm-add-food" data-enter={!!direction} data-direction={direction}>
      <div className="fm-top" data-onb-header>
        {onSave ? (
          <OnboardingBackButton onClick={() => transitionOnboarding("back", () => {
            const outcome = api.begin();
            if (!outcome.ok) setError(outcome.error);
          }, "journey", { lift: true })} />
        ) : (
          <button type="button" className="fm-back fm-defer-exit" data-testid="fm-close" onClick={onExit}>
            {deferLabel(!!draft)}
          </button>
        )}
        {progress ? <MealStepProgress step={progress.step} total={progress.total} label={empty ? t("Add your foods") : t("Review")} /> : null}
      </div>
      <header className="fm-food-head">
        {mealChip}
        {coverage ? (
          <MealNutrientRing shared percents={coverage.percents} size={44} animate={false} label={t("Lit {lit} of 28", { lit: coverage.lit })} />
        ) : null}
        <h1 className="fm-food-title" tabIndex={-1}>
          {rows.length === 0 ? t("What's in your {meal}?", { meal: mealNoun(meal) }) : t("Your {meal}", { meal: mealNoun(meal) })}
        </h1>
      </header>

      {error ? <p className="fm-error" role="alert">{error}</p> : null}
      {rows.length === 0 ? (
        <>
          {/* Logging comes first: a search field is the main way in. */}
          <button
            ref={addFoodRef}
            type="button"
            className="fm-search-pill"
            data-testid="fm-add-another-food"
            onClick={() => {
              haptic("light");
              cue("advance", { haptics: false });
              trackEvent("onboarding_add_method_tapped", { method: "search", meal_slot: meal });
              openMode("search");
            }}
          >
            <Icon name="search" size={20} />
            <span className="fm-search-pill-text">{t("Search for a food")}</span>
            <span className="fm-search-pill-go" aria-hidden="true">
              <Icon name="arrow" size={20} />
            </span>
          </button>

          <div className="food-v3-methods" data-testid="fm-add-methods">
            <button
              type="button"
              className="food-v3-method food-v3-method-barcode"
              data-testid="fm-scan-barcode"
              onClick={() => {
                haptic("light");
                cue("tap", { haptics: false });
                trackEvent("onboarding_add_method_tapped", { method: "barcode", meal_slot: meal });
                openMode("search", () => setStartScan(true));
              }}
            >
              <span className="food-v3-method-icon" aria-hidden="true">
                <Icon name="barcode" size={20} />
              </span>
              <span>
                <span className="food-v3-method-title">{t("Scan barcode")}</span>
                <span className="food-v3-method-sub">{t("Anything in a package")}</span>
              </span>
            </button>
            {quickLogEnabled() && <button type="button" className="food-v3-method fm-quick-trigger"
              data-testid="fm-quick-log" aria-expanded={quick} onClick={toggleQuick}>
              <span className="food-v3-method-icon"><Icon name="quickLog" size={20} /></span>
              <span>
                <span className="food-v3-method-title">{t("Try Quick Log?")}</span>
                <span className="food-v3-method-sub">{t("Type or say what you ate")}</span>
              </span>
              <Icon name="chevronDown" size={16} />
            </button>}
          </div>
          {quickNotice ? <p role="status" className="fm-quick-notice" data-testid="fm-quick-log-notice">{quickNotice}</p> : null}
          <InlineReveal>
            {quick && <FirstMealQuickLog api={api} onAdded={() => setQuick(false)} />}
          </InlineReveal>
          {onSave && <InlineReveal>
            {!quick && <section className="fm-starters" aria-label={t("Common foods")}>
              <h2>{t("Start with one food")}</h2>
              <div>{WHEEL_FOODS.slice(0, 4).map(({ foodId, name }, index) => {
                const food = getFood(foodId);
                if (!food) return null;
                return <button type="button" key={foodId} style={{ "--tile": index } as CSSProperties} onClick={() => openMode("portion", () => {
                  setSelected(food);
                  setEditingRowId(null);
                }, foodId)}>
                  <FoodTile name={name} id={foodId} size={58} radius={17} /><span className="fm-starter-label">{name}</span>
                </button>;
              })}</div>
            </section>}
          </InlineReveal>}
        </>
      ) : null}

      {rows.length > 0 ? (
        <div className="fm-food-list fm-reveal">
          {rows.map((row) => (
            <div key={row.rowId}>
              <div className="fm-row" data-testid="fm-draft-row" data-row-id={row.rowId}>
                <FoodTile name={row.food.name} id={row.food.foodId} size={40} radius={12} />
                <span className="fm-row-text">
                  <span className="fm-row-title">{row.food.name}</span>
                  <span className="fm-row-sub">
                    <span>{portionLabel(row.amount, row.basis)}</span> · {draftFoodEnergy(row)}
                  </span>
                </span>
                <button
                  type="button"
                  className="mike-row-action"
                  aria-label={t("Edit {name}", { name: row.food.name })}
                  onClick={() => openMode("portion", () => {
                    setSelected(foodForDraftRow(row, getFood(row.food.foodId)));
                    setEditingRowId(row.rowId);
                  }, row.food.foodId, row.rowId)}
                >
                  {t("Edit")}
                </button>
                <button
                  type="button"
                  className="mike-row-action"
                  aria-label={t("Remove {name}", { name: row.food.name })}
                  data-testid="fm-remove-row"
                  onClick={() => removeRowNow(row.rowId)}
                >
                  {t("Remove")}
                </button>
              </div>
              <hr className="mike-rule" />
            </div>
          ))}
        </div>
      ) : null}

      {rows.length > 0 ? (
      <div className="fm-actions">
        {rows.length > 0 ? (
          <button
            ref={addFoodRef}
            type="button"
            className="mike-button mike-button-full mike-button-quiet"
            data-testid="fm-add-another-food"
            onClick={() => openMode("search")}
          >
            {t("Add another food")}
          </button>
        ) : null}
        {onSave ? (
          <button
            type="button"
            className="mike-button mike-button-full"
            data-testid="fm-save-meal"
            data-onb-cta
            disabled={rows.length === 0}
            onClick={onSave}
          >
            {t("Save {meal}", { meal: mealNoun(meal) })}
          </button>
        ) : (
          <button
            type="button"
            className="mike-button mike-button-full"
            data-testid="fm-review-meal"
            disabled={rows.length === 0}
            onClick={onReview}
          >
            {t("Review meal")}
          </button>
        )}
      </div>
      ) : null}

      <div className={`fm-resume-actions${rows.length === 0 ? " fm-resume-actions-quiet" : ""}`}>
        <button
          type="button"
          className="fm-resume-action"
          data-testid="fm-change-meal"
          onClick={onChangeMeal}
        >
          {rows.length === 0
            ? meal === "snacks"
              ? t("Not a snack? Change meal")
              : t("Not {meal}? Change meal", { meal: mealNoun(meal) })
            : t("Change meal")}
        </button>
        {rows.length > 0 ? (
          <button type="button" className="fm-resume-action fm-resume-action-danger" data-testid="fm-discard" onClick={onDiscard}>
            {t("Discard draft")}
          </button>
        ) : null}
      </div>

    </div>


    </>
  );
}

function foodForDraftRow(row: DraftRow, catalogFood?: Food): Food {
  const { food, basis } = row;
  const servings = catalogFood?.servings ?? [];
  const shouldInjectBasis = basis.kind === "serving" && !findUniversalUnit(basis.label);
  return {
    id: food.foodId,
    name: food.name,
    qualifier: food.qualifier,
    source: catalogFood?.source ?? (food.foodId.startsWith("custom-") ? "label" : "usda"),
    per100g: food.per100g,
    servings: shouldInjectBasis ? [basis, ...servings.filter((serving) => serving.label !== basis.label)] : servings,
  };
}
