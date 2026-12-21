import { loggedAmountOf, formatRowAmount } from "../../lib/loggedAmount";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useAppState, useDiaryRecovery } from "../../state/AppStateContext";
import { useQuickLogGate } from "../../lib/useQuickLogGate";
import { computeTotals, scaleFood, type NutrientTotal } from "../../lib/nutrition";
import { mealIconSpec, OTHER_MEAL_ID, type DayMealGroup, type MealId } from "../../lib/diaryMeals";
import { useDiaryMeals } from "../../state/useDiaryMeals";
import { formatNumber } from "../../lib/format";
import { mealOf, useFoodResolver } from "../../lib/foods";
import { addDays, relativeLabel } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { readDisclosureState, writeDisclosureState } from "../../lib/disclosureState";
import { ROW_HIGHLIGHT_MS } from "../../lib/logRingMotion";
import {
  loadManualWeightLog,
  mergeWeightSeries,
  BODY_METRICS_EVENT,
  type ManualWeightEntry,
} from "../../lib/bodyMetrics";
import type { CustomFood, DiaryEntry } from "../../lib/storage";
import type { NutrientId } from "../../data/nutrients";
import { WeekStrip } from "../DateNav";
import { ResumeCard } from "../firstmeal/ResumeCard";
import { DayCompletion } from "../DayCompletion";
import { CopyMealSheet } from "../CopyMealSheet";
import { CustomMealSheet } from "../CustomMealSheet";
import { WeightLogSheet } from "../WeightLogSheet";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { selectDiaryTargets } from "../diaryNutrientPreviewModel";
import { EM_DASH, formatGroupedInteger } from "../macroTotalsModel";
import "../../styles/desktop-today-table.css";
import "../../styles/today-meals.css";

/** Today's dense meal table for the desktop and tablet shell (plan W-05, D3-D8).
 *
 *  One native table: a header, one body per meal (`data-meal`), and a
 *  Totals / Goal / Remaining footer. Rows use a roving tabindex, so the whole
 *  table is one Tab stop; Edit / Copy / Delete are inline on hover and focus,
 *  and the More button is always visible. Every action reuses an existing
 *  reducer action, so Delete keeps the app's own Undo. */

type MacroId = "protein" | "carbohydrates" | "totalFat";
const MACROS: { id: MacroId; letter: string; label: string; slug: string }[] = [
  { id: "protein", letter: "P", label: "Protein", slug: "protein" },
  { id: "carbohydrates", letter: "C", label: "Carbohydrates", slug: "carbs" },
  { id: "totalFat", letter: "F", label: "Fat", slug: "fat" },
];

/** A cell value: the number when known, `—` otherwise. `partial` marks a sum
 *  that leaves out at least one food that does not report the value. */
interface Amount {
  value: number | null;
  partial: boolean;
}

interface RowModel {
  entry: DiaryEntry;
  quick: CustomFood | null;
  serving: string;
  energy: number | null;
  macros: Record<MacroId, number | null>;
}

const UNKNOWN: Amount = { value: null, partial: false };

function amountOf(total: NutrientTotal | undefined): Amount {
  if (!total || total.sum == null) return UNKNOWN;
  return { value: total.sum, partial: !total.complete };
}

function formatKcal(value: number | null): string {
  return value == null ? EM_DASH : formatGroupedInteger(Math.round(value));
}

function formatGrams(value: number | null): string {
  return value == null ? EM_DASH : formatNumber(value, "g");
}

function servingOf(entry: DiaryEntry, quick: CustomFood | null): string {
  return quick ? "Custom meal" : formatRowAmount(entry);
}

/** "Thursday, Dec 3" for the selected day. */
function formatDayLabel(dateKey: string): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
}

function percentOfGoal(energy: Amount, goal: number, trackOnly: boolean): number | null {
  if (trackOnly || energy.value == null || !(goal > 0)) return null;
  return Math.round((energy.value / goal) * 100);
}

/** A number cell: the amount, with an at-least mark when the sum is partial. */
function Num({ amount, unit }: { amount: Amount; unit: "kcal" | "g" }) {
  const text = unit === "kcal" ? formatKcal(amount.value) : formatGrams(amount.value);
  return (
    <>
      {amount.partial && amount.value != null ? (
        <>
          <span className="dtt-ge" aria-hidden="true">≥</span>
          <span className="sr-only">at least </span>
        </>
      ) : null}
      {text}
    </>
  );
}

/** Rows of one meal need a stable identity, so a change in another meal leaves
 *  this meal's models (and subtotal memo) alone. */
function sameIds(a: readonly DiaryEntry[], b: readonly DiaryEntry[]): boolean {
  return a.length === b.length && a.every((entry, index) => entry === b[index]);
}

/** After an edit the table unmounts (the portion editor takes the page). It
 *  comes back to the row that was edited, but only soon after: a person who
 *  wandered elsewhere is never pulled onto a row. */
let returnToEntry: { id: string; meal: MealId; until: number } | null = null;
const RETURN_WINDOW_MS = 120_000;

/** While the portion editor (a different screen, mounted by the shell) is open
 *  from a row, the table is gone and cannot own the keyboard. This small
 *  session moves focus onto the editor's heading when it appears and lets
 *  Escape close it through its own Close button (which closes at once, with no
 *  question). It ends when the table is back, or when the editor goes away. */
let editorSession: { stop: () => void } | null = null;
const PLAIN_INPUT_TYPES: ReadonlySet<string> = new Set(["text", "number", "time", "tel", "search"]);

