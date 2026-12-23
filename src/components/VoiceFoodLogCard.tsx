import { useMemo, useState } from "react";
import { formatLoggedAmount, loggedAmountFromQuantity } from "../lib/loggedAmount";
import { loadCatalog, loadedCatalogFoods } from "../data/catalogAccess";
import { FOODS } from "../data/foods";
import type { Food } from "../data/foodTypes";
import { formatNumber } from "../lib/format";
import { useSearchSubmit } from "./search/useSearchSubmit";
import { EM_DASH } from "./macroTotalsModel";
import { customToFood, useFoodResolver } from "../lib/foods";
import { haptic } from "../lib/haptics";
import { todayKey } from "../lib/dates";
import { scaleFood } from "../lib/nutrition";
import type { MealId } from "../lib/diaryMeals";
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
import { msg, useT } from "../i18n";

export interface VoiceFoodLogCardProps {
  voiceLog: PersistedVoiceLog;
  onUpdate: (next: PersistedVoiceLog) => void;
  onSearchQuery: (query: string, meal: MealId) => void;
}

function formatQty(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

export function VoiceFoodLogCard({ voiceLog, onUpdate, onSearchQuery }: VoiceFoodLogCardProps) {
  const t = useT();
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
    const custom = state.customFoods.filter((c) => !c.quickMacro && !c.archived).map(customToFood);
    const catalog = catalogFoods ?? FOODS;
    return [...custom, ...catalog];
  }, [state.customFoods, catalogFoods]);

  const swapMatches = useMemo(() => {
    if (!swapItemId) return [];
    const q = swapQuery.trim();
    if (!q) return swapPool;
    return filterFoods(swapPool, q, "all", { usual: usualWeightsForQuery(q) });
  }, [swapItemId, swapQuery, swapPool]);
  const search = useSearchSubmit({ query: swapQuery, preview: 8, total: () => swapMatches.length });
  const swapResults = swapMatches.slice(0, search.limit);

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
        sourceLabel: isCustom ? msg("Your custom food") : replacement.source === "usda" ? "USDA" : msg("Label"),
        unit: nextUnit,
        unitGrams: nextUnitGrams,
        grams: nextGrams,
        checked: true,
      };
    });
    onUpdate({ ...voiceLog, items: nextItems });
    setSwapItemId(null);
  };

  /** A typed amount (no steppers): the unit stays as spoken or chosen, grams follow as the nutrition basis. */
  const setQuantity = (id: string, raw: string) => {
    const quantity = Number(raw);
    if (!Number.isFinite(quantity) || quantity <= 0) return;
    const nextItems = voiceLog.items.map((item) =>
      item.id === id ? { ...item, quantity, grams: Math.max(1, Math.round(quantity * item.unitGrams)) } : item,
    );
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
      ...(loggedAmountFromQuantity(item.quantity, item.unit) ?? {}),
      name: food!.name,
      qualifier: food!.qualifier,
      meal: targetMeal,
      addedAt: loggedAt + idx,
    }));
    // Keep the Undo action on the chat receipt.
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
          <span className="mike-voice-logged-text">{t("Logged to {meal}", { meal: labelMeal(voiceLog.loggedMeal) })}</span>
          <button
            type="button"
            className="mike-voice-quiet-btn"
            data-testid="voice-log-undo"
            onClick={handleUndo}
          >
            {t("Undo")}
          </button>
        </div>
      </div>
    );
  }

  const mealLabel = labelMeal(targetMeal);

  return (
    <section className="mike-voice-card" aria-label={t("Foods ready to log")} data-testid="voice-log-card">
      <WhenControl testId="voice-log-when" value={{ meal: targetMeal, date: targetDate, time: targetTime }}
        onChange={(next) => onUpdate({
          ...voiceLog, mealSlot: next.meal ?? targetMeal, date: next.date ?? targetDate, time: next.time ?? targetTime,
        })} />

      {resolvedRows.some(({ item, food }) => !food || !item.checked) && (
        <p role="status" className="mike-voice-unmatched-notice" data-testid="voice-log-unmatched-notice">
          {t("Some items still need a match or selection. They won’t be included when you log this meal.")}
        </p>
      )}

      {implausibleFollowUp && (
        <p role="status" className="mike-voice-unmatched-notice" data-testid="voice-log-implausible-notice">
          {implausibleFollowUp} {t("Not logged yet.")}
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
                  aria-label={matched ? t("Include {name}", { name: food.name }) : t("{spoken} (unmatched)", { spoken: item.spoken })}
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
                        {item.sourceLabel ? t(item.sourceLabel) : food.source === "usda" ? "USDA" : t("Label")} · {formatLoggedAmount(loggedAmountFromQuantity(item.quantity, item.unit) ?? { amount: item.grams, unit: "g" })}
                      </span>
                      <CompactMacros per100g={food.per100g} grams={item.grams} />
                    </>
                  ) : (
                    <span className="mike-voice-row-meta">{t("Couldn’t match a verified food automatically")}</span>
                  )}
                </div>
              </div>

              {matched ? (
                <div className="mike-voice-row-controls">
                  <div className="mike-voice-stepper" role="group" aria-label={t("Portion for {name}", { name: food.name })}>
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      className="mike-voice-amount-input"
                      aria-label={t("Amount of {name}", { name: food.name })}
                      data-testid={`voice-amount-${item.id}`}
                      key={item.id}
                      defaultValue={formatQty(item.quantity)}
                      onChange={(event) => setQuantity(item.id, event.target.value)}
                    />
                    <span className="mike-voice-step-val" data-testid={`voice-step-val-${item.id}`}>
                      {item.unit}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="mike-voice-quiet-btn"
                    data-testid={`voice-swap-btn-${item.id}`}
                    onClick={() => openSwapPicker(item)}
                  >
                    {swapping ? t("Close") : t("Swap")}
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
                    {t("Search")}
                  </button>
                  <button
                    type="button"
                    className="mike-voice-quiet-btn"
                    data-testid={`voice-quick-btn-${item.id}`}
                    onClick={() => setQuickModal({ open: true, name: item.query || item.spoken })}
                  >
                    {t("Quick P/C/F")}
                  </button>
                </div>
              )}

              {swapping ? (
                <div className="mike-voice-swap-picker" data-testid={`voice-swap-picker-${item.id}`}>
                  <input
                    type="search"
                    className="field-input"
                    aria-label={t("Search replacement food")}
                    placeholder={t("Search food to swap…")}
                    enterKeyHint="search"
                    value={swapQuery}
                    onKeyDown={search.onKeyDown}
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
                    {search.submitted ? <li role="presentation">{search.more()}</li> : null}
                    {swapResults.length === 0 ? (
                      <li className="mike-voice-row-meta">{t("No local matches — try Search above.")}</li>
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
        {t("Log {count, plural, one {# item} other {# items}} to {meal}", { count: checkedMatched.length, meal: mealLabel })}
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
