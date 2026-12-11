import { useMemo, useState } from "react";
import { loadCatalog, loadedCatalogFoods } from "../data/catalogAccess";
import { FOODS } from "../data/foods";
import type { Food } from "../data/foodTypes";
import { formatNumber } from "../lib/format";
import { EM_DASH } from "./macroTotalsModel";
import { customToFood, useFoodResolver } from "../lib/foods";
import { haptic } from "../lib/haptics";
import { todayKey } from "../lib/dates";
import { scaleFood, type MealSlot } from "../lib/nutrition";
import { whenTimestamp } from "../lib/logWhen";
import { filterFoods } from "../lib/search";
import { implausibleAmount } from "../lib/voiceFoodLog";
import type { PersistedVoiceLog, PersistedVoiceLogItem } from "../lib/mikeChatHistory";
import type { DiaryEntry } from "../lib/storage";
import { usualWeightsForQuery } from "../lib/usualFoods";
import { labelMeal, useAppState } from "../state/AppStateContext";
import { CompactMacros } from "./CompactMacroLine";
import { CustomMealSheet } from "./CustomMealSheet";
import { Icon } from "./ui/Icon";
import { WhenControl } from "./v7/WhenControl";

export interface VoiceFoodLogCardProps {
  voiceLog: PersistedVoiceLog;
  onUpdate: (next: PersistedVoiceLog) => void;
  onSearchQuery: (query: string, meal: MealSlot) => void;
}

