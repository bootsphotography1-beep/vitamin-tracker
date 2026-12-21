/* Log Supplement (phone): type a supplement, Mike fills in what it is, the person enters the dose in any unit.
 *
 * Two panes in one tall MotionSheet:
 *   search  the typed name, autocomplete ranked by what this person logs most (lib/supplements/search.ts),
 *           popular picks when empty, and "Add “…”" for anything Mike does not know.
 *   dose    amount + unit (mcg, mg, g, IU, capsules, mL …), the strength of one capsule or mL where the unit
 *           needs it, and what the dose adds to the day.
 *
 * Rows are ordinary diary entries (`supp-…` food ids, logged under Snacks) built by lib/supplements/foods.ts,
 * so totals, sync and undo work as for food. Every motion here is an S-curve (slow in, quick through the middle,
 * slow out): see styles/log-supplement.css.
 */

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { NUTRIENT_MAP, type NutrientId } from "../../data/nutrients";
import { formatNumber, lowerInSentence, t, useT } from "../../i18n";
import { formatShort, todayKey } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import type { DiaryEntry } from "../../lib/storage";
import {
  basisToStrength,
  buildSupplementEntry,
  countLabel,
  defaultStrength,
  doseToBasis,
  draftFromEntry,
  formatSupplementDose,
  hasExactMatch,
  isCountUnit,
  isFreeform,
  isManualNutrientDef,
  isSupplementEntry,
  manualNutrientDef,
  MANUAL_NUTRIENTS,
  ML_UNIT,
  needsStrength,
  nutrientsAdded,
  OTHER_SUPPLEMENT_DEF,
  parseSupplementQuery,
  searchSupplements,
  strengthUnitsFor,
  supplementHistory,
  unitFor,
  unitsFor,
  type NutrientAdded,
  type SupplementDef,
  type SupplementDraft,
  type SupplementResult,
} from "../../lib/supplements";
import { closeSupplementSheet, useSupplementSheet, type SupplementSheetRequest } from "../../lib/supplements/sheetStore";
import { useAppState } from "../../state/AppStateContext";
import { InlineReveal } from "../motion/InlineReveal";
import { MotionSheet } from "../motion/MotionSheet";
import { Icon } from "../ui/Icon";
import "../../styles/log-supplement.css";

/* ------------------------------------------------------------------ helpers */

/** "5000", "5,000", "2.5" and "2,5" all read as the number meant. Null when it is not a positive number. */
export function parseDoseAmount(text: string): number | null {
  const raw = text.trim().replace(/\s+/g, "");
  if (!raw) return null;
  const grouped = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw);
  const normal = grouped ? raw.replace(/,/g, "") : raw.replace(",", ".");
  if (!/^\d*\.?\d+$|^\d+\.$/.test(normal)) return null;
  const value = Number(normal);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function amountText(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return "";
  return String(Math.round(value * 10000) / 10000);
}

