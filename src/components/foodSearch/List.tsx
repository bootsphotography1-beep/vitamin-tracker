import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import type { Food } from "../../data/foodTypes";
import type { MealId } from "../../lib/diaryMeals";
import { haptic } from "../../lib/haptics";
import { loggedAmountOf } from "../../lib/loggedAmount";
import { cue } from "../../lib/sfx";
import type { StartingAmount } from "../../lib/startingAmount";
import type { DiaryEntry } from "../../lib/storage";
import { useT } from "../../i18n";
import { useReducedMotion } from "../motion/useReducedMotion";
import { CHIP_FADE_MS, Crossfade, TYPED_FADE_MS } from "./Crossfade";
import { HoldMenu, type HeldRow } from "./HoldMenu";
import { LogToast, loggedFood, loggedWords, type LoggedFood } from "./LogToast";
import { PortionSheet } from "./PortionSheet";
import { Row, type RowHandlers } from "./Row";
import { QuickActions } from "./Top";
import type { PortionToLog, SearchActions, SearchChip } from "./types";

/** Before anything is typed: one screen of foods. */
const FREQUENT_MAX = 8;
/** How long + shows its check. */
const CHECK_MS = 1000;
/** The toast waits for the portion sheet to clear the bottom of the screen. */
const AFTER_SHEET_MS = 260;

interface Props {
  chip: SearchChip;
  onChip: (chip: SearchChip) => void;
  hasQuery: boolean;
  foods: readonly Food[];
  /** Foods in the diary when the search opened. */
  frequent: ReadonlySet<string>;
  starred: ReadonlySet<string>;
  meal: MealId;
  startingAmount: (food: Food) => StartingAmount;
  exclusions: (food: Food) => string[];
  usual: (food: Food) => string | null;
  restoredId: string | null;
  actions: SearchActions;
  /** The search is closing, or something else is open over it. */
  covered: boolean;
  /** Set by the list: opens a tapped or scanned food in the portion sheet. */
  openFood: MutableRefObject<((food: Food) => void) | null>;
  /** One tap on +: log this portion to the meal in the header. Returns the entry id. */
  onQuickAdd: (food: Food, portion: PortionToLog) => string;
  onLogEntry: (food: Food, entry: DiaryEntry) => void;
  /** The entry was really written: a failed save never shows as logged. */
  isLogged: (entryId: string) => boolean;
  onToggleStar: (food: Food) => void;
  onDelete: (food: Food, row: HTMLElement | null) => void;
  /** The marker that loads the next page of a submitted search. */
  more: ReactNode;
  /** Searching, nothing found, no favorites: whatever stands in for rows, so it fades with them. */
  status: ReactNode;
}

