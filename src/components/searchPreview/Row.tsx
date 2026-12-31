import { memo, useEffect, useRef, useState, type CSSProperties } from "react";
import type { Food } from "../../data/foodTypes";
import { formatLoggedAmount, pickerValueForUnit, unitSymbol } from "../../lib/loggedAmount";
import { foodNameParts } from "../../lib/foodTitle";
import { haptic } from "../../lib/haptics";
import { scaleFood } from "../../lib/nutrition";
import { cupAmount, servingQuantity } from "../../lib/servingQuantity";
import type { StartingAmount } from "../../lib/startingAmount";
import { useT } from "../../i18n";
import { CustomFoodRowChip } from "../CustomFoodRowChip";
import { shortSource } from "../orbit/foodLabels";
import { amountError } from "../orbit/OrbitDetail";
import { Icon } from "../ui/Icon";
import { FoodTile } from "../v7/FoodTile";
import { convertAmount, portionOf, shortUnit, stepAmount, unitChoices } from "./amounts";
import { MacroLine, macroWords } from "./MacroLine";
import type { PortionToLog } from "./slot";
import { useHold } from "./useHold";

export const STAR = "M12 3.6l2.5 5.3 5.8.8-4.2 4.1 1 5.8L12 16.8 6.9 19.6l1-5.8-4.2-4.1 5.8-.8z";

export interface RowHandlers {
  add: (food: Food, portion: PortionToLog) => void;
  hold: (food: Food, row: HTMLElement) => void;
  close: (food: Food) => void;
}

/** One food: icon | name, source and serving, calories and macros | outlined +. The + and the row are separate buttons. */
export const Row = memo(function Row({ food, start, usual, exclusions, starred, focusFirst, enterAt, inline, expanded, logged, restored, on }: {
  food: Food;
  start: StartingAmount;
  usual: string | null;
  exclusions: string[];
  starred: boolean;
  focusFirst: boolean;
  /** The row's place in a freshly typed list, or null when it should just be there. Read once, when the row mounts. */
  enterAt: number | null;
  /** Variation C: the row opens in place instead of in a sheet. */
  inline: boolean;
  expanded: boolean;
  /** Logged a moment ago: + shows a check. */
  logged: boolean;
  restored: boolean;
  on: RowHandlers;
}) {
  const t = useT();
  const row = useRef<HTMLDivElement>(null);
  const [enter] = useState(enterAt);
  const name = foodNameParts(food);
  const amountText = formatLoggedAmount(start);
  const hold = useHold(() => { if (row.current) on.hold(food, row.current); });
  const editor = useInlineAmount(food, start, expanded);
  const grams = expanded ? editor.portion?.grams ?? NaN : start.grams;
  const scaled = scaleFood(food, grams);

  return (
    <div
      ref={row}
      className="search-result-wrap fsv-row"
      data-expanded={expanded ? "true" : undefined}
      data-enter={enter == null ? undefined : "true"}
      data-restored={restored ? "true" : undefined}
      style={enter == null ? undefined : ({ "--fsv-i": Math.min(enter, 8) } as CSSProperties)}
    >
      <div className="fsv-line">
        <button
          type="button"
          className="fsv-open"
          data-result-row={food.id}
          aria-expanded={inline ? expanded : undefined}
          aria-haspopup={inline ? undefined : "dialog"}
          {...(focusFirst ? { "data-mike-focus-result": "" } : {})}
          {...hold}
        >
          <FoodTile className="fsv-tile" id={food.id} name={food.name} size={40} radius={10} customMeal={food.customMeal} />
          <span className="fsv-main">
            <span className="fsv-name">
              <b>{name.head}</b>{name.rest ? `, ${name.rest}` : null}
              {starred ? <svg className="fsv-star" viewBox="0 0 24 24" aria-hidden="true"><path d={STAR} /></svg> : null}
              {starred ? <span className="sr-only">, favorite</span> : null}
            </span>
            {exclusions.length > 0 ? <span className="food-allergen-pill">{t("Contains {list}", { list: exclusions.join(", ") })}</span> : null}
            {food.custom && !food.customMeal ? <CustomFoodRowChip foodId={food.id} /> : null}
            <span className="fsv-sub">
              {usual ? <span title={usual}>Your usual · </span> : null}{shortSource(food)} · {expanded && editor.portion ? formatLoggedAmount(editor.portion) : amountText}
            </span>
            <MacroLine scaled={scaled} live={inline} />
            <span className="sr-only" data-testid="search-result-numbers">{macroWords(scaled)}</span>
          </span>
        </button>
        <button
          type="button"
          className="fsv-add"
          data-haptic="off"
          data-logged={logged ? "true" : undefined}
          data-testid="search-quick-add"
          aria-label={logged ? `Added ${food.name}` : expanded ? t("Close") : `Add ${food.name}, ${amountText}`}
          onClick={() => {
            if (logged) return;
            if (expanded) {
              haptic("selection");
              on.close(food);
            } else on.add(food, { amount: start.amount, unit: start.unit, grams: start.grams });
          }}
        >
          <span className="fsv-add-ring" aria-hidden="true">
            <Icon name="plus" size={16} className="fsv-plus" />
            <Icon name="check" size={16} className="fsv-check" />
          </span>
        </button>
      </div>
      {inline ? <Stepper food={food} open={expanded} logged={logged} editor={editor} onLog={(portion) => on.add(food, portion)} /> : null}
    </div>
  );
});