function endEditorSession() {
  editorSession?.stop();
  editorSession = null;
}

function beginEditorSession() {
  endEditorSession();
  const expires = Date.now() + RETURN_WINDOW_MS;
  let seen = false;
  let timer: number | null = null;
  // The shell also keeps a closed Add food dialog (with its own copy of the editor) in the page: only the shown one counts.
  const shown = (selector: string) =>
    [...document.querySelectorAll<HTMLElement>(`.food-detail ${selector}`)].find((el) => !el.closest("dialog:not([open])")) ?? null;
  const heading = () => shown("[data-testid='portion']");
  const stop = () => {
    if (timer != null) window.clearInterval(timer);
    document.removeEventListener("keydown", onKeyDown);
  };
  const poll = () => {
    if (Date.now() > expires) return endEditorSession();
    const node = heading();
    if (!node) {
      if (seen) endEditorSession(); // the editor was closed another way
      return;
    }
    if (!seen) {
      seen = true;
      node.focus({ preventScroll: true });
    }
  };
  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.defaultPrevented || event.repeat) return;
    if (Date.now() > expires || !heading()) return;
    // A native dialog (the measuring guide) owns its own Escape.
    if (document.querySelector("dialog[open]")) return;
    const target = event.target;
    if (target instanceof HTMLElement) {
      // So do a select, a menu, a listbox and a combobox (open, or editable with a popup). A plain
      // text or number field (the Amount box) has no Escape of its own: it closes the editor,
      // exactly like Escape from the heading.
      if (target.closest("select, textarea, [role='menu'], [role='listbox'], [role='combobox'][aria-expanded='true']")) return;
      if (target instanceof HTMLInputElement && (target.getAttribute("role") === "combobox" || target.hasAttribute("aria-autocomplete") || !PLAIN_INPUT_TYPES.has(target.type))) return;
    }
    const close = shown(".food-detail-close");
    if (!close) return;
    event.preventDefault();
    close.click();
  }
  document.addEventListener("keydown", onKeyDown);
  timer = window.setInterval(poll, 40);
  editorSession = { stop };
}

interface FocusRequest {
  /** The row to focus once it is in the table. */
  id?: string;
  /** Where to land if that row never shows up. */
  meal?: MealId;
  until: number;
}

type MenuState = { kind: "row"; id: string } | { kind: "meal"; meal: MealId } | null;