/** The name a manual entry is logged under: what was typed, without a dose typed after it. */
export function manualNameFrom(raw: string): string {
  let name = raw.trim().replace(/\s+/g, " ");
  const parsed = parseSupplementQuery(name);
  if (parsed.dose) {
    name = name
      .replace(/\s*\d[\d.,]*\s*[a-zA-Zµμ.]*\s*$/u, "")
      .replace(/^\d[\d.,]*\s*(?:caps?|capsules?|softgels?|tabs?|tablets?|pills?|gumm(?:y|ies)|drops?|scoops?|packets?|servings?)?\s+/iu, "")
      .trim();
  }
  if (!name) name = raw.trim();
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export interface DraftState {
  def: SupplementDef;
  name: string;
  /** A supplement Mike does not list: the name is editable and the person picks what it counts toward. */
  manual: boolean;
  amount: string;
  unit: string;
  strengthAmount: string;
  strengthUnit: string;
}

function preferredStrengthUnit(def: SupplementDef): string {
  const units = strengthUnitsFor(def);
  if (def.kind !== "nutrient") return "";
  return units.some((u) => u.id === def.strength.unit) ? def.strength.unit : units[0]?.id ?? "";
}

/** Map a unit typed with the name ("5000 iu", "2 caps") onto one this supplement offers. */
function unitForTyped(def: SupplementDef, typed: string | null): string | null {
  if (!typed) return null;
  if (unitFor(def, typed)) return typed;
  if (typed === "IU") return unitsFor(def).find((u) => u.kind === "iu")?.id ?? null;
  if (isCountUnit(typed)) {
    // "caps" of a supplement sold as softgels: its own form is the closest count unit.
    return unitsFor(def).find((u) => u.kind === "count")?.id ?? null;
  }
  return null;
}

function withStrength(state: Omit<DraftState, "strengthAmount" | "strengthUnit">, keep?: Pick<DraftState, "strengthAmount" | "strengthUnit">): DraftState {
  const preset = defaultStrength(state.def, state.unit);
  if (preset) return { ...state, strengthAmount: amountText(preset.amount), strengthUnit: preset.unit };
  const unit = keep && strengthUnitsFor(state.def).some((u) => u.id === keep.strengthUnit) ? keep.strengthUnit : preferredStrengthUnit(state.def);
  return { ...state, strengthAmount: keep?.strengthAmount ?? "", strengthUnit: unit };
}

/** The draft after a new unit is picked. A strength the person typed for one count unit carries over to another
 *  (softgels -> capsules of the same bottle); an untouched default follows the new unit (D3 drops are 1000 IU). */
export function draftWithUnit(draft: DraftState, unit: string): DraftState {
  const base = { def: draft.def, name: draft.name, manual: draft.manual, amount: draft.amount, unit };
  const preset = defaultStrength(draft.def, draft.unit);
  const untouched = !draft.strengthAmount
    || (preset !== null && draft.strengthAmount === amountText(preset.amount) && draft.strengthUnit === preset.unit);
  if (isCountUnit(draft.unit) && isCountUnit(unit) && !untouched) {
    return { ...base, strengthAmount: draft.strengthAmount, strengthUnit: draft.strengthUnit };
  }
  return withStrength(base, draft);
}

/** The draft a picked result opens with: the person's usual dose, else a dose typed with the name, else the
 *  catalog's typical dose. */
function draftForResult(result: SupplementResult, rawQuery: string): DraftState {
  const { def } = result;
  const usual = result.history?.usual;
  if (usual && unitFor(def, usual.unit)) {
    const base = { def, name: result.name, manual: isFreeform(def) || isManualNutrientDef(def), amount: amountText(usual.amount), unit: usual.unit };
    if (needsStrength(def, usual.unit)) {
      const strengthUnit = preferredStrengthUnit(def);
      const strength = strengthUnit ? basisToStrength(def, usual.basisPerUnit, strengthUnit) : null;
      if (strength) return { ...base, strengthAmount: amountText(strength.amount), strengthUnit: strength.unit };
    }
    return withStrength(base);
  }
  const typed = parseSupplementQuery(rawQuery).dose;
  const typedUnit = typed ? unitForTyped(def, typed.unit) : null;
  const amount = typed && (typedUnit || !typed.unit) ? typed.amount : def.dose.amount;
  const unit = typed && typedUnit ? typedUnit : def.dose.unit;
  return withStrength({ def, name: result.name, manual: false, amount: amountText(amount), unit });
}

function manualDraft(rawQuery: string): DraftState {
  const typed = parseSupplementQuery(rawQuery).dose;
  const def = OTHER_SUPPLEMENT_DEF;
  const unit = (typed && unitForTyped(def, typed.unit)) ?? def.dose.unit;
  return withStrength({
    def,
    name: manualNameFrom(rawQuery),
    manual: true,
    amount: amountText(typed?.amount ?? def.dose.amount),
    unit,
  });
}

function draftForEntry(entry: DiaryEntry): DraftState | null {
  const draft = draftFromEntry(entry);
  if (!draft) return null;
  const strength = draft.strength;
  return {
    def: draft.def,
    name: draft.name,
    manual: isFreeform(draft.def) || isManualNutrientDef(draft.def),
    amount: amountText(draft.amount),
    unit: draft.unit,
    strengthAmount: strength ? amountText(strength.amount) : "",
    strengthUnit: strength?.unit ?? preferredStrengthUnit(draft.def),
  };
}

function toDraft(state: DraftState): SupplementDraft {
  const amount = parseDoseAmount(state.amount) ?? Number.NaN;
  const strengthAmount = parseDoseAmount(state.strengthAmount);
  return {
    def: state.def,
    name: state.name,
    amount,
    unit: state.unit,
    strength: needsStrength(state.def, state.unit) && strengthAmount !== null && state.strengthUnit
      ? { amount: strengthAmount, unit: state.strengthUnit }
      : null,
  };
}

function focusAmount(input: HTMLInputElement | null) {
  if (!input) return;
  input.focus({ preventScroll: true });
  input.select?.();
}

/** A unit as the reader sees it: count words in their language, symbols as they are. */
function shownUnit(unit: { id: string; label: string }): string {
  return isCountUnit(unit.id) ? countLabel(unit.id, 2) : t(unit.label);
}

function unitLabel(def: SupplementDef, unitId: string): string {
  const unit = unitFor(def, unitId);
  return unit ? shownUnit(unit) : unitId;
}

/** The strength field's label: "1 mL has", "Each softgel has", "Each IU has". */
function oneUnitHasLabel(unitId: string): string {
  if (unitId === ML_UNIT) return t("1 mL has");
  const word = isCountUnit(unitId) ? countLabel(unitId, 1) : unitId;
  return t("Each {unit} has", { unit: word });
}

function resultSubline(result: SupplementResult): string {
  const history = result.history;
  if (history) {
    const usual = formatSupplementDose(history.usual.amount, history.usual.unit);
    return t("Your usual · {dose} · logged {count}×", { dose: usual, count: history.count });
  }
  if (isManualNutrientDef(result.def)) {
    const nutrient = (result.def as { nutrient: NutrientId }).nutrient;
    return t("Counts toward {nutrient}", { nutrient: lowerInSentence(t(NUTRIENT_MAP[nutrient].label)) });
  }
  if (isFreeform(result.def)) return t("Your own supplement");
  return result.def.detail ?? (result.def.group === "mineral" ? t("Mineral") : result.def.group === "vitamin" ? t("Vitamin") : t("Supplement"));
}

function tidyAmount(value: number): string {
  const abs = Math.abs(value);
  const digits = abs >= 100 ? 0 : abs >= 10 ? 1 : abs >= 1 ? 2 : 3;
  return formatNumber(Math.round(value * 10 ** digits) / 10 ** digits, { maximumFractionDigits: digits });
}

/* ------------------------------------------------------------------ the inline picker (one quiet dropdown) */

interface PickerOption {
  id: string;
  label: string;
  note?: string;
}

function InlinePicker({
  label,
  value,
  valueLabel,
  options,
  open,
  onOpenChange,
  onPick,
  testId,
}: {
  label: string;
  value: string;
  valueLabel: string;
  options: readonly PickerOption[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (id: string) => void;
  testId: string;
}) {
  const t = useT();
  const listId = useId();
  return (
    <div className="supp-picker" data-open={open ? "true" : undefined}>
      <button
        type="button"
        className="supp-picker-button"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={t("{label}: {value}", { label, value: valueLabel })}
        data-testid={testId}
        onClick={() => {
          haptic("selection");
          onOpenChange(!open);
        }}
      >
        <span className="supp-picker-value">{valueLabel}</span>
        <Icon name="chevronDown" size={16} className="supp-picker-chevron" />
      </button>
      <div className="supp-reveal" id={listId}>
        <InlineReveal>
          {open ? (
            <div className="supp-picker-list" role="radiogroup" aria-label={label}>
              {options.map((option, index) => (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={option.id === value}
                  className="supp-picker-option"
                  style={{ "--supp-i": Math.min(index, 8) } as CSSProperties}
                  data-testid={`${testId}-${option.id}`}
                  onClick={() => {
                    haptic("selection");
                    onPick(option.id);
                    onOpenChange(false);
                  }}
                >
                  <span className="supp-picker-option-text">
                    <span>{option.label}</span>
                    {option.note ? <small>{option.note}</small> : null}
                  </span>
                  {option.id === value ? <Icon name="check" size={16} /> : null}
                </button>
              ))}
            </div>
          ) : null}
        </InlineReveal>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ the sheet */

/** The one Log Supplement sheet of the phone shell. Opened through lib/supplements/sheetStore.ts. */
export function LogSupplementHost() {
  const { open, seq, request } = useSupplementSheet();
  return <LogSupplementSheet open={open} request={request} key={seq} onClose={closeSupplementSheet} />;
}

export function LogSupplementSheet({
  open,
  request,
  onClose,
}: {
  open: boolean;
  request: SupplementSheetRequest | null;
  onClose: () => void;
}) {
  const t = useT();
  const titleId = useId();
  const { state, dispatch } = useAppState();
  const editing = useMemo(
    () => (request?.entryId ? state.diary.find((e) => e.id === request.entryId && isSupplementEntry(e)) ?? null : null),
    // Only the row as it was when the sheet opened: a save while closing must not swap the form under the hand.
    [request],
  );
  const initialDraft = useMemo(() => {
    if (editing) return draftForEntry(editing);
    if (!request?.pickKey) return null;
    // Opened from a suggestion (Quick Log): start on that supplement's dose, the typed dose filled in.
    const typed = request.query ?? "";
    const found = searchSupplements(typed, { history: supplementHistory(state.diary), limit: 20 }).find((r) => r.key === request.pickKey);
    return found ? draftForResult(found, typed) : null;
  }, [editing, request]);
  const [pane, setPane] = useState<"search" | "dose">(initialDraft ? "dose" : "search");
  const [query, setQuery] = useState(() => request?.query ?? (editing ? editing.name : ""));
  const [draft, setDraft] = useState<DraftState | null>(initialDraft);
  const [picker, setPicker] = useState<"unit" | "strength" | "nutrient" | null>(null);
  const [attempted, setAttempted] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  useKeepFieldVisible(open);
  const date = editing?.date ?? state.selectedDate ?? todayKey();
  const dayLabel = date === todayKey() ? t("today") : formatShort(date);

  const history = useMemo(() => supplementHistory(state.diary), [state.diary]);
  const results = useMemo(() => searchSupplements(query, { history, limit: 8 }), [query, history]);
  const trimmed = query.trim();
  const showManual = trimmed.length > 0 && !hasExactMatch(query, results);

  // The search field takes focus as the sheet opens (inside the opening tap, so iOS raises the keyboard). Opened
  // on a dose (a Quick Log suggestion), the amount takes it instead; an edit leaves the keyboard down.
  useLayoutEffect(() => {
    if (!open) return;
    if (pane === "search") searchRef.current?.focus({ preventScroll: true });
    else if (!editing) focusAmount(amountRef.current);
    // Only on open: a pane change moves focus itself.
  }, [open]);

  const pick = useCallback((next: DraftState) => {
    haptic("selection");
    setDraft(next);
    setPicker(null);
    setAttempted(false);
    setPane("dose");
    // Straight on to the amount, selected so typing replaces it. The keyboard stays up (the search field had it),
    // and the dose pane is out of `inert` by the next frame.
    window.requestAnimationFrame(() => focusAmount(amountRef.current));
  }, []);

  const backToSearch = useCallback(() => {
    haptic("selection");
    setPicker(null);
    setPane("search");
    window.requestAnimationFrame(() => searchRef.current?.focus({ preventScroll: true }));
  }, []);

  const dose = draft ? toDraft(draft) : null;
  const converted = draft && dose ? doseToBasis(draft.def, { amount: dose.amount, unit: dose.unit, strength: dose.strength }) : null;
  const added: NutrientAdded[] = draft && converted?.ok ? nutrientsAdded(draft.def, converted.basis) : [];
  const amountValid = dose ? Number.isFinite(dose.amount) && dose.amount > 0 : false;
  const nameValid = !!draft && draft.name.trim().length > 0;
  const strengthMissing = !!draft && amountValid && converted?.ok === false && converted.reason === "strength";

  function save(withoutNutrients = false) {
    setAttempted(true);
    if (!draft || !dose) return;
    const built = buildSupplementEntry(dose, {
      id: editing?.id,
      date,
      addedAt: editing?.addedAt ?? Date.now(),
      withoutNutrients,
    });
    if (!built.ok) {
      haptic("warning");
      if (built.reason === "amount") amountRef.current?.focus({ preventScroll: true });
      return;
    }
    haptic("success");
    const entry = editing ? { ...editing, ...built.entry, id: editing.id } : built.entry;
    if (editing) {
      dispatch({ type: "saveEntry", entry });
    } else if (request?.source === "quick-log") {
      // Quick Log stays open behind the sheet: no trip back to Today.
      dispatch({ type: "saveEntries", entries: [entry] });
      request.onLogged?.(entry);
    } else {
      dispatch({ type: "saveEntry", entry });
      request?.onLogged?.(entry);
    }
    onClose();
  }

  function remove() {
    if (!editing) return;
    haptic("light");
    dispatch({ type: "removeEntry", entryId: editing.id });
    onClose();
  }

  const title = editing ? t("Edit supplement") : t("Log supplement");
  const showBack = pane === "dose" && !editing;
  const units = draft ? unitsFor(draft.def) : [];
  const strengthUnits = draft ? strengthUnitsFor(draft.def) : [];
  const showStrength = !!draft && needsStrength(draft.def, draft.unit);
  const manualNutrient = draft && draft.def.kind === "nutrient" && isManualNutrientDef(draft.def) ? draft.def.nutrient : null;

  // A pane that is not showing keeps its last frame for the crossfade but takes no focus or taps.
  const inactive = { inert: "" } as Record<string, string>;

  // Built even while the dose pane shows, so the search pane keeps its frame through the crossfade.
  let searchList: ReactNode = null;
  {
    const mine = results.filter((r) => r.history);
    const rest = results.filter((r) => !r.history);
    const row = (result: SupplementResult, index: number) => (
      <li key={result.key} className="supp-result" style={{ "--supp-i": Math.min(index, 8) } as CSSProperties}>
        <button
          type="button"
          className="supp-result-button"
          data-testid={`supp-result-${result.key}`}
          onClick={() => pick(draftForResult(result, query))}
        >
          <span className="supp-tile" data-group={result.def.group} aria-hidden="true"><Icon name="pill" size={20} /></span>
          <span className="supp-result-text">
            <span className="supp-result-name">{result.name}</span>
            <span className="supp-result-sub">{resultSubline(result)}</span>
          </span>
          <Icon name="chevronRight" size={16} className="supp-result-chevron" />
        </button>
      </li>
    );
    searchList = (
      <>
        {mine.length > 0 ? (
          <>
            <h3 className="supp-group-label">{trimmed ? t("You log these") : t("Your supplements")}</h3>
            <ul className="supp-results" aria-label={t("Your supplements")}>{mine.map(row)}</ul>
          </>
        ) : null}
        {rest.length > 0 ? (
          <>
            {mine.length > 0 || !trimmed ? <h3 className="supp-group-label">{trimmed ? t("More matches") : t("Popular")}</h3> : null}
            <ul className="supp-results" aria-label={trimmed ? t("Matches") : t("Popular supplements")}>{rest.map((r, i) => row(r, i + mine.length))}</ul>
          </>
        ) : null}
        {trimmed && results.length === 0 ? (
          <p className="supp-empty" role="status">{t("Mike doesn’t list “{name}” yet. Add it with your own dose.", { name: manualNameFrom(query) })}</p>
        ) : null}
        {showManual ? (
          <button type="button" className="supp-manual" data-testid="supp-add-manual" onClick={() => pick(manualDraft(query))}>
            <span className="supp-tile supp-tile--add" aria-hidden="true"><Icon name="plus" size={20} /></span>
            <span className="supp-result-text">
              <span className="supp-result-name">{t("Add “{name}”", { name: manualNameFrom(query) })}</span>
              <span className="supp-result-sub">{t("Enter the dose from your label")}</span>
            </span>
          </button>
        ) : null}
      </>
    );
  }

  return (
    <MotionSheet
      open={open}
      onClose={onClose}
      size="tall"
      className="supp-sheet-root v7"
      aria-labelledby={titleId}
      data-testid="log-supplement-sheet"
    >
      <div className="supp-head">
        {/* Always mounted so the title never jumps sideways when the pane changes; the slot's
            width animates instead. Hidden from tab order and VoiceOver while closed. */}
        <span className="supp-head-back-slot" data-shown={showBack}>
          <button
            type="button"
            className="supp-head-back"
            onClick={backToSearch}
            aria-label={t("Back to search")}
            aria-hidden={showBack ? undefined : true}
            tabIndex={showBack ? 0 : -1}
          >
            <Icon name="chevronLeft" size={20} />
          </button>
        </span>
        <h2 id={titleId} className="supp-title">{title}</h2>
        <button type="button" className="supp-head-close" aria-label={t("Close")} onClick={onClose}>
          <Icon name="close" size={16} />
        </button>
      </div>

      <div className="supp-stage" data-pane={pane}>
        {/* ---------------- search ---------------- */}
        <div className="supp-pane supp-pane--search" data-active={pane === "search" ? "true" : "false"} {...(pane === "search" ? {} : inactive)}>
          <label className="supp-search">
            <Icon name="search" size={16} />
            <span className="ms-sr-only">{t("Supplement or vitamin")}</span>
            <input
              ref={searchRef}
              type="search"
              value={query}
              placeholder={t("Vitamin D3, magnesium, fish oil…")}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="go"
              maxLength={80}
              data-testid="supp-search-input"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                if (results[0] && (trimmed || results[0].history)) pick(draftForResult(results[0], query));
                else if (trimmed) pick(manualDraft(query));
              }}
            />
            {query ? (
              <button type="button" className="supp-search-clear" aria-label={t("Clear")} onClick={() => { setQuery(""); searchRef.current?.focus({ preventScroll: true }); }}>
                <Icon name="close" size={16} />
              </button>
            ) : null}
          </label>
          <div className="supp-search-results" data-testid="supp-results">{searchList}</div>
        </div>

        {/* ---------------- dose ---------------- */}
        <div className="supp-pane supp-pane--dose" data-active={pane === "dose" ? "true" : "false"} {...(pane === "dose" ? {} : inactive)}>
          {draft ? (
            <>
              <div className="supp-dose-scroll">
              <div className="supp-picked">
                <span className="supp-tile" data-group={draft.def.group} aria-hidden="true"><Icon name="pill" size={20} /></span>
                {draft.manual ? (
                  <label className="supp-name-field">
                    <span className="supp-field-label">{t("Name")}</span>
                    <input
                      value={draft.name}
                      maxLength={80}
                      autoComplete="off"
                      enterKeyHint="next"
                      data-testid="supp-name-input"
                      onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    />
                  </label>
                ) : (
                  <span className="supp-result-text">
                    <span className="supp-picked-name" data-testid="supp-picked-name">{draft.name}</span>
                    {draft.def.detail ? <span className="supp-result-sub">{draft.def.detail}</span> : null}
                  </span>
                )}
              </div>
              {attempted && !nameValid ? <p className="supp-error" role="alert">{t("Add a name for this supplement.")}</p> : null}

              {draft.manual ? (
                <div className="supp-field">
                  <span className="supp-field-label" id={`${titleId}-counts`}>{t("Counts toward")}</span>
                  <InlinePicker
                    label={t("Counts toward")}
                    value={manualNutrient ?? "none"}
                    valueLabel={manualNutrient ? t(NUTRIENT_MAP[manualNutrient].label) : t("No tracked nutrient")}
                    options={[
                      { id: "none", label: t("No tracked nutrient"), note: t("Logged, not counted in your totals") },
                      ...MANUAL_NUTRIENTS.map((id) => ({ id, label: t(NUTRIENT_MAP[id].label) })),
                    ]}
                    open={picker === "nutrient"}
                    onOpenChange={(next) => setPicker(next ? "nutrient" : null)}
                    onPick={(id) => {
                      const def = id === "none" ? OTHER_SUPPLEMENT_DEF : manualNutrientDef(id as NutrientId);
                      const unit = unitFor(def, draft.unit) ? draft.unit : def.dose.unit;
                      setDraft(withStrength({ def, name: draft.name, manual: true, amount: draft.amount, unit }, draft));
                    }}
                    testId="supp-nutrient"
                  />
                </div>
              ) : null}

              <div className="supp-field">
                <label className="supp-field-label" htmlFor={`${titleId}-amount`}>{t("Dose")}</label>
                <div className="supp-dose-row">
                  <input
                    id={`${titleId}-amount`}
                    ref={amountRef}
                    className="supp-amount"
                    inputMode="decimal"
                    enterKeyHint="done"
                    autoComplete="off"
                    value={draft.amount}
                    aria-invalid={attempted && !amountValid ? true : undefined}
                    data-testid="supp-amount-input"
                    onChange={(e) => setDraft({ ...draft, amount: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        (e.target as HTMLInputElement).blur();
                      }
                    }}
                  />
                  <InlinePicker
                    label={t("Unit")}
                    value={draft.unit}
                    valueLabel={unitLabel(draft.def, draft.unit)}
                    options={units.map((u) => ({ id: u.id, label: shownUnit(u), note: u.note }))}
                    open={picker === "unit"}
                    onOpenChange={(next) => setPicker(next ? "unit" : null)}
                    onPick={(unit) => setDraft(draftWithUnit(draft, unit))}
                    testId="supp-unit"
                  />
                </div>
                {attempted && !amountValid ? <p className="supp-error" role="alert">{t("Enter how much you took.")}</p> : null}
              </div>

              <div className="supp-reveal">
                <InlineReveal>
                  {showStrength ? (
                    <div className="supp-field supp-strength">
                      <label className="supp-field-label" htmlFor={`${titleId}-strength`}>{oneUnitHasLabel(draft.unit)}</label>
                      <div className="supp-dose-row">
                        <input
                          id={`${titleId}-strength`}
                          className="supp-amount"
                          inputMode="decimal"
                          enterKeyHint="done"
                          autoComplete="off"
                          placeholder={t("From the label")}
                          value={draft.strengthAmount}
                          data-testid="supp-strength-input"
                          onChange={(e) => setDraft({ ...draft, strengthAmount: e.target.value })}
                        />
                        <InlinePicker
                          label={t("Strength unit")}
                          value={draft.strengthUnit}
                          valueLabel={unitLabel(draft.def, draft.strengthUnit)}
                          options={strengthUnits.map((u) => ({ id: u.id, label: shownUnit(u), note: u.note }))}
                          open={picker === "strength"}
                          onOpenChange={(next) => setPicker(next ? "strength" : null)}
                          onPick={(strengthUnit) => setDraft({ ...draft, strengthUnit })}
                          testId="supp-strength-unit"
                        />
                      </div>
                      {defaultStrength(draft.def, draft.unit) ? (
                        <p className="supp-hint">{draft.unit === ML_UNIT
                          ? t("Typical for a liquid. Check your label.")
                          : isCountUnit(draft.unit)
                            ? t("Typical for one {unit}. Check your label.", { unit: countLabel(draft.unit, 1) })
                            : t("Typical for one unit. Check your label.")}</p>
                      ) : null}
                    </div>
                  ) : null}
                </InlineReveal>
              </div>

              <section className="supp-adds" aria-live="polite" data-testid="supp-adds">
                <h3 className="supp-adds-title">{t("Adds to {day}", { day: dayLabel })}</h3>
                {strengthMissing ? (
                  <p className="supp-adds-note">
                    {draft.unit === ML_UNIT
                      ? t("Mike doesn’t know how much is in 1 mL of this. Add the amount per mL from the label, or log it without nutrients.")
                      : isCountUnit(draft.unit)
                        ? t("Add how much is in one {unit} to count it.", { unit: countLabel(draft.unit, 1) })
                        : t("Add how much is in one unit to count it.")}
                  </p>
                ) : isFreeform(draft.def) ? (
                  <p className="supp-adds-note">{t("Logged as {dose}. Pick a nutrient above to count it in your totals.", { dose: formatSupplementDose(parseDoseAmount(draft.amount) ?? 0, draft.unit) })}</p>
                ) : added.length === 0 ? (
                  <p className="supp-adds-note">
                    {converted?.ok ? t("No nutrients Mike tracks. It is still logged.") : t("Enter a dose to see what it adds.")}
                  </p>
                ) : (
                  <ul className="supp-adds-list">
                    {added.slice(0, 5).map((n) => (
                      <li key={n.id}>
                        <span className="supp-adds-label">{t(n.label)}</span>
                        <span className="supp-adds-amount">{t("{amount} {unit}", { amount: tidyAmount(n.amount), unit: n.unit })}</span>
                        <span className="supp-adds-dv">{n.dvPct !== null ? t("{percent}% DV", { percent: formatNumber(n.dvPct) }) : ""}</span>
                      </li>
                    ))}
                    {added.length > 5 ? <li className="supp-adds-more">{t("{count, plural, one {+# more nutrient} other {+# more nutrients}}", { count: added.length - 5 })}</li> : null}
                  </ul>
                )}
                {draft.def.kind === "blend" && draft.def.typical && added.length > 0 ? (
                  <p className="supp-hint">{draft.def.typical}</p>
                ) : null}
              </section>
              </div>

              <div className="supp-footer">
                {strengthMissing ? (
                  <button type="button" className="supp-secondary" data-testid="supp-log-without" onClick={() => save(true)}>
                    {t("Log without nutrients")}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="supp-primary"
                  data-testid="supp-save"
                  aria-disabled={!amountValid || !nameValid || strengthMissing ? true : undefined}
                  onClick={() => save(false)}
                >
                  {editing ? t("Save changes") : t("Log supplement")}
                </button>
                {editing ? (
                  <button type="button" className="supp-delete" data-testid="supp-delete" onClick={remove}>
                    <Icon name="trash" size={16} /> {t("Delete {name}", { name: editing.name })}
                  </button>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </MotionSheet>
  );
}

/** A focused field must not hide behind the keyboard when the visible viewport shrinks. */
export function useKeepFieldVisible(open: boolean) {
  useEffect(() => {
    if (!open || typeof window === "undefined" || !window.visualViewport) return;
    const viewport = window.visualViewport;
    const onResize = () => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && active.closest(".supp-sheet-root")) active.scrollIntoView?.({ block: "nearest" });
    };
    viewport.addEventListener("resize", onResize);
    return () => viewport.removeEventListener("resize", onResize);
  }, [open]);
}
