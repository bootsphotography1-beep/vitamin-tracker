import type { CSSProperties } from "react";
import { haptic } from "../../lib/haptics";
import type { WeightGoal } from "../../lib/nutritionTargets";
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
  { id: "cut", label: "Lose weight", hint: "Steady deficit", from: "coral", to: "sun", trend: "down" },
  { id: "maintain", label: "Maintain", hint: "Keep where you are", from: "sky", to: "leaf", trend: "flat" },
  { id: "gain", label: "Gain", hint: "Lean surplus", from: "berry", to: "sky", trend: "up" },
  { id: "track-only", label: "Just track", hint: "No calorie target", from: "leaf", to: "sun", trend: "dots" },
];

function Trend({ kind }: { kind: CardGoal["trend"] }) {
  const common = { fill: "none", stroke: "#fff", strokeWidth: 3, strokeLinecap: "round" as const };
  return (
    <svg className="tv3-goal-trend" width="56" height="30" viewBox="0 0 56 30" aria-hidden="true" focusable="false">
      {kind === "down" ? <path d="M3 5 C 17 6, 27 12, 53 25" {...common} /> : null}
      {kind === "flat" ? <path d="M3 15 C 18 12, 36 18, 53 15" {...common} /> : null}
      {kind === "up" ? <path d="M3 25 C 25 18, 38 10, 53 5" {...common} /> : null}
      {kind === "dots" ? (
        <g fill="#fff">
          <circle cx="8" cy="15" r="3.5" />
          <circle cx="22" cy="15" r="3.5" />
          <circle cx="36" cy="15" r="3.5" />
          <circle cx="50" cy="15" r="3.5" />
        </g>
      ) : null}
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
  return (
    <div className="tv3-goal-grid" role="radiogroup" aria-label="Your goal" data-testid="ns-goal-cards">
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
            <Trend kind={card.trend} />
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
