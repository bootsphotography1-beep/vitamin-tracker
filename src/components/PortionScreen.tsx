import { useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAppState, useFoodLogRecovery, labelMeal } from "../state/AppStateContext";
import { useRouteFooterTarget } from "./AppShell";
import { useFoodResolver } from "../lib/foods";
import { scaleFood, type MealSlot } from "../lib/nutrition";
import { formatNumber } from "../lib/format";
import { formatAmountWithUnit } from "./macroTotalsModel";
import { NUTRIENT_MAP, NUTRIENTS, type NutrientId } from "../data/nutrients";
import { Button } from "./ui/Button";
import { InputField } from "./ui/InputField";
import type { DiaryEntry, SavedPortion } from "../lib/storage";
import { rowGrams, type DraftRowSnapshot, type ServingBasis } from "../lib/firstMeal";
import type { Food } from "../data/foodTypes";
import { sourceLineFor } from "../data/catalog";
import { formatShort } from "../lib/dates";
import { newFoodLogDraftId, type FoodLogDraft } from "../lib/foodLogDraft";
import { ConfirmRemoveDialog, DirtyExitDialog } from "./FoodLogDraft";

const MEAL_OPTIONS: { id: MealSlot; label: string }[] = [
  { id: "breakfast", label: "Breakfast" },
  { id: "lunch", label: "Lunch" },
  { id: "dinner", label: "Dinner" },
  { id: "snacks", label: "Snacks" },
];

const PORTION_SUMMARY = ["energy", "protein", "carbohydrates", "totalFat", "fiber"] as const;
const PORTION_MICROS = ["iron", "vitaminC", "calcium", "magnesium"] as const;
const PORTION_MODES = [
  { value: "grams", label: "Grams" },
  { value: "servings", label: "Servings" },
] as const;

/** Beyond 10 kg a diary portion is a data-entry mistake, not a meal. The
 *  limit is inclusive: exactly 10 kg is still accepted. */
const MAX_PLAUSIBLE_GRAMS = 10_000;

/** The single source of truth for the amount message. It is derived from the
 *  gram value on every render, so an edit can never leave a stale error — and
 *  an implausible stored amount is flagged the moment an entry is opened. */
function portionError(grams: number): string | null {
  if (!Number.isFinite(grams) || grams <= 0) return "Enter an amount greater than 0.";
  if (grams > MAX_PLAUSIBLE_GRAMS) return "Portions over 10 kg aren't plausible. Enter a smaller amount.";
  return null;
}

/** The draft destination of the portion editor.
 *
 *  The same portion surface — grams or servings, the same live nutrient
 *  panel — but the confirmed amount goes into the first-meal DRAFT instead
 *  of the diary. */
export interface PortionDraftProps {
  food: Food;
  meal: MealSlot;
  /** Preserve the confirmed amount and basis when editing a draft food. */
  portion?: { amount: number; basis: ServingBasis };
  onDone: (row: { amount: number; basis: ServingBasis; food: DraftRowSnapshot }) => void;
}

/** Portion editor (design: Food / portion editor). Portions scale
 *  nutrient amounts; unknown values stay unknown while scaling. */