type InlineAmount = ReturnType<typeof useInlineAmount>;

/** The amount being typed or stepped in an open row. Every opening starts from the row's own serving. */
function useInlineAmount(food: Food, start: StartingAmount, open: boolean) {
  const text = (amount: number, unit: string) => (unit === "cup" ? cupAmount(amount) : String(amount));
  const [raw, setRaw] = useState(() => text(start.amount, start.unit));
  const [at, setAt] = useState(0);
  /** A unit swap writes a rounded amount; the weight stays exactly what it was. */
  const [exact, setExact] = useState<number | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setAt(0);
      setExact(null);
      setRaw(text(start.amount, start.unit));
    }
  }
  const choices = unitChoices(food, start);
  const choice = choices[at] ?? choices[0]!;
  const amount = raw.trim() === "" ? NaN : servingQuantity(raw);
  const made = portionOf(amount, choice, exact);
  const error = amountError(made?.grams ?? NaN, pickerValueForUnit(choice.unit));
  const portion = error ? null : made;
  const write = (value: string) => { setExact(null); setRaw(value); };
  return {
    raw,
    choice,
    error,
    portion,
    canSwap: choices.length > 1,
    type: (value: string) => write(value.replace(",", ".").replace(/[^\d./ ¼-¾⅐-⅞]/g, "").slice(0, 8)),
    step: (direction: 1 | -1) => write(text(stepAmount(amount, choice.unit, direction), choice.unit)),
    swap: () => {
      const next = choices[(at + 1) % choices.length]!;
      if (made) {
        setExact(made.grams);
        setRaw(text(convertAmount(made.grams, next), next.unit));
      }
      setAt((at + 1) % choices.length);
    },
  };
}

/** Variation C: − amount + and Log, folded out under the row. */
function Stepper({ food, open, logged, editor, onLog }: { food: Food; open: boolean; logged: boolean; editor: InlineAmount; onLog: (portion: PortionToLog) => void }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Folded controls leave the tab order and the accessibility tree (React 18 has no `inert` prop).
    if (box.current) box.current.inert = !open;
  }, [open]);
  const { portion, choice } = editor;
  return (
    <div ref={box} className="fsv-fold" data-open={open} aria-hidden={open ? undefined : true}>
      <div>
        <div className="fsv-stepper" data-testid="search-stepper">
          <button type="button" className="fsv-step" aria-label={t("Decrease amount")} onClick={() => editor.step(-1)}><Icon name="minus" size={20} /></button>
          <label className="fsv-amount" data-mike-amount-editor data-invalid={portion ? undefined : "true"}>
            <span className="sr-only">{t("Amount")}, {food.name}</span>
            <input
              type="text"
              inputMode="decimal"
              enterKeyHint="done"
              autoComplete="off"
              value={editor.raw}
              aria-invalid={portion ? undefined : true}
              style={{ width: `${Math.max(2, editor.raw.length) + 0.5}ch` }}
              onChange={(event) => editor.type(event.target.value)}
              onFocus={(event) => event.currentTarget.select()}
              onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
            />
          </label>
          <button type="button" className="fsv-step" aria-label={t("Increase amount")} onClick={() => editor.step(1)}><Icon name="plus" size={20} /></button>
          {editor.canSwap ? (
            <button type="button" className="fsv-unit" aria-label={`Unit: ${unitSymbol(choice.unit)}. Change`} onClick={editor.swap}>
              <span>{shortUnit(unitSymbol(choice.unit))}</span><Icon name="swap" size={16} />
            </button>
          ) : <span className="fsv-unit"><span>{shortUnit(unitSymbol(choice.unit))}</span></span>}
          <button type="button" className="fsv-log" data-haptic="off" data-testid="search-inline-log" disabled={!portion} onClick={() => portion && !logged && onLog(portion)}>{t("Log")}</button>
        </div>
        {open && editor.error ? <p className="fsv-error" role="alert">{editor.error}</p> : null}
      </div>
    </div>
  );
}
