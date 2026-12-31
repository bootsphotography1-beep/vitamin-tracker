import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Food } from "../../data/foodTypes";
import { haptic } from "../../lib/haptics";
import { scaleFood } from "../../lib/nutrition";
import { cue } from "../../lib/sfx";
import type { DiaryEntry } from "../../lib/storage";
import { useReducedMotion } from "../motion/useReducedMotion";
import { CHIP_FADE_MS, Crossfade, TYPED_FADE_MS } from "./Crossfade";
import { HoldMenu, type HeldRow } from "./HoldMenu";
import { PortionSheet } from "./PortionSheet";
import { RISE, RisingPill, type Burst } from "./RisingPill";
import { Row, type RowHandlers } from "./Row";
import type { SearchListProps, SearchVariant } from "./slot";
import { QuickActions } from "./Top";

/** Foods under Frequent. B keeps to one screen of them. */
const FREQUENT_MAX: Record<SearchVariant, number> = { a: 10, b: 8, c: 10 };
/** How long + shows its check. */
const CHECK_MS = 1000;
/** The pill waits for the sheet to clear the row it rises from. */
const AFTER_SHEET_MS = 260;

interface Pending { entryId: string; food: Food; grams: number; delay: number }

export function List({ variant, ...props }: SearchListProps & { variant: SearchVariant }) {
  const { chip, hasQuery, foods, frequent, starred, meal } = props;
  const reduced = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const inline = variant === "c";
  const [sheet, setSheet] = useState<{ food: Food | null; open: boolean }>({ food: null, open: false });
  const [expanded, setExpanded] = useState<string | null>(null);
  const [held, setHeld] = useState<{ row: HeldRow | null; open: boolean }>({ row: null, open: false });
  const [checks, setChecks] = useState<ReadonlySet<string>>(new Set());
  const [bursts, setBursts] = useState<Burst[]>([]);
  const [said, setSaid] = useState("");
  const pending = useRef<Pending[]>([]);
  const justLogged = useRef(new Set<string>());
  const timers = useRef(new Set<number>());
  useEffect(() => () => timers.current.forEach((timer) => window.clearTimeout(timer)), []);
  const later = (run: () => void, ms: number) => {
    const timer = window.setTimeout(() => { timers.current.delete(timer); run(); }, ms);
    timers.current.add(timer);
  };

  const latest = useRef(props);
  latest.current = props;
  /** True from the hold until its menu has closed. */
  const holding = useRef(false);
  holding.current = held.open;

  const wait = (food: Food, grams: number, entryId: string, delay: number) => { pending.current.push({ entryId, food, grams, delay }); };

  const on = useMemo<RowHandlers>(() => ({
    add: (food, portion) => {
      // One tap, one entry: a second tap while + still shows its check adds nothing.
      if (justLogged.current.has(food.id)) return;
      const entryId = latest.current.onQuickAdd(food, portion);
      if (!entryId) return;
      justLogged.current.add(food.id);
      later(() => justLogged.current.delete(food.id), CHECK_MS);
      if (document.activeElement instanceof HTMLInputElement && box.current?.contains(document.activeElement)) document.activeElement.blur();
      // The open row folds once its pill has gone, so nothing moves under it.
      later(() => setExpanded((open) => (open === food.id ? null : open)), RISE[variant].ms);
      wait(food, portion.grams, entryId, 0);
    },
    hold: (food, row) => {
      holding.current = true;
      haptic("medium");
      setHeld({ row: { food, row }, open: true });
    },
    close: () => setExpanded(null),
  }), [variant]);

  /* The rows' own tap latch (SearchScreen) calls this with the food that was touched. */
  const open = useRef<(food: Food) => boolean>(() => false);
  open.current = (food) => {
    // The finger that opened the hold menu is only lifting.
    if (holding.current) return true;
    haptic("selection");
    if (inline) {
      if (!foods.some((row) => row.id === food.id)) return false;
      setExpanded((open) => (open === food.id ? null : food.id));
      return true;
    }
    if (document.activeElement instanceof HTMLElement && document.activeElement.matches("input")) document.activeElement.blur();
    setSheet({ food, open: true });
    return true;
  };
  const { openFood } = props;
  useLayoutEffect(() => {
    openFood.current = (food) => open.current(food);
    return () => { openFood.current = null; };
  }, [openFood]);

  /* A food counts as logged when it is in the diary, not when + is tapped: a save that failed shows no pill. */
  useEffect(() => {
    if (pending.current.length === 0) return;
    const written = pending.current.filter((one) => props.isLogged(one.entryId));
    pending.current = [];
    for (const { food, grams, delay } of written) {
      haptic("success");
      cue("success", { haptics: false });
      const show = () => {
        const { energy, protein, carbohydrates, totalFat } = scaleFood(food, grams);
        setChecks((ids) => new Set(ids).add(food.id));
        setSaid(`Added ${food.name}`);
        setBursts((all) => [...all.slice(-3), { id: Date.now() + all.length, ...placeOf(box.current, food.id, RISE[variant].px), energy, protein, carbohydrates, totalFat }]);
        later(() => setChecks((ids) => { const next = new Set(ids); next.delete(food.id); return next; }), CHECK_MS);
      };
      if (delay > 0) later(show, delay); else show();
    }
  });

  // Another chip or another search starts with every row closed.
  useEffect(() => setExpanded(null), [chip, hasQuery]);
  // An opened row that would end below the keyboard or the fold comes up just enough.
  useEffect(() => {
    if (!expanded) return;
    const timer = window.setTimeout(() => box.current?.querySelector(`[data-result-row="${CSS.escape(expanded)}"]`)?.closest(".fsv-row")
      ?.scrollIntoView?.({ block: "nearest", behavior: reduced ? "auto" : "smooth" }), 380);
    return () => window.clearTimeout(timer);
  }, [expanded, reduced]);

  const lastPane = useRef({ chip, hasQuery });
  const chipMoved = lastPane.current.chip !== chip;
  useLayoutEffect(() => { lastPane.current = { chip, hasQuery }; }, [chip, hasQuery]);

  const groups = useMemo(() => {
    if (hasQuery || chip !== "all") return [{ heading: null, foods }];
    const often = foods.filter((food) => frequent.has(food.id)).slice(0, FREQUENT_MAX[variant]);
    const shown = new Set(often.map((food) => food.id));
    const rest = foods.filter((food) => !shown.has(food.id));
    if (variant !== "b") return [{ heading: "Frequent", foods: often }, { heading: "All foods", foods: rest }];
    return often.length > 0 ? [{ heading: "Frequent", foods: often }] : [{ heading: "All foods", foods: rest.slice(0, FREQUENT_MAX.b) }];
  }, [chip, hasQuery, foods, frequent, variant]);
  const allRowsShown = groups.reduce((n, group) => n + group.foods.length, 0) === foods.length;

  let place = -1;
  return (
    <div ref={box} className="fsv fsv-list" data-variant={variant} data-typed={hasQuery ? "true" : undefined} data-testid="search-preview-list">
      <Crossfade pane={`${chip}|${hasQuery}`} ms={chipMoved ? CHIP_FADE_MS : TYPED_FADE_MS} fadeIn={chipMoved || !hasQuery} still={reduced}>
        {groups.map((group) => group.foods.length === 0 ? null : (
          <section key={group.heading ?? "results"} className="fsv-group" aria-label={group.heading ?? undefined}>
            {group.heading ? <h2 className="fsv-heading">{group.heading}</h2> : null}
            {group.foods.map((food) => {
              place += 1;
              return (
                <Row
                  key={food.id}
                  food={food}
                  start={props.startingAmount(food)}
                  usual={props.usual(food)}
                  exclusions={props.exclusions(food)}
                  starred={starred.has(food.id)}
                  focusFirst={place === 0}
                  enterAt={hasQuery && !chipMoved && !reduced ? place : null}
                  inline={inline}
                  expanded={expanded === food.id}
                  logged={checks.has(food.id)}
                  restored={props.restoredId === food.id}
                  on={on}
                />
              );
            })}
          </section>
        ))}
        {allRowsShown || variant !== "b" ? props.more : null}
        {props.status}
        {variant === "b" && !hasQuery && chip === "all" ? <QuickActions actions={props.actions} onFavorites={() => props.onChip("favorites")} /> : null}
      </Crossfade>
      <p className="sr-only" role="status">{said}</p>
      {inline ? null : (
        <PortionSheet
          food={sheet.food}
          open={sheet.open}
          meal={meal}
          compact={variant === "b"}
          onClose={() => setSheet((now) => ({ ...now, open: false }))}
          onSave={(food, entry: DiaryEntry) => {
            setSheet((now) => ({ ...now, open: false }));
            props.onLogEntry(food, entry);
            wait(food, entry.grams, entry.id, AFTER_SHEET_MS);
          }}
        />
      )}
      <HoldMenu
        held={held.row}
        open={held.open}
        starred={held.row ? starred.has(held.row.food.id) : false}
        onStar={props.onToggleStar}
        onDelete={props.onDelete}
        onClose={() => setHeld((now) => ({ ...now, open: false }))}
      />
      {createPortal(bursts.map((burst) => (
        <RisingPill key={burst.id} burst={burst} variant={variant} onDone={(id) => setBursts((all) => all.filter((one) => one.id !== id))} />
      )), document.body)}
    </div>
  );
}

/** Where the pill starts: the middle of the logged row, kept on screen with room to rise. */
function placeOf(list: HTMLElement | null, foodId: string, rise: number): { x: number; y: number } {
  const x = window.innerWidth / 2;
  const row = list?.querySelector(`[data-result-row="${CSS.escape(foodId)}"]`)?.closest(".fsv-row")?.getBoundingClientRect();
  if (!row || row.height === 0 || row.bottom < 0 || row.top > window.innerHeight) return { x, y: window.innerHeight * 0.6 };
  return { x, y: Math.min(window.innerHeight - 48, Math.max(rise + 72, row.top + row.height / 2)) };
}