export function PortionScreen({ draft }: { draft?: PortionDraftProps } = {}) {
  const { state, dispatch } = useAppState();
  const recovery = useFoodLogRecovery();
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
  // The stored entry is authoritative when editing, so the meal selector can
  // never drift away from the row being changed.
  const [meal, setMeal] = useState<MealSlot>(existing?.meal ?? target?.meal ?? "breakfast");
  const date = existing?.date ?? (state.quickLog.open ? state.quickLog.date : state.selectedDate);
  const discardDialog = useRef<HTMLDialogElement>(null);
  const discardTitle = useId();

  /* Round 7 · a NEW portion checkpoints its live input; editing an existing
   * logged row keeps its own "discard changes" dialog and is never saved as
   * an unfinished log. All hooks stay above the early return below. */
  const [exitOpen, setExitOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [showAllMicros, setShowAllMicros] = useState(false);
  // Ordinary phone portions own a real, content-sized footer slot between the
  // scroller and the dock. Portalling the one commit there keeps every piece of
  // state and logic in this component while removing the fixed overlay. Desktop
  // and the walkthrough have no phone footer, so the commit stays inline.
  const footerTarget = useRouteFooterTarget();
  const initialPortion = useRef({ amount: initialAmount, mode: initialMode, servingLabel: initialServingLabel, meal });
  const isNewPortion = !draft && !target?.entryId;
  const isDirty = isNewPortion && (
    amount !== initialPortion.current.amount ||
    mode !== initialPortion.current.mode ||
    servingLabel !== initialPortion.current.servingLabel ||
    meal !== initialPortion.current.meal
  );
  // A fresh selection from a typed search already checkpointed this session in
  // SearchScreen. Closing before editing must still ask "Leave this portion?"
  // so the user never discovers a surprise unfinished-log card on Diary.
  // An already-saved resumed draft (`restored`) still closes cleanly if untouched.
  const hasUnconfirmedSessionDraft = isNewPortion && !restored &&
    state.activeFoodLogDraftId !== null &&
    state.foodLogDrafts.some((d) => d.id === state.activeFoodLogDraftId);
  const closePortion = () => dispatch({ type: "closePortion" });

  if (!target || !food) {
    return (
      <>
        <div className="screen-head">
          <p className="heading">Not found</p>
          <button type="button" className="text-link" onClick={closePortion}>
            Close
          </button>
        </div>
        <p className="screen-sub">This food is no longer available.</p>
      </>
    );
  }

  const servings = food.servings;
  const selectedServing = servings.find((serving) => serving.label === servingLabel) ?? servings[0];

  /** Persist the exact live editor state so a cold relaunch reopens THIS step
   *  with the same amount, unit mode, serving, meal and original destination.
   *  The raw amount is kept verbatim: blank, zero and implausible input are
   *  restorable too, while the live error below keeps submission disabled. */
  const checkpointPortion = (next: {
    amount: string;
    mode: "grams" | "servings";
    servingLabel: string;
    grams: number;
    meal: MealSlot;
  }) => {
    if (!isNewPortion) return { ok: true, error: null };
    const serving = servings.find((s) => s.label === next.servingLabel);
    // A typed or resumed search session already owns an identity, query,
    // filter and destination. Portion edits continue THAT session — never
    // overwrite its captured metadata with editor defaults.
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

  const onMode = (m: "grams" | "servings") => {
    if (m === mode) return;
    let nextAmount = amount;
    if (Number.isFinite(grams)) {
      nextAmount = m === "servings" && selectedServing
        ? String(Number((grams / selectedServing.grams).toPrecision(10)))
        : String(grams);
    }
    setMode(m);
    setAmount(nextAmount);
    checkpointPortion({ amount: nextAmount, mode: m, servingLabel, grams, meal });
  };

  const onServing = (label: string) => {
    const sv = servings.find((s) => s.label === label);
    let nextAmount = amount;
    let nextGrams = grams;
    if (mode === "grams" && sv) {
      nextAmount = String(sv.grams);
      nextGrams = sv.grams;
    } else {
      nextGrams = recomputeGrams(amount, mode, sv);
    }
    setServingLabel(label);
    setAmount(nextAmount);
    setGrams(nextGrams);
    checkpointPortion({ amount: nextAmount, mode, servingLabel: label, grams: nextGrams, meal });
  };

  // Derived, never stored: the message and the scaled values always describe
  // the same grams. An invalid amount is never handed to the nutrition maths
  // (scaleFood would answer all-unknown, but showing that as a live preview
  // would look like measured data for a portion we are refusing to save).
  const error = portionError(grams);
  // Direct call (cheap) — must stay un-memoized because of the early return above.
  const scaled = scaleFood(food, error ? NaN : grams);

  /** Save portion pins the current VALID amount to Quick Log › Saved — a
   *  shortcut with no diary date or meal. The editor stays open and the diary
   *  is untouched; dedupe by food + grams is the saved-portions reducer's job. */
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
      // The draft destination: the confirmed portion, never a diary entry.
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
    // Only an ordinary NEW portion completes an unfinished log. Editing a
    // logged row must leave every draft — including deferred ones — intact.
    dispatch({
      type: "saveEntry",
      entry,
      ...(isNewPortion && state.activeFoodLogDraftId ? { draftId: state.activeFoodLogDraftId } : {}),
    });
  };

  const portionGrams = `${Math.round(grams * 10) / 10} g`;
  const matchingServing = servings.find((serving) => serving.grams === grams);
  const selectedServingLabel = mode === "grams" ? matchingServing?.label ?? "" : selectedServing?.label ?? "";
  const energyBasis = food.per100g.energy;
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

  /* The single commit control. On an ordinary phone portion it is portalled
   * into the allocated footer between the scroller and the dock; the first-meal
   * walkthrough and the desktop renderer have no footer and keep it inline.
   * `savePortion`, its note and the nutrient details stay in the scroll region. */
  const commitLane = (
    <div className="portion-commit-lane" data-testid="portion-commit-lane">
      {/* Disabled for every invalid amount (empty, zero, non-finite or too
       * large). `save` guards too, so a stale event cannot commit an amount
       * the inline error still describes. */}
      <Button className="btn-dominant" disabled={!!error} onClick={save}>
        {draft?.portion ? "Update portion" : existing ? "Save changes" : `Add to ${labelMeal(meal).toLowerCase()}`}
      </Button>
    </div>
  );

  return (
    <>
      <div className="screen-head">
        <h1 className="heading" tabIndex={-1} data-testid="portion">{food.name}</h1>
        {draft ? null : (
          <button type="button" className="text-link" onClick={() => {
            // Editing a logged row keeps its own discard-changes dialog.
            if (existing && (grams !== existing.grams || meal !== existing.meal)) {
              discardDialog.current?.showModal();
              return;
            }
            requestClose();
          }}>
            Close
          </button>
        )}
      </div>
      <p className="screen-sub">
        {food.qualifier ? `${food.qualifier} · ` : ""}
        {sourceLineFor(food)}
        {food.fdcId ? ` · FDC ${food.fdcId}` : ""}
        {energyBasis != null && Number.isFinite(energyBasis) ? ` · ${formatNumber(energyBasis, "kcal")} kcal per 100 g` : ""}
      </p>
      {/* The day this portion will be persisted to. `date` is the stored
       *  entry's day when editing and the Quick Log preview day (or the
       *  selected diary day) when adding, so the label always names the
       *  real destination — and says which of the two it is. */}
      {!draft ? (
        <div className="portion-edit-actions">
          <p className="mike-note">
            {existing ? `Editing ${formatShort(date)}` : `Logging to ${formatShort(date)}`}
          </p>
          {/* The entry editor owns its own Remove entry action, next to the
              date of the row it changes. It stays available after the short
              add confirmation has expired. */}
          {existing ? (
            <button
              type="button"
              className="portion-remove-entry"
              data-testid="portion-remove-entry"
              onClick={() => setRemoveOpen(true)}
            >
              Remove entry
            </button>
          ) : null}
        </div>
      ) : null}

      <p className="heading heading-tight">
        {/* Round 9 · the ordinary AXL phone editor uses the board's short
            "Portion" prompt; standard text, desktop and the walkthrough keep
            the original question. Both words stay in the DOM for assistive
            technology and for the existing non-AXL wording. */}
        <span className="portion-heading-long">How much did you have?</span>
        <span className="portion-heading-short">Portion</span>
      </p>

      {state.foodLogDraftError ? (
        <p className="foodlog-error" role="alert">{state.foodLogDraftError}</p>
      ) : null}

      <div
        className="chip-row portion-quantity"
        role="radiogroup"
        aria-label="Quantity mode"
        onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
          event.preventDefault();
          const next = mode === "grams" ? "servings" : "grams";
          event.currentTarget.querySelector<HTMLButtonElement>("[aria-checked='false']")?.focus();
          onMode(next);
        }}
      >
        {PORTION_MODES.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            role="radio"
            className={`chip${mode === value ? " chip-selected" : ""}`}
            aria-checked={mode === value}
            tabIndex={mode === value ? 0 : -1}
            onClick={() => onMode(value)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Round 8 · the amount editor is the only region the keyboard handler
       * is allowed to scroll. Its label, input and inline error stay together
       * above the accessory bar; the quantity modes, serving and other fields
       * remain reachable by ordinary scrolling. */}
      <div className="amount-grid" data-mike-amount-editor>
        <InputField
          label={mode === "grams" ? "Amount (g)" : "Number of servings"}
          inputMode="decimal"
          value={amount}
          error={error}
          onChange={(e) => onAmount(e.target.value)}
          autoComplete="off"
        />
        <div className="field">
          <label className="field-label" htmlFor="portion-serving">
            Serving
          </label>
          <select
            id="portion-serving"
            className="field-input field-select"
            aria-label={`Serving: ${selectedServingLabel || "Custom amount"}`}
            value={selectedServingLabel}
            onChange={(e) => onServing(e.target.value)}
          >
            {!selectedServingLabel ? <option value="" disabled>Custom amount</option> : null}
            {servings.map(({ label }) => (
              <option key={label} value={label}>
                {label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {draft ? null : (
        <div className="field">
          <label className="field-label" htmlFor="portion-meal">
            Meal
          </label>
          <select
            id="portion-meal"
            className="field-input field-select"
            aria-label={`Meal: ${labelMeal(meal)}`}
            value={meal}
            onChange={(e) => {
              const nextMeal = e.target.value as MealSlot;
              setMeal(nextMeal);
              checkpointPortion({ amount, mode, servingLabel, grams, meal: nextMeal });
            }}
          >
            {MEAL_OPTIONS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
      )}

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

      <div className="card portion-nutrition">
        <div className="portion-row">
          <p className="portion-label">FOR YOUR PORTION</p>
          <p className="portion-value">
            {error
              ? "—"
              : mode === "servings" && Number(amount) !== 1
                // "1 × 40 g = 40 g" says the same thing three times. Keep the
                // full arithmetic only when the multiplier adds information.
                ? `${amount} × ${selectedServing?.grams ?? 0} g = ${portionGrams}`
                : portionGrams}
          </p>
        </div>
        {PORTION_SUMMARY.map(nutrientRow)}
      </div>

      {/* The one commit control lives in the phone footer (or inline outside
          the phone shell), never as a fixed overlay over scrolled content. */}
      {footerTarget ? createPortal(commitLane, footerTarget) : commitLane}

      <section className="card portion-nutrition" aria-label="Vitamins and minerals for this portion">
        <h2 className="portion-label">Vitamins and minerals</h2>
        {PORTION_MICROS.map(nutrientRow)}
        {(() => {
          const shown = new Set<NutrientId>([...PORTION_SUMMARY, ...PORTION_MICROS]);
          const extraReported = NUTRIENTS
            .filter((n) => !shown.has(n.id) && food.per100g[n.id] != null)
            .map((n) => n.id);
          if (extraReported.length === 0) return null;
          return (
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
          );
        })()}
        <p className="card-body muted-note">Amounts are rounded for display. Values that are not reported stay unknown.</p>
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
          requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".amount-grid input")?.focus());
        }}
        onSaveForLater={() => {
          // Close on THIS write's result, not a stale error flag from the
          // previous render. A failed write keeps the editor and the dialog.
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