export function DesktopTodayTable({ lead }: { lead?: ReactNode } = {}) {
  const { state, dispatch } = useAppState();
  // Quick Log is Premium-only (quick_log gate): non-Premium taps get the founding note or the upgrade flow.
  const gateQuickLog = useQuickLogGate();
  const recovery = useDiaryRecovery();
  const getFood = useFoodResolver(state.customFoods);
  const { profile, targets: profileTargets } = useNutritionProfile();
  const date = state.selectedDate;
  const titleId = useId();
  const noteId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const focusRequest = useRef<FocusRequest | null>(null);

  const dayEntries = useMemo(() => state.diary.filter((entry) => entry.date === date), [state.diary, date]);
  const diaryMeals = useDiaryMeals();
  // The person's meals: visible ones (even empty), archived ones that have food today, then "Other meal".
  const mealGroups = useMemo(() => diaryMeals.groupsFor(dayEntries), [diaryMeals, dayEntries]);
  const mealEntries = useMealLists(dayEntries, mealGroups);
  const targets = selectDiaryTargets(profile, profileTargets);
  const trackOnly = profile.goal === "track-only";
  const dayTotals = useMemo(() => computeTotals(dayEntries, getFood), [dayEntries, getFood]);

  // The roving row, the open menu, the open meals, and whether the table has focus.
  const [activeId, setActiveId] = useState<string | null>(null);
  const [tableFocused, setTableFocused] = useState(false);
  const [menu, setMenu] = useState<MenuState>(null);
  // Each meal's folded state is remembered across relaunches (one key per meal).
  const [foldChoices, setFoldChoices] = useState<ReadonlyMap<MealId, boolean>>(() => new Map());
  // Per meal id (stable key `desktop-diary-meal:<id>`), read lazily so a meal added later restores its own state too.
  const folded = useMemo(() => {
    const out = new Set<MealId>();
    for (const group of mealGroups) {
      const choice = foldChoices.get(group.id);
      if (choice ?? readDisclosureState(`desktop-diary-meal:${group.id}`, false)) out.add(group.id);
    }
    return out;
  }, [foldChoices, mealGroups]);
  const [copyMeal, setCopyMeal] = useState<MealId | null>(null);
  const [customMeal, setCustomMeal] = useState<{ meal: MealId; editing: { entry: DiaryEntry; food: CustomFood } | null } | null>(null);
  const [weightOpen, setWeightOpen] = useState(false);
  const [manualWeights, setManualWeights] = useState<ManualWeightEntry[]>(() => loadManualWeightLog());
  const sheetOpener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const refresh = () => setManualWeights(loadManualWeightLog());
    window.addEventListener(BODY_METRICS_EVENT, refresh);
    return () => window.removeEventListener(BODY_METRICS_EVENT, refresh);
  }, []);
  const weightSeries = useMemo(() => mergeWeightSeries([], manualWeights), [manualWeights]);

  /* The row a new log created keeps a soft highlight for ROW_HIGHLIGHT_MS. With a
   * `lead` (the score card) the card plays the log-to-ring motion and releases it
   * when it ends; a table on its own has no ring to animate and releases it at once. */
  const [justLogged, setJustLogged] = useState<string | null>(null);
  const highlightTimer = useRef<number | null>(null);
  const pending = state.pendingLogMotion;
  useEffect(() => {
    if (!pending) return;
    if (!lead) dispatch({ type: "dismissLogMotion", id: pending.id });
    if (pending.entry.date !== date) return;
    const id = pending.entry.id;
    setJustLogged(id);
    if (highlightTimer.current != null) window.clearTimeout(highlightTimer.current);
    highlightTimer.current = window.setTimeout(() => setJustLogged((current) => (current === id ? null : current)), ROW_HIGHLIGHT_MS);
  }, [pending, date, dispatch, lead]);
  useEffect(() => () => {
    if (highlightTimer.current != null) window.clearTimeout(highlightTimer.current);
  }, []);

  // Visible rows in meal order (a folded meal's rows are out of the order).
  const visibleIds = useMemo(
    () => mealGroups.filter((group) => !folded.has(group.id)).flatMap((group) => (mealEntries[group.id] ?? []).map((entry) => entry.id)),
    [mealGroups, mealEntries, folded],
  );
  const currentId = activeId && visibleIds.includes(activeId) ? activeId : (visibleIds[0] ?? null);

  const rowElement = useCallback(
    (id: string) => [...(wrapRef.current?.querySelectorAll<HTMLElement>("[data-entry-id]") ?? [])]
      .find((row) => row.dataset.entryId === id) ?? null,
    [],
  );
  const focusRow = useCallback((id: string) => {
    setActiveId(id);
    rowElement(id)?.focus({ preventScroll: false });
  }, [rowElement]);

  // Focus lands where a previous action asked: the next row after a delete,
  // the restored or copied row, or the meal's Add control as the fallback.
  useLayoutEffect(() => {
    const request = focusRequest.current;
    if (!request) return;
    if (Date.now() > request.until) {
      focusRequest.current = null;
      return;
    }
    const row = request.id ? rowElement(request.id) : null;
    if (row) {
      focusRequest.current = null;
      setActiveId(request.id ?? null);
      row.focus();
      return;
    }
    if (request.id && !request.meal) return; // its row has not arrived yet
    focusRequest.current = null;
    const add = request.meal
      ? wrapRef.current?.querySelector<HTMLElement>(`[data-meal="${request.meal}"] [data-add-meal]`)
      : null;
    (add ?? wrapRef.current)?.focus();
  });

  // Back from the portion editor: land on the row that was edited.
  useLayoutEffect(() => {
    endEditorSession();
    const target = returnToEntry;
    if (!target) return;
    returnToEntry = null;
    if (Date.now() > target.until) return;
    const row = rowElement(target.id);
    if (row) {
      setActiveId(target.id);
      row.focus({ preventScroll: true });
      return;
    }
    // The row is gone (changed elsewhere): land on its meal's Add control.
    const add = wrapRef.current?.querySelector<HTMLElement>(`[data-meal="${target.meal}"] [data-add-meal]`);
    (add ?? wrapRef.current)?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const move = (from: string, delta: number | "first" | "last") => {
    if (visibleIds.length === 0) return;
    const index = visibleIds.indexOf(from);
    const next = delta === "first" ? 0 : delta === "last" ? visibleIds.length - 1
      : Math.min(visibleIds.length - 1, Math.max(0, index + delta));
    focusRow(visibleIds[next]);
  };

  const editEntry = (entry: DiaryEntry, opener: HTMLElement | null) => {
    haptic("light");
    const quick = state.customFoods.find((food) => food.id === entry.foodId && food.quickMacro) ?? null;
    if (quick) {
      sheetOpener.current = opener;
      setCustomMeal({ meal: entry.meal, editing: { entry, food: quick } });
      return;
    }
    returnToEntry = { id: entry.id, meal: entry.meal, until: Date.now() + RETURN_WINDOW_MS };
    dispatch({
      type: "openPortion",
      target: { foodId: entry.foodId, meal: entry.meal, entryId: entry.id, presetGrams: entry.grams },
    });
    beginEditorSession();
  };

  const copyEntry = (entry: DiaryEntry) => {
    haptic("light");
    const now = Date.now();
    const id = `entry-${now.toString(36)}-copy-${Math.random().toString(36).slice(2, 7)}`;
    focusRequest.current = { id, meal: entry.meal, until: now + 1500 };
    dispatch({ type: "saveEntries", entries: [{ ...entry, id, addedAt: now }] });
  };

  const removeEntry = (entry: DiaryEntry) => {
    haptic("light");
    // Focus moves to the row below, else above, else the meal's Add control.
    const index = visibleIds.indexOf(entry.id);
    const neighbour = visibleIds[index + 1] ?? visibleIds[index - 1];
    focusRequest.current = { id: neighbour, meal: entry.meal, until: Date.now() + 1500 };
    setMenu(null);
    dispatch({ type: "removeEntry", entryId: entry.id });
  };

  /** Undo of the last delete from the keyboard: the same restore the toast's
   *  button runs. */
  const undoDelete = () => {
    const toast = state.toast;
    if (!toast?.undoEntry) return false;
    const entry = toast.undoEntry;
    const outcome = recovery.restoreEntry(entry, toast.undoCompletedDays);
    if (outcome.ok) focusRequest.current = { id: entry.id, meal: entry.meal, until: Date.now() + 1500 };
    return true;
  };

  const onRowKeyDown = (event: ReactKeyboardEvent<HTMLElement>, entry: DiaryEntry) => {
    if (event.defaultPrevented) return;
    const onRow = event.target === event.currentTarget;
    switch (event.key) {
      case "ArrowDown": move(entry.id, 1); event.preventDefault(); return;
      case "ArrowUp": move(entry.id, -1); event.preventDefault(); return;
      case "Home": if (onRow) { move(entry.id, "first"); event.preventDefault(); } return;
      case "End": if (onRow) { move(entry.id, "last"); event.preventDefault(); } return;
      default:
    }
    if (!onRow || event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key.toLowerCase();
    // A held key repeats keydown. Copy, Delete and Edit are one action per press:
    // holding D or Delete must never copy or remove a second food.
    if (event.repeat && (event.key === "Enter" || key === "e" || key === "d" || event.key === "Delete")) {
      event.preventDefault();
      return;
    }
    if (event.key === "Enter" || key === "e") {
      event.preventDefault();
      editEntry(entry, event.currentTarget);
    } else if (key === "d") {
      event.preventDefault();
      copyEntry(entry);
    } else if (event.key === "Delete") {
      event.preventDefault();
      removeEntry(entry);
    } else if (event.key === "Escape") {
      event.preventDefault();
      wrapRef.current?.focus();
    }
  };

  const onWrapKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "z") {
      if (event.repeat) event.preventDefault();
      else if (undoDelete()) event.preventDefault();
      return;
    }
    // From the table itself (after Escape) the arrows re-enter the rows.
    if (event.target === event.currentTarget && (event.key === "ArrowDown" || event.key === "ArrowUp") && currentId) {
      event.preventDefault();
      focusRow(currentId);
    }
  };

  const repeatYesterday = (meal: MealId) => {
    const yesterday = addDays(date, -1);
    const source = mealOf(state.diary.filter((entry) => entry.date === yesterday), meal);
    if (source.length === 0) return;
    haptic("light");
    const now = Date.now();
    dispatch({
      type: "saveEntries",
      entries: source.map((entry, index) => ({
        id: `entry-${now.toString(36)}-${index}-${Math.random().toString(36).slice(2, 7)}`,
        date,
        foodId: entry.foodId,
        grams: entry.grams,
        ...loggedAmountOf(entry),
        name: entry.name,
        qualifier: entry.qualifier,
        meal,
        addedAt: now + index,
      })),
    });
  };

  const energy = amountOf(dayTotals.totals.energy);
  const dayPercent = percentOfGoal(energy, targets.energy, trackOnly);
  const anyPartial = [dayTotals.totals.energy, ...MACROS.map((macro) => dayTotals.totals[macro.id])]
    .some((total) => total.sum != null && !total.complete);
  const dayLabel = formatDayLabel(date);

  return (
    <div className="dtt" data-testid="today-screen">
      <header className="dtt-head">
        <div className="dtt-heading">
          <p className="dtt-date">{dayLabel}</p>
          <h1 className="mike-page-title mike-today-title" tabIndex={-1}>{relativeLabel(date)}</h1>
        </div>
        <div className="dtt-head-actions">
          <Button variant="secondary" full={false} onClick={() => { void gateQuickLog().then(({ allowed }) => { if (allowed) dispatch({ type: "openQuickLog" }); }); }}>Quick log</Button>
          <Button variant="secondary" full={false} onClick={() => dispatch({ type: "openCustom" })}>Create food</Button>
          <Button variant="secondary" full={false} onClick={(event) => { sheetOpener.current = event.currentTarget; setWeightOpen(true); }}>Log weight</Button>
        </div>
      </header>

      <WeekStrip />
      {lead}

      <ResumeCard />

      <section className="dtt-card" aria-labelledby={titleId}>
        <h2 id={titleId} className="sr-only">Meals for {dayLabel}</h2>
        {/* The focusable, stable region the Add food dialog returns to when its opener is gone. */}
        <div
          ref={wrapRef}
          className="dtt-wrap"
          data-testid="today-meals"
          tabIndex={-1}
          onKeyDown={onWrapKeyDown}
          onFocus={() => setTableFocused(true)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTableFocused(false);
          }}
        >
          <table className="dtt-table" aria-describedby={anyPartial ? noteId : undefined}>
            <thead>
              <tr>
                <th scope="col" className="dtt-th dtt-c-food">Food<span className="dtt-hd-serving"> · serving</span></th>
                <th scope="col" className="dtt-th dtt-c-serving">Serving</th>
                <th scope="col" className="dtt-th dtt-num dtt-c-kcal">kcal</th>
                {MACROS.map((macro) => (
                  <th key={macro.id} scope="col" className={`dtt-th dtt-num dtt-c-macro is-${macro.slug}`}>
                    <abbr title={macro.label}>{macro.letter}<span className="sr-only">, {macro.label.toLowerCase()} in grams</span></abbr>
                  </th>
                ))}
                <th scope="col" className="dtt-th dtt-c-actions"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            {mealGroups.map((group) => {
              const meal = group.id;
              return (
              <MealBody
                key={meal}
                meal={meal}
                label={group.name}
                tag={group.tag}
                isLogTarget={group.isLogTarget}
                entries={mealEntries[meal] ?? []}
                goal={targets.energy}
                trackOnly={trackOnly}
                folded={folded.has(meal)}
                onToggle={() => {
                  const next = !folded.has(meal);
                  writeDisclosureState(`desktop-diary-meal:${meal}`, next);
                  setFoldChoices((current) => new Map(current).set(meal, next));
                }}
                currentId={currentId}
                tableFocused={tableFocused}
                justLogged={justLogged}
                menu={menu}
                setMenu={setMenu}
                onSelect={setActiveId}
                onKeyDown={onRowKeyDown}
                onEdit={editEntry}
                onCopy={copyEntry}
                onRemove={removeEntry}
                onAdd={() => {
                  haptic("light");
                  dispatch({ type: "openSearch", meal });
                }}
                onRepeat={() => { setMenu(null); repeatYesterday(meal); }}
                onCopyFrom={(opener) => { setMenu(null); sheetOpener.current = opener; setCopyMeal(meal); }}
                onCustomMeal={(opener) => { setMenu(null); sheetOpener.current = opener; setCustomMeal({ meal, editing: null }); }}
                onClear={() => {
                  haptic("light");
                  setMenu(null);
                  focusRequest.current = { meal, until: Date.now() + 1500 };
                  dispatch({ type: "clearMealEntries", date, meal });
                }}
                yesterdayCount={menu?.kind === "meal" && menu.meal === meal
                  ? mealOf(state.diary.filter((entry) => entry.date === addDays(date, -1)), meal).length
                  : 0}
              />
              );
            })}
            <Footer totals={dayTotals.totals} targets={targets} trackOnly={trackOnly} percent={dayPercent} />
          </table>
        </div>
        {anyPartial ? (
          <p id={noteId} className="dtt-note">
            ≥ and ≤ mean some foods don&apos;t report that value. {EM_DASH} means none do.
          </p>
        ) : null}
      </section>

      <DayCompletion entries={dayEntries} energy={dayTotals.totals.energy} />

      {/* Sheets render on <body>, like the phone Today. */}
      {createPortal(
        <CopyMealSheet
          open={copyMeal != null}
          targetDate={date}
          targetMeal={copyMeal ?? "breakfast"}
          onClose={() => { setCopyMeal(null); restoreOpener(sheetOpener); }}
        />,
        document.body,
      )}
      {createPortal(
        <CustomMealSheet
          open={customMeal != null}
          meal={customMeal?.meal ?? "breakfast"}
          date={date}
          editingQuick={customMeal?.editing ?? null}
          onClose={() => { setCustomMeal(null); restoreOpener(sheetOpener); }}
        />,
        document.body,
      )}
      {createPortal(
        <WeightLogSheet
          open={weightOpen}
          date={date}
          series={weightSeries}
          onClose={() => { setWeightOpen(false); restoreOpener(sheetOpener); }}
          onSaved={() => setManualWeights(loadManualWeightLog())}
        />,
        document.body,
      )}
    </div>
  );
}

