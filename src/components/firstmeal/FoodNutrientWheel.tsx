import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { cue } from "../../lib/sfx";
import { wheelFoods, type WheelFood, type WheelGlyph } from "./foodWheelData";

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
      aria-roledescription="carousel"
      aria-label="What’s in everyday foods"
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
                    aria-label={pos === 0 ? describe(food) : `Show ${food.name}`}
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
                      <span data-macro="protein"><i>Protein</i><b>{food.protein}g</b></span>
                      <span data-macro="carbs"><i>Carbs</i><b>{food.carbs}g</b></span>
                      <span data-macro="fat"><i>Fat</i><b>{food.fat}g</b></span>
                    </span>
                    <span className="fm2-wheel-micros" aria-hidden="true">
                      {food.micros.map((micro) => (
                        <span key={micro.id} className="fm2-wheel-micro">
                          {micro.label} <b>{micro.percentDv}%</b>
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
  const micros = food.micros.map((micro) => `${micro.label} ${micro.percentDv}% of the Daily Value`).join(", ");
  return `${food.name}, ${food.serving}: ${food.kcal} kcal, protein ${food.protein} g, carbs ${food.carbs} g, fat ${food.fat} g${micros ? `; ${micros}` : ""}.`;
}

/** Flat food illustrations in Mike's palette, drawn on a 48 × 48 grid. */
export function FoodGlyph({ glyph }: { glyph: WheelGlyph }) {
  return (
    <svg viewBox="0 0 48 48" width="44" height="44" focusable="false">
      {GLYPHS[glyph]}
    </svg>
  );
}

const GLYPHS: Record<WheelGlyph, JSX.Element> = {
  avocado: (
    <>
      <path d="M24 4c-6 0-9 7-11 13-3 8-6 12-6 18 0 6 7 10 17 10s17-4 17-10c0-6-3-10-6-18C33 11 30 4 24 4z" fill="#3F6B2A" />
      <path d="M24 8c-4.5 0-6.8 5.6-8.6 10.6-2.6 7-5.4 10.6-5.4 15.6 0 4.6 5.8 7.8 14 7.8s14-3.2 14-7.8c0-5-2.8-8.6-5.4-15.6C30.8 13.6 28.5 8 24 8z" fill="#D6EC9C" />
      <circle cx="24" cy="31" r="7" fill="#8A5A3C" />
      <circle cx="21.6" cy="28.6" r="2" fill="#B57E58" />
    </>
  ),
  banana: (
    <>
      <path d="M8 11c-1 11 3 22 13 27s21 2 25-5c-7 3-15 3-22-2S10 19 8 11z" fill="#F2C230" />
      <path d="M10.5 15c1 7 5 15 13 19s15 3 20 0c-5 1-12 0-18-4S11.5 21 10.5 15z" fill="#FBE17A" />
      <path d="M7 6.5l1.8 5" stroke="#6B4F2A" strokeWidth="3" strokeLinecap="round" />
      <circle cx="45.6" cy="33.4" r="1.6" fill="#6B4F2A" />
    </>
  ),
  egg: (
    <>
      <ellipse cx="24" cy="25" rx="15" ry="18" fill="#FFFDF6" stroke="#E6DCC4" strokeWidth="1.5" />
      <circle cx="24" cy="28" r="8.5" fill="#F7B733" />
      <circle cx="21.4" cy="25.4" r="2.4" fill="#FCD679" />
    </>
  ),
  strawberry: (
    <>
      <path d="M24 44c-8-4-15-13-15-21 0-5 4-8 8-8 3 0 5 1 7 3 2-2 4-3 7-3 4 0 8 3 8 8 0 8-7 17-15 21z" fill="#E5484D" />
      <path d="M24 17c-3-3-7-4-11-2 3 2 7 3 11 2zm0 0c3-3 7-4 11-2-3 2-7 3-11 2zm0 0c0-4 1-7 4-10" fill="#3FA34D" stroke="#3FA34D" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <g fill="#FFD9A0">
        <ellipse cx="18" cy="25" rx="1" ry="1.4" />
        <ellipse cx="24" cy="24" rx="1" ry="1.4" />
        <ellipse cx="30" cy="25" rx="1" ry="1.4" />
        <ellipse cx="21" cy="31" rx="1" ry="1.4" />
        <ellipse cx="27" cy="31" rx="1" ry="1.4" />
        <ellipse cx="24" cy="37" rx="1" ry="1.4" />
      </g>
    </>
  ),
  broccoli: (
    <>
      <path d="M20 45l2.5-15h3L28 45z" fill="#9CCB6B" />
      <g fill="#3E9B4F">
        <circle cx="15" cy="22" r="8" />
        <circle cx="33" cy="22" r="8" />
        <circle cx="24" cy="15" r="9" />
        <circle cx="24" cy="26" r="8" />
      </g>
      <g fill="#5DBB63">
        <circle cx="13" cy="19.5" r="2.6" />
        <circle cx="22" cy="12" r="3" />
        <circle cx="31" cy="19" r="2.6" />
        <circle cx="22" cy="23.5" r="2.4" />
      </g>
    </>
  ),
  sweetPotato: (
    <>
      <path d="M6 31c0-8 8-15 19-17s17 0 17 6-6 14-17 16S6 39 6 31z" fill="#C8693A" />
      <ellipse cx="40" cy="20" rx="3" ry="5" transform="rotate(-20 40 20)" fill="#F29A4A" />
      <g fill="#A8522B">
        <ellipse cx="16" cy="28" rx="1.6" ry="1" />
        <ellipse cx="24" cy="24" rx="1.6" ry="1" />
        <ellipse cx="22" cy="32" rx="1.6" ry="1" />
        <ellipse cx="30" cy="29" rx="1.6" ry="1" />
      </g>
      <path d="M6.5 33.5l-3 2" stroke="#A8522B" strokeWidth="2" strokeLinecap="round" />
    </>
  ),
  orange: (
    <>
      <circle cx="24" cy="24" r="19" fill="#F59E2B" />
      <circle cx="24" cy="24" r="15.5" fill="#FFC46B" />
      <g stroke="#F59E2B" strokeWidth="1.8" strokeLinecap="round">
        <path d="M24 10v28" />
        <path d="M10 24h28" />
        <path d="M14 14l20 20" />
        <path d="M34 14L14 34" />
      </g>
      <circle cx="24" cy="24" r="2.2" fill="#FFE2A8" />
    </>
  ),
  almonds: (
    <>
      <path d="M17 41c-6-3-8-12-5-20 2-6 6-10 8-12 2 3 4 8 4 14 0 9-3 16-7 18z" fill="#B5793F" />
      <path d="M19.5 14c1 6 1 14-2 22" stroke="#8E5A2B" strokeWidth="1.4" strokeLinecap="round" fill="none" />
      <path d="M31 43c-6-2-9-10-7-18 1.5-6 5-10 7.5-12 1.8 3.2 3.4 8.6 3 14.4-.6 8.6-1.5 14-3.5 15.6z" fill="#C98A4B" />
      <path d="M31.2 17c.6 6 .4 14-1.6 22" stroke="#8E5A2B" strokeWidth="1.4" strokeLinecap="round" fill="none" />
    </>
  ),
};
