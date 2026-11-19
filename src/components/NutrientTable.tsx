import type { NutrientId } from "../data/nutrients";
import type { NutrientTotal } from "../lib/nutrition";
import type { NutritionProfile } from "../lib/nutrientReference";
import { buildProgressRow, type NutrientProgressRow } from "./nutrientProgressModel";
import { TABLE_SECTIONS } from "./reference/referenceState";

export interface NutrientTableProps {
  totals: Record<NutrientId, NutrientTotal>;
  profile: NutritionProfile;
  /** Opens the nutrient's education and logged food contributions. */
  onOpen: (nutrientId: NutrientId) => void;
}

/** The one scrolling nutrients list (design: Micronutrient progress).
 *
 *  Fiber keeps its own row and every one of the 29 micronutrients follows
 *  it, so all 30 detail links stay reachable. Each row carries the name,
 *  the amount against its reference, a 100% track and the state in words.
 *
 *  The row is a real button: it opens the nutrient's detail page, and the
 *  list restores its scroll and focus when the person comes back. */
export function NutrientTable({ totals, profile, onOpen }: NutrientTableProps) {
  return (
    <div className="mike-progress" data-testid="nutrient-table">
      <ProgressRow row={buildProgressRow("fiber", totals.fiber, profile)} onOpen={onOpen} />
      {TABLE_SECTIONS.map((section) => (
        <section key={section.id} className="mike-progress-section" aria-label={section.label}>
          <h2 className="mike-progress-section-title">{section.label}</h2>
          {section.nutrients.map((id) => (
            <ProgressRow key={id} row={buildProgressRow(id, totals[id], profile)} onOpen={onOpen} />
          ))}
        </section>
      ))}
    </div>
  );
}

function ProgressRow({ row, onOpen }: { row: NutrientProgressRow; onOpen: (id: NutrientId) => void }) {
  // The kind of reference is named whenever it is not the general Daily
  // Value, so an RDA is never mistaken for a label value.
  const kind = row.kind && row.kind !== "DV" ? row.kind : null;
  return (
    <button
      type="button"
      className={`mike-progress-row is-${row.status}`}
      data-nutrient={row.id}
      data-status={row.status}
      aria-label={`${row.label}: ${row.amountText}${kind ? ` ${kind}` : ""}. ${row.statusText}. Open details`}
      onClick={() => onOpen(row.id)}
    >
      <span className="mike-progress-head">
        <span className="mike-progress-name">{row.label}</span>
        <span className="mike-progress-amount">
          {row.amountText}
          {kind ? <span className="mike-progress-kind">{` · ${kind}`}</span> : null}
        </span>
      </span>
      <span className="mike-progress-track" role="presentation">
        <span
          className={`mike-progress-fill is-${row.status}`}
          style={{ width: `${row.fill * 100}%` }}
        />
      </span>
      <span className={`mike-progress-status is-${row.status}`}>{row.statusText}</span>
      {row.partial ? <span className="mike-progress-note">Partial food data</span> : null}
    </button>
  );
}
