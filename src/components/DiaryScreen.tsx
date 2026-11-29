import { useEffect, useId, useMemo, useRef, useState } from "react";
import { labelMeal, useAppState } from "../state/AppStateContext";
import { computeTotals, MEALS, scaleFood, type MealSlot } from "../lib/nutrition";
import { formatNumber } from "../lib/format";
import { sourceLineFor } from "../data/catalogAccess";
import { useFoodResolver, mealOf } from "../lib/foods";
import { DateNav } from "./DateNav";
import type { DiaryEntry } from "../lib/storage";
import { DiaryNutrientPreview } from "./DiaryNutrientPreview";
import { buildDiaryNutrientPreview, selectDiaryTargets } from "./diaryNutrientPreviewModel";
import { buildDashboardHabits, buildDashboardInsights } from "../lib/dashboardInsights";
import { DashboardInsights } from "./DashboardInsights";
import { formatWeight, loadUnitSystem } from "./nutrition-setup/units";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { activeTableLabel, usesDriTable } from "./reference/referenceState";
import { clearTabScroll } from "./AppShell";
import { ResumeCard } from "./firstmeal/ResumeCard";
import { FoodLogResumeCard } from "./FoodLogDraft";
import { TrackingStreaks } from "./TrackingStreaks";
import { DayCompletion } from "./DayCompletion";
import { FieldIcon } from "./ui/FieldIcon";
import { MealIcon } from "./ui/MealIcon";
import { SwipeableFoodRow } from "./SwipeableFoodRow";
import { formatAmountWithUnit } from "./macroTotalsModel";
import { DiaryLogButton, LastAdditionRecovery, SavedMealUndo } from "./StickyActions";
import { useMikeCustomizationOptional } from "../state/MikeCustomizationContext";
import { GemIcon } from "./MikeWardrobeScreen";
import "../styles/mike-phase2-navigation.css";

/** The diary starts with the swipeable total-logged nutrient summary and
 *  collapsible meal groups with live macro subtotals beneath it. */