function restoreOpener(opener: { current: HTMLElement | null }) {
  const target = opener.current;
  opener.current = null;
  if (target?.isConnected) window.setTimeout(() => target.focus({ preventScroll: true }), 0);
}

/** One list per meal that keeps its identity until one of its own rows changes. */
function useMealLists(entries: DiaryEntry[], groups: DayMealGroup[]): Record<MealId, DiaryEntry[]> {
  const ref = useRef<Record<string, DiaryEntry[]>>({});
  const next: Record<string, DiaryEntry[]> = {};
  const wanted = new Map(groups.map((group) => [group.id, new Set(group.entryIds)]));
  for (const group of groups) {
    const ids = wanted.get(group.id) as Set<string>;
    const list = entries.filter((entry) => ids.has(entry.id));
    const prior = ref.current[group.id];
    next[group.id] = prior && sameIds(prior, list) ? prior : list;
  }
  ref.current = next;
  return next;
}

interface MealBodyProps {
  meal: MealId;
  label: string;
  /** "Hidden" / "Removed" for an archived meal with food today. */
  tag: string | null;
  /** Only a visible meal takes new food (add button, repeat, copy, custom meal). */
  isLogTarget: boolean;
  entries: DiaryEntry[];
  goal: number;
  trackOnly: boolean;
  folded: boolean;
  onToggle: () => void;
  currentId: string | null;
  tableFocused: boolean;
  justLogged: string | null;
  menu: MenuState;
  setMenu: (menu: MenuState) => void;
  onSelect: (id: string) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>, entry: DiaryEntry) => void;
  onEdit: (entry: DiaryEntry, opener: HTMLElement | null) => void;
  onCopy: (entry: DiaryEntry) => void;
  onRemove: (entry: DiaryEntry) => void;
  onAdd: () => void;
  onRepeat: () => void;
  onCopyFrom: (opener: HTMLElement | null) => void;
  onCustomMeal: (opener: HTMLElement | null) => void;
  onClear: () => void;
  yesterdayCount: number;
}

