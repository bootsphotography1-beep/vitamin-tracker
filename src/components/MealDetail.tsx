import { useState, type CSSProperties, type ReactNode } from "react";
import { useT } from "../i18n";
import { NUTRIENT_MAP } from "../data/nutrients";
import { familyColor, familyOf, familySoft } from "../lib/nutrientFamilies";
import { LIT_PERCENT, type MealCoverage } from "./firstmeal/mealCoverage";
import { RING_NUTRIENT_ORDER, RING_SIZE, segmentPath } from "./micronutrientRingGeometry";
import { InlineReveal } from "./motion/InlineReveal";
import { Icon } from "./ui/Icon";
import "../styles/mike-chat.css";

/** 28-segment micronutrient ring with "Lights X of your 28" summary. */
export function Coverage({ coverage }: { coverage: MealCoverage }) {
  const t = useT();
  const { percents, lit } = coverage;
  return (
    <span className="mc-coverage">
      <svg viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`} width="27" height="27" aria-hidden="true">
        {percents.map((value, index) => (
          <path key={index} d={segmentPath(index, percents.length)} fill="none" strokeWidth="9"
            stroke={value != null && value >= LIT_PERCENT ? familyColor(familyOf(RING_NUTRIENT_ORDER[index])) : "currentColor"}
            opacity={value != null && value >= LIT_PERCENT ? 1 : 0.2} />
        ))}
      </svg>
      {percents.some((value) => value != null) ? t("Lights {lit} of your 28", { lit }) : t("Nutrient coverage unavailable")}
    </span>
  );
}

function rankedNutrients(coverage: MealCoverage) {
  return RING_NUTRIENT_ORDER.flatMap((id, index) => {
    const percent = coverage.percents[index];
    return percent != null && percent > 0 ? [{ id, percent, label: NUTRIENT_MAP[id].label }] : [];
  }).sort((a, b) => b.percent - a.percent);
}

export function NutrientDetails({ coverage, summary }: { coverage: MealCoverage; summary?: ReactNode }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const nutrients = rankedNutrients(coverage);
  const label = summary ?? <Coverage coverage={coverage}/>;
  if (!nutrients.length) return label;
  return <>
    <button type="button" className="review-coverage" aria-expanded={open} onClick={() => setOpen(!open)}>
      {label}<Icon name={open ? "chevronUp" : "chevronDown"} size={16}/>
    </button>
    <InlineReveal>{open && <div className="review-nutrients">
      <small>{coverage.personal ? t("Estimated share of your daily targets") : t("Estimated share of daily values")}</small>
      <dl>{nutrients.map(({ id, label, percent }) => <div key={id}>
        <dt>{t(label)}</dt><dd>{percent < 1 ? "<1" : Math.round(percent)}%</dd>
      </div>)}</dl>
    </div>}</InlineReveal>
  </>;
}

/** Top 3 lit nutrient callout pills overlaid on a meal hero. */
export function MealHighlights({ coverage }: { coverage: MealCoverage }) {
  const t = useT();
  const callouts = rankedNutrients(coverage).filter(item => item.percent >= LIT_PERCENT).slice(0, 3);
  return (
    <>
      {callouts.map(({ id, label, percent }, index) => (
        <span className={`mc-callout mc-callout-${index}`} key={id}
          style={{ "--mc-stat-color": familyColor(familyOf(id)) } as CSSProperties}>
          {t(label)} {Math.round(percent)}%
        </span>
      ))}
    </>
  );
}

export interface MealNutritionProps {
  coverage: MealCoverage;
  calories?: number | null;
  protein?: number | null;
  carbs?: number | null;
  fiber?: number | null;
  fat?: number | null;
  expandable?: boolean;
  children?: ReactNode;
}

/** Macro stat tiles, optional fat meta, optional children (estimate meta), and coverage ring card. */
export function MealNutrition({
  coverage,
  calories,
  protein,
  carbs,
  fiber,
  fat,
  expandable,
  children,
}: MealNutritionProps) {
  const t = useT();
  const stats = [
    { key: "calories", label: t("Calories"), value: calories, unit: "kcal", family: "coral" },
    { key: "protein", label: t("Protein"), value: protein, unit: "g", family: "sky" },
    { key: "carbs", label: t("Carbs"), value: carbs, unit: "g", family: "sun" },
    { key: "fiber", label: t("Fiber"), value: fiber, unit: "g", family: "leaf" },
  ] as const;
  return (
    <>
      <dl className="mc-stats">
        {stats.map((stat) => (
          <div key={stat.key} style={{ background: familySoft(stat.family), "--mc-stat-color": familyColor(stat.family) } as CSSProperties}>
            <dt>{stat.label}</dt>
            <dd>{stat.value == null ? "—" : `${stat.value} ${stat.unit}`}</dd>
          </div>
        ))}
      </dl>
      {fat != null ? <p className="mc-detail-meta">{t("{fat} g fat per serving", { fat })}</p> : null}
      {children}
      <div className="mc-detail-coverage">{expandable ? <NutrientDetails coverage={coverage}/> : <Coverage coverage={coverage}/>}</div>
    </>
  );
}