export function DiaryScreen() {
  const { state, dispatch } = useAppState();
  const customization = useMikeCustomizationOptional();
  const getFood = useFoodResolver(state.customFoods);
  const { profile } = useNutritionProfile();
  const date = state.selectedDate;
  const entries = useMemo(() => state.diary.filter((entry) => entry.date === date), [state.diary, date]);
  const totals = useMemo(() => computeTotals(entries, getFood), [entries, getFood]);
  const preview = useMemo(() => buildDiaryNutrientPreview(totals.totals, profile), [totals, profile]);
  const habits = buildDashboardHabits(state.diary, new Date());
  const insights = useMemo(() => buildDashboardInsights(state.diary, getFood, date), [state.diary, getFood, date]);
  const units = loadUnitSystem();
  const weightText = profile.weightKg != null ? formatWeight(profile.weightKg, units) : "Add weight";
  const targets = selectDiaryTargets(profile);
  const receipt = state.firstMeal?.receipt;
  const savedMeal = receipt && !receipt.undone && receipt.date === date
    ? entries.find((entry) => receipt.entryIds.includes(entry.id))?.meal
    : null;

  const viewMeal = (meal: MealSlot) => {
    const heading = document.getElementById(`diary-meal-${meal}`);
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "start" });
  };

  return (
    <div className="mike-diary-stack">
      <div className="mike-diary-head">
        <h1 className="mike-page-title" tabIndex={-1}>Diary</h1>
        <DateNav />
      </div>
      <TrackingStreaks
        headerAction={customization ? (
          <button
            type="button"
            className="mike-diary-gems"
            data-testid="diary-gem-pill"
            aria-label={`${customization.state.gems} gems. Open Mike’s Wardrobe`}
            onClick={() => dispatch({ type: "navigate", view: "preferences", openWardrobe: true })}
          >
            <GemIcon />
            {customization.state.gems}
          </button>
        ) : undefined}
      />
      <DiaryLogButton />
      <FoodLogResumeCard />
      <ResumeCard />

      {/* Swipeable total-logged nutrient console (Macros + Highlighted Micros). */}
      <DiaryNutrientPreview
        model={preview}
        totals={totals.totals}
        targets={targets}
        hasEntries={entries.length > 0}
        referenceLabel={activeTableLabel(profile)}
        usesDri={usesDriTable(profile)}
        habits={habits}
        selectedDate={date}
        onHabitSelect={(d) => dispatch({ type: "setDate", date: d })}
        onSeeAll={() => {
          clearTabScroll("nutrients");
          dispatch({ type: "navigate", view: "nutrients" });
        }}
      />

      <DashboardInsights
        model={insights}
        targetKcal={targets.energy}
        weightText={weightText}
        onNavigateNutrients={() => { clearTabScroll("nutrients"); dispatch({ type: "navigate", view: "nutrients" }); }}
        onNavigatePreferences={() => dispatch({ type: "navigate", view: "preferences" })}
      />

      <div className="mike-quick-search" data-testid="dashboard-quick-search">
        <button type="button" className="mike-quick-search-main" onClick={() => dispatch({ type: "openSearch" })}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <span>Search for a food</span>
        </button>
        <button type="button" className="mike-quick-search-scan" aria-label="Scan barcode" onClick={() => dispatch({ type: "openSearch", autoScan: true })}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 5v14M6 5v14M9 5v14M12 5v14M15 5v14M18 5v14M21 5v14" />
          </svg>
        </button>
      </div>

      {savedMeal ? (
        <div className="diary-saved-actions">
          <button type="button" className="text-link diary-meal-jump" onClick={() => viewMeal(savedMeal)}>
            View logged {labelMeal(savedMeal).toLowerCase()}
            <span aria-hidden="true">↓</span>
          </button>
          <SavedMealUndo />
        </div>
      ) : null}

      <div className="diary-meals-heading">
        <h2>Meals</h2>
        <p className="mike-note" data-testid="diary-count">
          {entries.length === 0 ? "No entries yet" : `${entries.length} food${entries.length === 1 ? "" : "s"} logged`}
        </p>
      </div>

      <div className="diary-meals">
        {MEALS.map((m) => (
          <MealGroup key={m.id} meal={m.id} label={m.label} entries={mealOf(entries, m.id)} />
        ))}
      </div>

      {/* Inline recovery stays below Meals so Daily Nutrients flows directly into
          collapsible meal groups without a "Last addition" banner cluttering the top. */}
      <LastAdditionRecovery />

      <DayCompletion entries={entries} energy={totals.totals.energy} />
      {entries.length === 0 ? <EmptyState /> : null}
    </div>
  );
}

export function EmptyState() {
  return (
    <section className="card empty-card">
      <span className="leaf-icon" aria-hidden="true" />
      <p className="heading">Log your first meal to get started.</p>
    </section>
  );
}

