import "../../styles/v7/v7.css";
import "../../styles/v7/today-v7.css";
import { Num } from "./Num";
import type { MicronutrientScore } from "../diaryNutrientPreviewModel";

const ELECTROLYTES = new Set(["potassium", "sodium", "chloride"]);

/** The buddy's line above the micros card. */
export function V7TodayBubble({ score, hasEntries }: { score: MicronutrientScore; hasEntries: boolean }) {
  return (
    <p className="v7-today-bubble" data-testid="v7-today-bubble">
      {hasEntries ? <><Num>{score.covered} of {score.total}</Num> at 100% so far.</> : "Log a food and the count starts."}
    </p>
  );
}

/** Micros card (frame 04): a ring with covered / total, and Vitamins, Minerals and Electrolytes counts. */
export function V7TodayMicros({ score, hasEntries }: { score: MicronutrientScore; hasEntries: boolean }) {
  const electro = score.segments.filter((s) => ELECTROLYTES.has(s.id));
  const electroCovered = electro.filter((s) => s.state === "covered").length;
  const minerals = { covered: score.minerals.covered - electro.filter((s) => s.group === "mineral" && s.state === "covered").length, total: score.minerals.total - electro.filter((s) => s.group === "mineral").length };
  const rows: Array<{ label: string; tone: "vitamin" | "mineral" | "electrolyte"; covered: number; total: number }> = [
    { label: "Vitamins", tone: "vitamin", covered: score.vitamins.covered, total: score.vitamins.total },
    { label: "Minerals", tone: "mineral", covered: Math.max(0, minerals.covered), total: Math.max(0, minerals.total) },
    ...(electro.length ? [{ label: "Electrolytes", tone: "electrolyte" as const, covered: electroCovered, total: electro.length }] : []),
  ];
  const r = 42;
  const circ = 2 * Math.PI * r;
  const fraction = score.total > 0 ? score.covered / score.total : 0;
  return (
    <section className="v7 v7-card v7-today-micros" aria-label="Micronutrients" data-testid="v7-today-micros">
      <div className="v7-today-ring" role="img" aria-label={`${score.covered} of ${score.total} micronutrients at 100%`}>
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r={r} fill="none" stroke="var(--v7-rule)" strokeWidth="8" />
          <circle cx="50" cy="50" r={r} fill="none" stroke="var(--v7-vitamin-fill)" strokeWidth="8" strokeLinecap="round" strokeDasharray={`${hasEntries ? fraction * circ : 0} ${circ}`} transform="rotate(-90 50 50)" />
        </svg>
        <div className="v7-today-ring-text">
          <Num className="v7-today-ring-num">{score.covered}/{score.total}</Num>
          <span>at 100%</span>
        </div>
      </div>
      <div className="v7-today-families">
        {rows.map((row) => (
          <div key={row.label} className="v7-today-family">
            <i className="v7-dot" data-tone={row.tone} style={{ width: 8, height: 8 }} />
            <span className="v7-today-family-name">{row.label}</span>
            <span className="v7-today-family-count"><Num>{row.covered} of {row.total}</Num></span>
          </div>
        ))}
      </div>
    </section>
  );
}