/** The foods under the field on the phone: + logs the serving on the row, a tap opens the portion sheet, a hold the menu. */
export function List(props: Props) {
  const t = useT();
  const { chip, hasQuery, foods, frequent, starred, meal } = props;
  const reduced = useReducedMotion();
  const [sheet, setSheet] = useState<{ food: Food | null; open: boolean }>({ food: null, open: false });
  const [held, setHeld] = useState<{ row: HeldRow | null; open: boolean }>({ row: null, open: false });
  const [checks, setChecks] = useState<ReadonlySet<string>>(new Set());
  const [logged, setLogged] = useState<LoggedFood | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const pending = useRef<{ entryId: string; food: Food; portion: PortionToLog; delay: number }[]>([]);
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

  const on = useMemo<RowHandlers>(() => ({
    add: (food, portion) => {
      // One tap, one entry: a second tap while + still shows its check adds nothing.
      if (justLogged.current.has(food.id)) return;
      justLogged.current.add(food.id);
      later(() => justLogged.current.delete(food.id), CHECK_MS);
      pending.current.push({ entryId: latest.current.onQuickAdd(food, portion), food, portion, delay: 0 });
    },
    hold: (food, row) => {
      holding.current = true;
      haptic("medium");
      setHeld({ row: { food, row }, open: true });
    },
  }), []);

  /* The rows' own tap latch (SearchScreen) calls this with the food that was touched. */
  const { openFood } = props;
  useLayoutEffect(() => {
    openFood.current = (food) => {
      // The finger that opened the hold menu is only lifting.
      if (holding.current) return;
      haptic("selection");
      // From the field to the row: the keyboard drops, and closing the sheet comes back to the row. A scanned food may have none.
      if (document.activeElement instanceof HTMLElement && document.activeElement.matches("input")) document.activeElement.blur();
      root.current?.querySelector<HTMLElement>(`[data-result-row="${CSS.escape(food.id)}"]`)?.focus({ preventScroll: true });
      setSheet({ food, open: true });
    };
    return () => { openFood.current = null; };
  }, [openFood]);

  /* A food counts as logged when it is in the diary, not when + is tapped: a save that failed shows no toast. */
  useEffect(() => {
    if (pending.current.length === 0) return;
    const written = pending.current.filter((one) => props.isLogged(one.entryId));
    pending.current = [];
    for (const { entryId, food, portion, delay } of written) {
      haptic("success");
      cue("success", { haptics: false });
      const show = () => {
        setLogged(loggedFood(entryId, food, portion));
        setChecks((ids) => new Set(ids).add(food.id));
        later(() => setChecks((ids) => { const next = new Set(ids); next.delete(food.id); return next; }), CHECK_MS);
      };
      if (delay > 0) later(show, delay); else show();
    }
  });

  const lastPane = useRef({ chip, hasQuery });
  const chipMoved = lastPane.current.chip !== chip;
  useLayoutEffect(() => { lastPane.current = { chip, hasQuery }; }, [chip, hasQuery]);

  const blank = !hasQuery && chip === "all";
  const group = useMemo(() => {
    if (!blank) return { heading: null, foods };
    const often = foods.filter((food) => frequent.has(food.id));
    return often.length > 0
      ? { heading: t("Frequent"), foods: often.slice(0, FREQUENT_MAX) }
      : { heading: t("All foods"), foods: foods.slice(0, FREQUENT_MAX) };
  }, [blank, foods, frequent, t]);

  return (
    <div ref={root} className="afs afs-list" data-typed={hasQuery ? "true" : undefined} data-testid="search-list">
      <Crossfade pane={`${chip}|${hasQuery}`} ms={chipMoved ? CHIP_FADE_MS : TYPED_FADE_MS} fadeIn={chipMoved || !hasQuery} still={reduced}>
        {group.foods.length === 0 ? null : (
          <section aria-label={group.heading ?? undefined}>
            {group.heading ? <h2 className="afs-heading">{group.heading}</h2> : null}
            {group.foods.map((food, place) => (
              <Row
                key={food.id}
                food={food}
                start={props.startingAmount(food)}
                usual={props.usual(food)}
                exclusions={props.exclusions(food)}
                starred={starred.has(food.id)}
                focusFirst={place === 0}
                enterAt={hasQuery && !chipMoved && !reduced ? place : null}
                logged={checks.has(food.id)}
                restored={props.restoredId === food.id}
                on={on}
              />
            ))}
          </section>
        )}
        {blank ? null : props.more}
        {props.status}
        {chip === "all" ? <QuickActions actions={props.actions} onFavorites={() => props.onChip("favorites")} /> : null}
      </Crossfade>
      {/* Its own node per log, so the same food twice is said twice. */}
      <p className="sr-only" role="status">{logged ? <span key={logged.id}>{loggedWords(logged)}</span> : null}</p>
      <LogToast logged={logged} covered={props.covered || sheet.open} />
      <PortionSheet
        food={sheet.food}
        open={sheet.open}
        meal={meal}
        onClose={() => setSheet((now) => ({ ...now, open: false }))}
        onSave={(food, entry) => {
          setSheet((now) => ({ ...now, open: false }));
          props.onLogEntry(food, entry);
          pending.current.push({ entryId: entry.id, food, portion: { ...loggedAmountOf(entry), grams: entry.grams }, delay: AFTER_SHEET_MS });
        }}
      />
      <HoldMenu
        held={held.row}
        open={held.open}
        starred={held.row ? starred.has(held.row.food.id) : false}
        onStar={props.onToggleStar}
        onDelete={props.onDelete}
        onClose={() => setHeld((now) => ({ ...now, open: false }))}
      />
    </div>
  );
}