export function MealGroup({ meal, label, entries }: { meal: MealSlot; label: string; entries: DiaryEntry[] }) {
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const isEmpty = entries.length === 0;
  const [collapsed, setCollapsed] = useState(isEmpty);
  const prevEmpty = useRef(isEmpty);
  useEffect(() => {
    // Auto-expand smoothly when the first food is logged into an empty meal;
    // collapse cleanly when the last food is removed.
    if (prevEmpty.current && !isEmpty) setCollapsed(false);
    else if (!prevEmpty.current && isEmpty) setCollapsed(true);
    prevEmpty.current = isEmpty;
  }, [isEmpty]);

  const subtotalText = useMemo(() => {
    if (entries.length === 0) return null;
    const t = computeTotals(entries, getFood).totals;
    const parts: string[] = [];
    if (t.energy.sum != null) parts.push(`${formatNumber(t.energy.sum, "kcal")}\u00A0kcal`);
    if (t.protein.sum != null) parts.push(`${formatAmountWithUnit(t.protein.sum, "g").replace(/ g$/, "\u00A0g")} Protein`);
    if (t.carbohydrates.sum != null) parts.push(`${formatAmountWithUnit(t.carbohydrates.sum, "g").replace(/ g$/, "\u00A0g")} Carbs`);
    if (t.totalFat.sum != null) parts.push(`${formatAmountWithUnit(t.totalFat.sum, "g").replace(/ g$/, "\u00A0g")} Fat`);
    return parts.join(", ");
  }, [entries, getFood]);

  const listId = useId();

  return (
    <section
      aria-label={label}
      className={`mike-meal${isEmpty ? " mike-meal--empty" : ""}${collapsed ? " is-collapsed" : ""}`}
      data-meal={meal}
    >
      <div className="mike-meal-head">
        <div
          className="mike-meal-lead"
          onClick={() => setCollapsed((v) => !v)}
        >
          <MealIcon meal={meal} size={26} />
          <div className="mike-meal-name">
            <h3 className="mike-meal-title" id={`diary-meal-${meal}`} tabIndex={-1}>{label}</h3>
            {subtotalText ? (
              <p className="mike-meal-subtotal" data-testid={`meal-subtotal-${meal}`}>
                {subtotalText}
              </p>
            ) : null}
          </div>
        </div>
        <div className="mike-meal-controls">
          <button
            type="button"
            className="mike-meal-add"
            aria-label={`Add food to ${label}`}
            onClick={() => dispatch({ type: "openSearch", meal })}
          >
            <FieldIcon name="plus" />
          </button>
          <button
            type="button"
            className={`mike-meal-toggle${collapsed ? " is-collapsed" : ""}`}
            aria-expanded={!collapsed}
            aria-controls={listId}
            aria-label={collapsed ? `Expand ${label}` : `Collapse ${label}`}
            onClick={() => setCollapsed((v) => !v)}
          >
            <svg
              className={`mike-chevron${collapsed ? " is-collapsed" : ""}`}
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M6 15l6-6 6 6" />
            </svg>
          </button>
        </div>
      </div>
      <div
        id={listId}
        className="mike-meal-collapse"
        data-collapsed={collapsed ? "true" : "false"}
        aria-hidden={collapsed}
      >
        <div className="mike-meal-collapse-inner">
          {!isEmpty ? (
            <FoodList
              entries={entries}
              tabHidden={collapsed}
              onEdit={(entry) =>
                dispatch({
                  type: "openPortion",
                  target: { foodId: entry.foodId, meal: entry.meal, entryId: entry.id, presetGrams: entry.grams },
                })
              }
            />
          ) : (
            <div className="mike-meal-empty-row">
              <button
                type="button"
                className="mike-meal-empty-cta"
                tabIndex={collapsed ? -1 : undefined}
                onClick={() => dispatch({ type: "openSearch", meal })}
              >
                + Log food to {label}
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function FoodList({
  entries,
  tabHidden,
  onEdit,
}: {
  entries: DiaryEntry[];
  tabHidden?: boolean;
  onEdit: (entry: DiaryEntry) => void;
}) {
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const rowPrefix = useId();
  const [openRowId, setOpenRowId] = useState<string | null>(null);
  return (
    <div className="mike-meal-rows">
      {entries.map((e, i) => {
        const food = getFood(e.foodId);
        const kcal = food ? scaleFood(food, e.grams).energy : null;
        const energyLabel = kcal == null ? "—\u00A0kcal" : `${formatNumber(kcal, "kcal")}\u00A0kcal`;
        const energyId = `${rowPrefix}-${e.id}-energy`;
        return (
          <div key={e.id}>
            {i > 0 && <hr className="mike-rule" />}
            <SwipeableFoodRow
              entryId={e.id}
              entryName={e.name}
              isOpen={openRowId === e.id}
              onOpenChange={(nextOpen) => setOpenRowId(nextOpen ? e.id : openRowId === e.id ? null : openRowId)}
              onDelete={() => {
                setOpenRowId((cur) => (cur === e.id ? null : cur));
                dispatch({ type: "removeEntry", entryId: e.id });
              }}
              tabHidden={tabHidden}
            >
              <button
                type="button"
                className="mike-food-row"
                tabIndex={tabHidden ? -1 : undefined}
                aria-label={`${e.name} ${portionText(e)}`}
                aria-describedby={energyId}
                onClick={() => onEdit(e)}
              >
                <span className="mike-food-identity">
                  <span className="mike-food-name">{e.name}</span>
                  <span className="mike-food-portion-sub">{portionText(e)}</span>
                </span>
                <span className="mike-food-measures">
                  <span className="mike-food-energy-main" id={energyId}>
                    {energyLabel}
                    {food ? <span className="ms-sr-only"> {sourceLineFor(food)}</span> : null}
                  </span>
                </span>
              </button>
            </SwipeableFoodRow>
          </div>
        );
      })}
    </div>
  );
}

/** The logged gram weight. */
function portionText(e: DiaryEntry): string {
  return `${Math.round(e.grams * 10) / 10} g`;
}
