import type { CSSProperties } from "react";
import { t, useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import type { WeightGoal } from "../../lib/nutritionTargets";
import { useReducedMotion } from "../motion/useReducedMotion";
import { Icon } from "../ui/Icon";
import "../../styles/targets-v3.css";

type CardGoal = {
  id: WeightGoal;
  label: string;
  hint: string;
  from: string;
  to: string;
  trend: "down" | "flat" | "up" | "dots";
};

/** Lose weight, Maintain, Gain, Just track: each a gradient between two nutrient families. */
export const GOAL_CARDS: readonly CardGoal[] = [
  { id: "cut", get label() { return t("Lose weight"); }, get hint() { return t("Steady deficit"); }, from: "coral", to: "sun", trend: "down" },
  { id: "maintain", get label() { return t("Maintain"); }, get hint() { return t("Keep where you are"); }, from: "sky", to: "leaf", trend: "flat" },
  { id: "gain", get label() { return t("Gain"); }, get hint() { return t("Lean surplus"); }, from: "berry", to: "sky", trend: "up" },
  { id: "track-only", get label() { return t("Just track"); }, get hint() { return t("No calorie target"); }, from: "leaf", to: "sun", trend: "dots" },
];

// Move a small ripple across two joined curves. Sample once and leave
// interpolation to SVG, so the cards never re-render during the loop.
const wavePeriod = "3.8s";
const wave = (offset: number) => Array.from({ length: 17 }, (_, i) =>
  Math.sin(2 * Math.PI * (i / 16 - offset)));

function line(heights: number[], phase: number) {
  const path = ([a, b, c, d, e, f]: number[]) => `M3 ${a} C11 ${b} 20 ${c} 28 ${d} S45 ${e} 53 ${f}`;
  const offsets = [0, 1, 2, 3, 5, 6].map(x => wave(phase + x / 8));
  const values = offsets[0].map((_, frame) =>
    path(heights.map((y, i) => +(y + 1.8 * offsets[i][frame]).toFixed(2))));
  return { d: path(heights), values: values.join(";") };
}

const lines = {
  down: line([5, 6, 9, 13, 21, 25], 0),
  flat: line([15, 14, 14, 15, 16, 15], .23),
  up: line([25, 22, 18, 14, 8, 5], .46),
};
const dots = [8, 22, 36, 50].map((cx, i) => ({
  cx, values: wave(.69 + i / 6).map(y => (15 + 1.8 * y).toFixed(2)).join(";"),
}));

function Trend({ kind, still }: { kind: CardGoal["trend"]; still: boolean }) {
  return (
    <svg className="tv3-goal-trend" width="56" height="30" viewBox="0 0 56 30" aria-hidden="true" focusable="false">
      {kind === "dots" ? dots.map(({ cx, values }) => (
        <circle key={cx} cx={cx} cy="15" r="3.5" fill="#fff">
          {!still && <animate attributeName="cy" values={values} dur={wavePeriod} repeatCount="indefinite" />}
        </circle>
      )) : (
        <path d={lines[kind].d} fill="none" stroke="#fff" strokeWidth={3} strokeLinecap="round">
          {!still && <animate attributeName="d" values={lines[kind].values} dur={wavePeriod} repeatCount="indefinite" />}
        </path>
      )}
    </svg>
  );
}

export interface GoalCardsV3Props {
  value: WeightGoal;
  onChange: (goal: WeightGoal) => void;
}

/**
 * The goal as a 2×2 grid of gradient cards. The chosen card grows a little,
 * wears an ink outline and a check; the others dim.
 */
export function GoalCardsV3({ value, onChange }: GoalCardsV3Props) {
  const t = useT();
  const still = useReducedMotion();
  return (
    <div className="tv3-goal-grid" role="radiogroup" aria-label={t("Your goal")} data-testid="ns-goal-cards">
      {GOAL_CARDS.map((card, index) => {
        const selected = value === card.id;
        return (
          <button
            key={card.id}
            type="button"
            role="radio"
            aria-checked={selected}
            className="tv3-goal-card"
            data-selected={selected ? "true" : undefined}
            data-dimmed={!selected ? "true" : undefined}
            data-testid={`ns-goal-${card.id}`}
            style={{
              "--goal-from": `var(--fam-${card.from})`,
              "--goal-to": `var(--fam-${card.to})`,
              animationDelay: `${index * 40}ms`,
            } as CSSProperties}
            onClick={() => {
              if (!selected) haptic("light");
              onChange(card.id);
            }}
          >
            <span className="tv3-goal-check" aria-hidden="true">
              <Icon name="check" size={16} />
            </span>
            <Trend kind={card.trend} still={still} />
            <span className="tv3-goal-copy">
              <span className="tv3-goal-label">{card.label}</span>
              <span className="tv3-goal-hint">{card.hint}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
