import type { NutrientId } from "../data/nutrients";
import { buildCompactMacros } from "./macroTotalsModel";

/** Compact inline macro summary (`P 7g  C 9g  F 6.4g`) for diary, search, and quick-log rows. */
export function CompactMacros({
  per100g,
  grams,
}: {
  per100g: Partial<Record<NutrientId, number | null>> | null | undefined;
  grams: number;
}) {
  const segments = buildCompactMacros(per100g, grams);
  return (
    <span
      className="mike-food-macros-line"
      aria-label={segments.map((s) => `${s.label} ${s.valueText}`).join(", ")}
    >
      {segments.map((seg) => (
        <span key={seg.id} className="mike-compact-macro">
          <span className={`mike-macro-key is-${seg.slug}`} aria-hidden="true">
            {seg.letter}
          </span>
          <span className="mike-macro-val">{seg.valueText}</span>
        </span>
      ))}
    </span>
  );
}