function formatQty(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function quantityStepForUnit(unit: string): number {
  const lower = unit.trim().toLowerCase();
  if (lower === "g" || lower === "gram" || lower === "grams" || lower === "ml") return 10;
  return 0.5;
}

export function VoiceFoodLogCard({ voiceLog, onUpdate, onSearchQuery }: VoiceFoodLogCardProps) {
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const quickLog = state.quickLog.open ? state.quickLog : null;
  const targetDate = voiceLog.date ?? quickLog?.date ?? state.selectedDate ?? todayKey();
  const targetTime = voiceLog.time ?? quickLog?.time ?? "";
  const targetMeal = quickLog?.mealExplicit && voiceLog.date === undefined && voiceLog.time === undefined
    ? quickLog.meal : voiceLog.mealSlot;

  const [swapItemId, setSwapItemId] = useState<string | null>(null);
  const [swapQuery, setSwapQuery] = useState("");
  const [catalogFoods, setCatalogFoods] = useState(loadedCatalogFoods);
  const [quickModal, setQuickModal] = useState<{ open: boolean; name: string }>({ open: false, name: "" });

  const resolvedRows = useMemo(
    () =>
      voiceLog.items.map((item) => {
        const food = item.foodId ? getFood(item.foodId) ?? null : null;
        const scaled = food ? scaleFood(food, item.grams) : null;
        return { item, food, scaled };
      }),
    [voiceLog.items, getFood],
  );

  // Items stored before the amount check can still hold an absurd count or
  // weight. Those are not logged; the card asks instead.
  const implausible = useMemo(
    () =>
      resolvedRows.map(({ item, food, scaled }) =>
        item.checked && food
          ? implausibleAmount({
              spoken: item.spoken,
              query: item.query,
              quantity: item.quantity,
              unit: item.unit,
              grams: item.grams,
              kcal: scaled?.energy ?? null,
            })
          : null,
      ),
    [resolvedRows],
  );
  const implausibleFollowUp = implausible.find((found) => found !== null)?.followUp ?? null;

  const checkedMatched = resolvedRows.filter((row, index) => row.item.checked && row.food !== null && !implausible[index]);

  const swapPool = useMemo(() => {
    const custom = state.customFoods.filter((c) => !c.quickMacro).map(customToFood);
    const catalog = catalogFoods ?? FOODS;
    return [...custom, ...catalog];
  }, [state.customFoods, catalogFoods]);

  const swapResults = useMemo(() => {
    if (!swapItemId) return [];
    const q = swapQuery.trim();
    if (!q) return swapPool.slice(0, 8);
    return filterFoods(swapPool, q, "all", { usual: usualWeightsForQuery(q) }).slice(0, 8);
  }, [swapItemId, swapQuery, swapPool]);

  const openSwapPicker = (item: PersistedVoiceLogItem) => {
    haptic("light");
    if (swapItemId === item.id) {
      setSwapItemId(null);
      return;
    }
    setSwapItemId(item.id);
    setSwapQuery(item.query || item.spoken);
    if (!catalogFoods) {
      void loadCatalog().then((loaded) => {
        if (loaded) setCatalogFoods(loaded);
      });
    }
  };

  const selectSwapFood = (targetId: string, replacement: Food) => {
    haptic("selection");
    const nextItems = voiceLog.items.map((item) => {
      if (item.id !== targetId) return item;
      const isCustom = state.customFoods.some((c) => c.id === replacement.id);
      const matchingServing = replacement.servings[0];
      const nextUnit = matchingServing ? matchingServing.label : item.unit || "serving";
      const nextUnitGrams = matchingServing && matchingServing.grams > 0 ? matchingServing.grams : item.unitGrams;
      const nextGrams = Math.max(1, Math.round(item.quantity * nextUnitGrams));
      return {
        ...item,
        foodId: replacement.id,
        foodName: replacement.name,
        sourceLabel: isCustom ? "Your custom food" : replacement.source === "usda" ? "USDA" : "Label",
        unit: nextUnit,
        unitGrams: nextUnitGrams,
        grams: nextGrams,
        checked: true,
      };
    });
    onUpdate({ ...voiceLog, items: nextItems });
    setSwapItemId(null);
  };

  const adjustQuantity = (id: string, deltaMultiplier: -1 | 1) => {
    haptic("selection");
    const nextItems = voiceLog.items.map((item) => {
      if (item.id !== id) return item;
      const step = quantityStepForUnit(item.unit);
      const nextQty = Math.max(step, Math.round((item.quantity + deltaMultiplier * step) * 100) / 100);
      const nextGrams = Math.max(1, Math.round(nextQty * item.unitGrams));
      return { ...item, quantity: nextQty, grams: nextGrams };
    });
    onUpdate({ ...voiceLog, items: nextItems });
  };

  const toggleChecked = (id: string) => {
    haptic("selection");
    const nextItems = voiceLog.items.map((item) =>
      item.id === id ? { ...item, checked: !item.checked } : item,
    );
    onUpdate({ ...voiceLog, items: nextItems });
  };

  const handleLog = () => {
    if (checkedMatched.length === 0) return;
    const now = Date.now();
    const loggedAt = whenTimestamp(targetDate, targetTime, now);
    const entries: DiaryEntry[] = checkedMatched.map(({ item, food }, idx) => ({
      id: `v-${now.toString(36)}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
      date: targetDate,
      foodId: food!.id,
      grams: item.grams,
      name: food!.name,
      qualifier: food!.qualifier,
      meal: targetMeal,
      addedAt: loggedAt + idx,
    }));
    // The card itself turns into "Logged to …" with Undo, and Today shows the
    // standard "Added to …" card, so no extra toast.
    dispatch({
      type: "saveEntries",
      entries,
    });
    haptic("success");
    onUpdate({
      ...voiceLog,
      loggedMeal: targetMeal,
      loggedEntryIds: entries.map((e) => e.id),
    });
  };

  const handleUndo = () => {
    haptic("light");
    const ids = voiceLog.loggedEntryIds ?? [];
    for (const entryId of ids) {
      dispatch({ type: "removeEntry", entryId });
    }
    const { loggedMeal: _m, loggedEntryIds: _ids, ...rest } = voiceLog;
    onUpdate(rest);
  };

  if (voiceLog.loggedMeal) {
    return (
      <div className="mike-voice-card is-logged" data-testid="voice-log-card-logged">
        <div className="mike-voice-logged-row">
          <span className="mike-voice-logged-check" aria-hidden="true">
            <Icon name="check" size={16} />
          </span>
          <span className="mike-voice-logged-text">Logged to {labelMeal(voiceLog.loggedMeal)}</span>
          <button
            type="button"
            className="mike-voice-quiet-btn"
            data-testid="voice-log-undo"
            onClick={handleUndo}
          >
            Undo
          </button>
        </div>
      </div>
    );
  }

  const mealLabel = labelMeal(targetMeal);

  return (
    <section className="mike-voice-card" aria-label="Foods ready to log" data-testid="voice-log-card">
      <WhenControl testId="voice-log-when" value={{ meal: targetMeal, date: targetDate, time: targetTime }}
        onChange={(next) => onUpdate({
          ...voiceLog, mealSlot: next.meal ?? targetMeal, date: next.date ?? targetDate, time: next.time ?? targetTime,
        })} />

      {resolvedRows.some(({ item, food }) => !food || !item.checked) && (
        <p role="status" className="mike-voice-unmatched-notice" data-testid="voice-log-unmatched-notice">
          Some items still need a match or selection. They won’t be included when you log this meal.
        </p>
      )}

      {implausibleFollowUp && (
        <p role="status" className="mike-voice-unmatched-notice" data-testid="voice-log-implausible-notice">
          {implausibleFollowUp} Not logged yet.
        </p>
      )}

      <ul className="mike-voice-items">
        {resolvedRows.map(({ item, food, scaled }) => {
          const matched = food !== null && scaled !== null;
          const kcalText = scaled?.energy == null ? EM_DASH : formatNumber(scaled.energy, "kcal");
          const swapping = swapItemId === item.id;
          return (
            <li key={item.id} className={`mike-voice-item${matched ? "" : " is-unmatched"}`} data-testid={`voice-log-row-${item.id}`}>
              <div className="mike-voice-row-main">
                <input
                  type="checkbox"
                  className="mike-voice-checkbox"
                  checked={matched ? item.checked : false}
                  disabled={!matched}
                  aria-label={matched ? `Include ${food.name}` : `${item.spoken} (unmatched)`}
                  onChange={() => toggleChecked(item.id)}
                />
                <div className="mike-voice-row-copy">
                  <div className="mike-voice-row-title-line">
                    <span className={`mike-voice-row-name${matched ? "" : " is-muted"}`}>
                      {matched ? food.name : item.spoken}
                    </span>
                    <span className="mike-voice-row-kcal" data-testid={`voice-row-kcal-${item.id}`}>
                      {matched && scaled?.energy != null ? `${kcalText} kcal` : EM_DASH}
                    </span>
                  </div>

                  {matched ? (
                    <>
                      <span className="mike-voice-row-meta">
                        {item.sourceLabel ?? (food.source === "usda" ? "USDA" : "Label")} · {Math.round(item.grams)} g
                      </span>
                      <CompactMacros per100g={food.per100g} grams={item.grams} />
                    </>
                  ) : (
                    <span className="mike-voice-row-meta">Couldn’t match a verified food automatically</span>
                  )}
                </div>
              </div>

              {matched ? (
                <div className="mike-voice-row-controls">
                  <div className="mike-voice-stepper" role="group" aria-label={`Portion for ${food.name}`}>
                    <button
                      type="button"
                      className="mike-voice-step-btn"
                      aria-label={`Decrease ${food.name}`}
                      data-testid={`voice-step-minus-${item.id}`}
                      onClick={() => adjustQuantity(item.id, -1)}
                    >
                      −
                    </button>
                    <span className="mike-voice-step-val" data-testid={`voice-step-val-${item.id}`}>
                      {formatQty(item.quantity)} {item.unit}
                    </span>
                    <button
                      type="button"
                      className="mike-voice-step-btn"
                      aria-label={`Increase ${food.name}`}
                      data-testid={`voice-step-plus-${item.id}`}
                      onClick={() => adjustQuantity(item.id, 1)}
                    >
                      +
                    </button>
                  </div>
                  <button
                    type="button"
                    className="mike-voice-quiet-btn"
                    data-testid={`voice-swap-btn-${item.id}`}
                    onClick={() => openSwapPicker(item)}
                  >
                    {swapping ? "Close" : "Swap"}
                  </button>
                </div>
              ) : (
                <div className="mike-voice-unmatched-actions">
                  <button
                    type="button"
                    className="mike-voice-quiet-btn"
                    data-testid={`voice-search-btn-${item.id}`}
                    onClick={() => onSearchQuery(item.query || item.spoken, targetMeal)}
                  >
                    Search
                  </button>
                  <button
                    type="button"
                    className="mike-voice-quiet-btn"
                    data-testid={`voice-quick-btn-${item.id}`}
                    onClick={() => setQuickModal({ open: true, name: item.query || item.spoken })}
                  >
                    Quick P/C/F
                  </button>
                </div>
              )}

              {swapping ? (
                <div className="mike-voice-swap-picker" data-testid={`voice-swap-picker-${item.id}`}>
                  <input
                    type="search"
                    className="field-input"
                    aria-label="Search replacement food"
                    placeholder="Search food to swap…"
                    value={swapQuery}
                    onChange={(event) => setSwapQuery(event.target.value)}
                  />
                  <ul className="mike-voice-swap-list">
                    {swapResults.map((candidate) => (
                      <li key={candidate.id}>
                        <button
                          type="button"
                          className="mike-voice-swap-option"
                          onClick={() => selectSwapFood(item.id, candidate)}
                        >
                          <span>{candidate.name}</span>
                          <span className="mike-voice-row-meta">
                            {candidate.per100g.energy != null
                              ? `${formatNumber(candidate.per100g.energy, "kcal")} kcal / 100 g`
                              : "—"}
                          </span>
                        </button>
                      </li>
                    ))}
                    {swapResults.length === 0 ? (
                      <li className="mike-voice-row-meta">No local matches — try Search above.</li>
                    ) : null}
                  </ul>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      <button
        type="button"
        className="mike-button mike-button-full"
        disabled={checkedMatched.length === 0}
        data-testid="voice-log-submit"
        onClick={handleLog}
      >
        Log {checkedMatched.length} item{checkedMatched.length === 1 ? "" : "s"} to {mealLabel}
      </button>

      <CustomMealSheet
        open={quickModal.open}
        meal={targetMeal}
        date={targetDate}
        initialTime={targetTime}
        initialStep="quick"
        initialQuickName={quickModal.name}
        onClose={() => setQuickModal({ open: false, name: "" })}
      />
    </section>
  );
}