function MealBody(props: MealBodyProps) {
  const { meal, label, tag, isLogTarget, entries, goal, trackOnly, folded, menu, setMenu } = props;
  const spec = mealIconSpec(meal);
  const isOther = meal === OTHER_MEAL_ID;
  const { state } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const bodyId = useId();
  const empty = entries.length === 0;

  const rows = useMemo<RowModel[]>(() => entries.map((entry) => {
    const quick = state.customFoods.find((food) => food.id === entry.foodId && food.quickMacro) ?? null;
    const food = getFood(entry.foodId);
    const nutrients: Record<NutrientId, number | null> | null = food ? scaleFood(food, entry.grams) : null;
    return {
      entry,
      quick,
      serving: servingOf(entry, quick),
      energy: nutrients?.energy ?? null,
      macros: {
        protein: nutrients?.protein ?? null,
        carbohydrates: nutrients?.carbohydrates ?? null,
        totalFat: nutrients?.totalFat ?? null,
      },
    };
  }), [entries, getFood, state.customFoods]);

  const totals = useMemo(() => computeTotals(entries, getFood).totals, [entries, getFood]);
  const energy = amountOf(totals.energy);
  const percent = percentOfGoal(energy, goal, trackOnly);
  const mealMenuOpen = menu?.kind === "meal" && menu.meal === meal;

  const summary = empty
    ? null
    : `${energy.value == null ? EM_DASH : `${energy.partial ? "≥" : ""}${formatKcal(energy.value)} kcal`}${
      percent != null ? `, ${energy.partial ? "at least " : ""}${percent}% of your goal` : ""}`;

  return (
    <tbody
      className={`dtt-meal${empty ? " is-empty" : ""}${folded ? " is-folded" : ""}`}
      data-meal={meal}
      data-meal-status={tag ? tag.toLowerCase() : isOther ? "other" : undefined}
      aria-label={label}
      id={bodyId}
    >
      <tr className="dtt-gap" aria-hidden="true"><td /></tr>
      <tr className="dtt-meal-head">
        <th scope="rowgroup" className="dtt-c-food">
          <div className="dtt-meal-name">
           <div className="dtt-meal-line">
            {empty ? (
              <>
                <span className="meal-icon dtt-meal-tile" data-slot={spec.slot} aria-hidden="true"><Icon name={spec.icon} size={16} /></span>
                <span className="dtt-meal-title" id={`diary-meal-${meal}`}>{label}</span>
                <span className="dtt-meal-hint"><span className="dtt-wide-only">Nothing logged</span><span className="dtt-narrow-only">Empty</span></span>
              </>
            ) : (
              <button
                type="button"
                className="dtt-fold"
                aria-expanded={!folded}
                aria-controls={bodyId}
                onClick={props.onToggle}
              >
                <Icon name={folded ? "chevronRight" : "chevronDown"} size={16} className="dtt-fold-glyph" />
                <span className="meal-icon dtt-meal-tile" data-slot={spec.slot} aria-hidden="true"><Icon name={spec.icon} size={16} /></span>
                <span className="dtt-meal-title" id={`diary-meal-${meal}`}>{label}</span>
              </button>
            )}
            {tag ? <span className="dtt-meal-tag" data-testid={`meal-tag-${meal}`}>{tag}</span> : null}
            {!empty && percent != null ? (
              <span className="dtt-meal-pct dtt-wide-only" data-testid={`meal-subtotal-${meal}`} aria-hidden="true">
                {energy.partial ? "≥" : ""}{percent}% of goal
              </span>
            ) : null}
            {!empty && summary ? <span className="sr-only">{summary}</span> : null}
           </div>
          </div>
        </th>
        <td className="dtt-c-serving" />
        <td className="dtt-num dtt-c-kcal">
          {empty ? null : <Num amount={energy} unit="kcal" />}
          {!empty && percent != null ? (
            <span className="dtt-pct-sub dtt-narrow-only" aria-hidden="true" title={`${percent}% of your energy goal`}>{percent}%</span>
          ) : null}
        </td>
        {MACROS.map((macro) => (
          <td key={macro.id} className="dtt-num dtt-c-macro">
            {empty ? null : <Num amount={amountOf(totals[macro.id])} unit="g" />}
          </td>
        ))}
        <td className="dtt-c-actions">
          <div className="dtt-actions dtt-meal-actions">
            {!isOther ? <div className="dtt-menu-anchor">
              <button
                type="button"
                className="dtt-btn dtt-more"
                data-testid={`meal-more-${meal}`}
                aria-label={`More options for ${label}`}
                aria-haspopup="menu"
                aria-expanded={mealMenuOpen}
                onClick={() => setMenu(mealMenuOpen ? null : { kind: "meal", meal })}
              >
                <Icon name="more" size={16} />
              </button>
              {mealMenuOpen ? (
                <ActionMenu label={`${label} options`} onClose={() => setMenu(null)}>
                  {isLogTarget && props.yesterdayCount > 0 ? (
                    <MenuItem icon="history" testId={`meal-menu-repeat-${meal}`} onSelect={props.onRepeat}>
                      Repeat yesterday’s {label.toLowerCase()}
                    </MenuItem>
                  ) : null}
                  {isLogTarget ? (
                    <MenuItem icon="copy" testId={`meal-menu-copy-${meal}`} onSelect={(el) => props.onCopyFrom(el)}>
                      Copy from another day…
                    </MenuItem>
                  ) : null}
                  {isLogTarget ? (
                    <MenuItem icon="plus" testId={`meal-menu-custom-${meal}`} onSelect={(el) => props.onCustomMeal(el)}>
                      Add custom meal…
                    </MenuItem>
                  ) : null}
                  {!empty ? (
                    <MenuItem icon="trash" destructive testId={`meal-menu-clear-${meal}`} onSelect={props.onClear}>
                      Clear {label.toLowerCase()}
                    </MenuItem>
                  ) : null}
                </ActionMenu>
              ) : null}
            </div> : null}
            {isLogTarget ? (
              <button
                type="button"
                className="dtt-btn dtt-add"
                data-add-meal
                aria-label={`Add food to ${label}`}
                onClick={props.onAdd}
              >
                <Icon name="plus" size={16} />
              </button>
            ) : null}
          </div>
        </td>
      </tr>
      {rows.map((row) => (
        <FoodRow
          key={row.entry.id}
          row={row}
          label={label}
          hidden={folded}
          roving={props.currentId === row.entry.id}
          /* A meal's ⋯ menu holds focus inside the table, but it is not a row selection: the first row must not light up behind it. */
          selected={props.tableFocused && menu?.kind !== "meal" && props.currentId === row.entry.id}
          justLogged={props.justLogged === row.entry.id}
          menuOpen={menu?.kind === "row" && menu.id === row.entry.id}
          setMenu={setMenu}
          onSelect={props.onSelect}
          onKeyDown={props.onKeyDown}
          onEdit={props.onEdit}
          onCopy={props.onCopy}
          onRemove={props.onRemove}
        />
      ))}
    </tbody>
  );
}

