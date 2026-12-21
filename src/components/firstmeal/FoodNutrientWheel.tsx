import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { t, useT } from "../../i18n";
import { cue } from "../../lib/sfx";
import { wheelFoods, type WheelFood } from "./foodWheelData";
import { FoodGlyph } from "./foodGlyphs";

export { FoodGlyph };

/** Degrees between two cards on the wheel (8 cards make a full turn). */
const STEP_DEG = 45;
/** How long each card stays in front before the wheel turns. */
export const WHEEL_TURN_MS = 2600;
/** A tap on the wheel holds it still this long before it turns again. */
const HOLD_AFTER_TAP_MS = 6000;
/** Only the first full turn ticks; after that the wheel turns quietly. */
const AUDIBLE_TURNS = 8;

export interface FoodNutrientWheelProps {
  /** The wheel has arrived: cards float in, then it starts to turn. */
  entered: boolean;
  /** Reduce Motion: no float, no turning on its own, no sounds on arrival. */
  still: boolean;
}

/** Where a card sits relative to the front of the wheel. */
function position(index: number, step: number, count: number): number {
  const rel = (((index - step) % count) + count) % count;
  return rel > count / 2 ? rel - count : rel;
}

/**
 * A wheel of everyday foods orbiting Mike (design-log 2026-12-01 · "Food
 * nutrient wheel").
 *
 * Each card is one household serving from the curated USDA records: its
 * energy, its macros and the two micronutrients it gives the most of as a
 * percent of the Daily Value. The cards float in one by one with a soft pop,
 * then the wheel turns a card at a time with a tick and a light haptic for
 * the first full turn. Tapping a card on the side turns it to the front.
 */
export function FoodNutrientWheel({ entered, still }: FoodNutrientWheelProps) {
  const t = useT();
  const foods = useMemo(wheelFoods, []);
  const count = foods.length;
  const [step, setStep] = useState(0);
  const turns = useRef(0);
  const holdUntil = useRef(0);

  // The arrival: a cascade of soft pops, one per visible card.
  useEffect(() => {
    if (!entered || still) return;
    const order = [0, 1, -1];
    const rates = [1, 1.06, 0.95];
    const gains = [1, 0.8, 0.8];
    const timers = order.map((_, slot) =>
      window.setTimeout(() => {
        cue("pop", { gain: gains[slot], rate: rates[slot], haptics: slot === 0 });
      }, 140 + slot * 130),
    );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [entered, still]);

  // The wheel turns on its own once every card has arrived.
  useEffect(() => {
    if (!entered || still || count < 2) return;
    let interval: number | undefined;
    const start = window.setTimeout(() => {
      interval = window.setInterval(() => {
        if (Date.now() < holdUntil.current) return;
        turns.current += 1;
        if (turns.current <= AUDIBLE_TURNS) cue("tick");
        setStep((value) => value + 1);
      }, WHEEL_TURN_MS);
    }, 900);
    return () => {
      window.clearTimeout(start);
      if (interval != null) window.clearInterval(interval);
    };
  }, [entered, still, count]);

  const bringToFront = (index: number) => {
    const offset = position(index, step, count);
    if (offset === 0) return;
    holdUntil.current = Date.now() + HOLD_AFTER_TAP_MS;
    cue("select");
    setStep((value) => value + offset);
  };

  const front = foods[((step % count) + count) % count];

  return (
    <div
      className="fm2-wheel"
      data-testid="fm-food-wheel"
      data-entered={entered ? "true" : undefined}
      data-still={still ? "true" : undefined}
      role="group"
      aria-roledescription={t("carousel")}
      aria-label={t("What’s in everyday foods")}
      style={{ "--fm2-wheel-turn": `${step * -STEP_DEG}deg` } as CSSProperties}
    >
      <p className="ms-sr-only" aria-live="off">
        {front ? describe(front) : ""}
      </p>
      <div className="fm2-wheel-ring">
        {foods.map((food, index) => {
          const pos = position(index, step, count);
          const visible = Math.abs(pos) <= 1;
          const angle = index * STEP_DEG;
          return (
            <div
              key={food.foodId}
              className="fm2-wheel-spoke"
              data-pos={Math.abs(pos) <= 2 ? String(pos) : "hidden"}
              style={{ "--fm2-wheel-angle": `${angle}deg`, "--fm2-wheel-order": Math.abs(pos) * 2 - (pos > 0 ? 1 : 0) } as CSSProperties}
            >
              <div className="fm2-wheel-upright">
                <div className="fm2-wheel-float">
                  <div className="fm2-wheel-bob">
                  <button
                    type="button"
                    className="fm2-wheel-card"
                    data-sfx="none"
                    data-testid={`fm-wheel-card-${food.glyph}`}
                    tabIndex={visible && pos !== 0 ? 0 : -1}
                    aria-hidden={visible ? undefined : true}
                    aria-label={pos === 0 ? describe(food) : t("Show {name}", { name: food.name })}
                    onClick={() => bringToFront(index)}
                  >
                    <span className="fm2-wheel-glyph" aria-hidden="true">
                      <FoodGlyph glyph={food.glyph} />
                    </span>
                    <span className="fm2-wheel-name">{food.name}</span>
                    <span className="fm2-wheel-serving">{food.serving}</span>
                    <span className="fm2-wheel-kcal">
                      {food.kcal}
                      <small> kcal</small>
                    </span>
                    <span className="fm2-wheel-macros" aria-hidden="true">
                      <span data-macro="protein"><i>{t("Protein")}</i><b>{food.protein}g</b></span>
                      <span data-macro="carbs"><i>{t("Carbs")}</i><b>{food.carbs}g</b></span>
                      <span data-macro="fat"><i>{t("Fat")}</i><b>{food.fat}g</b></span>
                    </span>
                    <span className="fm2-wheel-micros" aria-hidden="true">
                      {food.micros.map((micro) => (
                        <span key={micro.id} className="fm2-wheel-micro">
                          {t(micro.label)} <b>{micro.percentDv}%</b>
                        </span>
                      ))}
                    </span>
                  </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function describe(food: WheelFood): string {
  const micros = food.micros.map((micro) => t("{label} {percent}% of the Daily Value", { label: t(micro.label), percent: micro.percentDv })).join(", ");
  const values = { name: food.name, serving: food.serving, kcal: food.kcal, protein: food.protein, carbs: food.carbs, fat: food.fat };
  return micros
    ? t("{name}, {serving}: {kcal} kcal, protein {protein} g, carbs {carbs} g, fat {fat} g; {micros}.", { ...values, micros })
    : t("{name}, {serving}: {kcal} kcal, protein {protein} g, carbs {carbs} g, fat {fat} g.", values);
}

/** Flat food illustrations in Mike's palette, drawn on a 48 × 48 grid. */