interface FoodRowProps {
  row: RowModel;
  label: string;
  hidden: boolean;
  roving: boolean;
  selected: boolean;
  justLogged: boolean;
  menuOpen: boolean;
  setMenu: (menu: MenuState) => void;
  onSelect: (id: string) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>, entry: DiaryEntry) => void;
  onEdit: (entry: DiaryEntry, opener: HTMLElement | null) => void;
  onCopy: (entry: DiaryEntry) => void;
  onRemove: (entry: DiaryEntry) => void;
}

function FoodRow({ row, label, hidden, roving, selected, justLogged, menuOpen, setMenu, onSelect, onKeyDown, onEdit, onCopy, onRemove }: FoodRowProps) {
  const { entry } = row;
  const moreRef = useRef<HTMLButtonElement>(null);
  // Only the roving row exposes its buttons to Tab, so the table is one stop
  // plus the active row's own controls.
  const tab = roving ? 0 : -1;
  const kcalText = row.energy == null ? EM_DASH : `${formatKcal(row.energy)} kcal`;

  return (
    <tr
      className="dtt-row"
      hidden={hidden}
      tabIndex={tab}
      data-entry-id={entry.id}
      data-selected={selected ? "true" : undefined}
      data-just-logged={justLogged ? "true" : undefined}
      aria-label={`${entry.name}, ${row.serving}, ${kcalText}`}
      aria-keyshortcuts="E D Delete"
      onFocus={() => onSelect(entry.id)}
      onKeyDown={(event) => onKeyDown(event, entry)}
      onClick={(event) => {
        // A click on empty row space selects the row; the buttons act on their own.
        if (event.target === event.currentTarget || !(event.target as HTMLElement).closest("button, [role='menu']")) {
          if (document.activeElement !== event.currentTarget) event.currentTarget.focus();
        }
      }}
      onDoubleClick={(event) => {
        if (!(event.target as HTMLElement).closest("button, [role='menu']")) onEdit(entry, event.currentTarget);
      }}
    >
      <th scope="row" className="dtt-c-food">
        <span className="dtt-food">
          <span className="dtt-name" title={entry.name}>{entry.name}</span>
          <span className="dtt-serving-inline">{row.serving}</span>
        </span>
      </th>
      <td className="dtt-c-serving">{row.serving}</td>
      <td className="dtt-num dtt-c-kcal">{row.energy == null ? EM_DASH : formatKcal(row.energy)}</td>
      {MACROS.map((macro) => (
        <td key={macro.id} className="dtt-num dtt-c-macro">{formatGrams(row.macros[macro.id])}</td>
      ))}
      <td className="dtt-c-actions">
        <div className="dtt-actions">
          <div className="dtt-inline" role="group" aria-label={`Actions for ${entry.name}`}>
            <button type="button" className="dtt-btn" tabIndex={tab} aria-label={`Edit ${entry.name}`} title="Edit (E)"
              onClick={(event) => onEdit(entry, event.currentTarget)}>
              <Icon name="edit" size={16} />
            </button>
            <button type="button" className="dtt-btn" tabIndex={tab} aria-label={`Copy ${entry.name} to ${label}`} title="Copy (D)"
              onClick={() => onCopy(entry)}>
              <Icon name="copy" size={16} />
            </button>
            <button type="button" className="dtt-btn is-delete" tabIndex={tab} aria-label={`Delete ${entry.name}`} title="Delete (Del)"
              onClick={() => onRemove(entry)}>
              <Icon name="trash" size={16} />
            </button>
          </div>
          <div className="dtt-menu-anchor">
            <button
              ref={moreRef}
              type="button"
              className="dtt-btn dtt-more"
              tabIndex={tab}
              aria-label={`More actions for ${entry.name}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenu(menuOpen ? null : { kind: "row", id: entry.id })}
            >
              <Icon name="more" size={16} />
            </button>
            {menuOpen ? (
              <ActionMenu label={`Actions for ${entry.name}`} onClose={() => setMenu(null)}>
                <MenuItem icon="edit" onSelect={(el) => { setMenu(null); onEdit(entry, el); }}>Edit</MenuItem>
                <MenuItem icon="copy" onSelect={() => { setMenu(null); onCopy(entry); }}>Copy</MenuItem>
                <MenuItem icon="trash" destructive onSelect={() => onRemove(entry)}>Delete</MenuItem>
              </ActionMenu>
            ) : null}
          </div>
        </div>
      </td>
    </tr>
  );
}

/** A small menu under its trigger. Arrow keys move, Escape and outside clicks
 *  close, and focus returns to the trigger. */
function ActionMenu({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const menu = ref.current;
    trigger.current = menu?.parentElement?.querySelector<HTMLElement>("[aria-haspopup='menu']") ?? null;
    menu?.querySelector<HTMLElement>("[role='menuitem']")?.focus();
    return () => {
      // Closing from a click on a menu item hands focus on elsewhere; only an
      // Escape or outside close returns it to the trigger.
      if (document.activeElement === document.body || menu?.contains(document.activeElement)) trigger.current?.focus();
    };
  }, []);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const menu = ref.current;
      if (menu && !menu.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [onClose]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = [...(ref.current?.querySelectorAll<HTMLElement>("[role='menuitem']") ?? [])];
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      const step = event.key === "ArrowDown" ? 1 : -1;
      items[(index + step + items.length) % items.length]?.focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      items[event.key === "Home" ? 0 : items.length - 1]?.focus();
    } else if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
      }
      onClose();
    }
  };

  return (
    <div ref={ref} className="dtt-menu" role="menu" aria-label={label} onKeyDown={onKeyDown}>
      {children}
    </div>
  );
}

function MenuItem({ icon, destructive = false, testId, onSelect, children }: {
  icon: "edit" | "copy" | "trash" | "plus" | "history";
  destructive?: boolean;
  testId?: string;
  onSelect: (element: HTMLElement | null) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      className={`dtt-menu-item${destructive ? " is-destructive" : ""}`}
      data-testid={testId}
      onClick={(event) => onSelect(event.currentTarget)}
    >
      <Icon name={icon} size={16} />
      <span>{children}</span>
    </button>
  );
}

/** Totals, Goal and Remaining for the day. Unknown stays `—`; a partial sum is
 *  marked ≥, and the Remaining beside it ≤ (the true figure can only be lower).
 *  Past the goal, a partial overage reads "over by at least" instead. */
function Footer({ totals, targets, trackOnly, percent }: {
  totals: Record<NutrientId, NutrientTotal>;
  targets: { energy: number; protein: number; carbohydrates: number; totalFat: number };
  trackOnly: boolean;
  percent: number | null;
}) {
  const columns: { id: "energy" | MacroId; unit: "kcal" | "g" }[] = [
    { id: "energy", unit: "kcal" },
    ...MACROS.map((macro) => ({ id: macro.id, unit: "g" as const })),
  ];
  const amounts = columns.map((column) => ({ ...column, amount: amountOf(totals[column.id]), goal: targets[column.id] }));
  const partialDay = amounts.some(({ amount }) => amount.partial);
  // "At most" only describes a partial column that is still under its goal.
  const partialUnder = amounts.some(({ amount, goal }) => amount.partial && amount.value != null && !trackOnly && goal - amount.value >= 0);

  return (
    <tfoot>
      <tr className="dtt-gap" aria-hidden="true"><td /></tr>
      <tr className="dtt-foot-row is-totals">
        <th scope="row" className="dtt-c-food">
          Totals{" "}
          {percent != null ? <span className="dtt-foot-sub dtt-wide-only">{totals.energy.complete ? "" : "≥"}{percent}% of goal</span> : null}
          {partialDay ? <span className="dtt-foot-sub dtt-narrow-only">partial</span> : null}
        </th>
        <td className="dtt-c-serving" />
        {amounts.map(({ id, unit, amount }) => (
          <td key={id} className={`dtt-num ${id === "energy" ? "dtt-c-kcal" : "dtt-c-macro"}`}><Num amount={amount} unit={unit} /></td>
        ))}
        <td className="dtt-c-actions" />
      </tr>
      <tr className="dtt-foot-row">
        <th scope="row" className="dtt-c-food">
          Goal{" "}
          {trackOnly ? <span className="dtt-foot-sub">Tracking only</span> : null}
        </th>
        <td className="dtt-c-serving" />
        {amounts.map(({ id, unit, goal }) => (
          <td key={id} className={`dtt-num ${id === "energy" ? "dtt-c-kcal" : "dtt-c-macro"}`}>
            {trackOnly ? EM_DASH : unit === "kcal" ? formatKcal(goal) : formatGrams(goal)}
          </td>
        ))}
        <td className="dtt-c-actions" />
      </tr>
      <tr className="dtt-foot-row">
        <th scope="row" className="dtt-c-food">
          Remaining{" "}
          {partialUnder ? <span className="dtt-foot-sub dtt-narrow-only">at most</span> : null}
        </th>
        <td className="dtt-c-serving" />
        {amounts.map(({ id, unit, amount, goal }) => {
          const left = trackOnly || amount.value == null ? null : goal - amount.value;
          const over = left != null && left < 0;
          return (
            <td key={id} className={`dtt-num ${id === "energy" ? "dtt-c-kcal" : "dtt-c-macro"}${over ? " is-over" : ""}`}>
              {left == null ? EM_DASH : (
                <>
                  {over ? (
                    // Over the goal already: a partial total can only be higher, so the
                    // overage is a lower bound. Said in words, never a ≤ beside a minus.
                    <span className="dtt-over">
                      over by {amount.partial ? "at least " : ""}
                      <span className="dtt-over-amount">{unit === "kcal" ? formatKcal(-left) : formatGrams(-left)}</span>
                    </span>
                  ) : (
                    <>
                      {amount.partial ? <><span className="dtt-ge" aria-hidden="true">≤</span><span className="sr-only">at most </span></> : null}
                      {unit === "kcal" ? formatKcal(left) : formatGrams(left)}
                    </>
                  )}
                </>
              )}
            </td>
          );
        })}
        <td className="dtt-c-actions">{partialDay ? <span className="sr-only">Some totals are partial.</span> : null}</td>
      </tr>
    </tfoot>
  );
}
