import type { NutrientId } from "../data/nutrients";
import { buildCompactMacros } from "./macroTotalsModel";
import { useT } from "../i18n";

/** "19g" renders as "19" and "g" in two spans, so a stylesheet can set the unit apart ("19 g")
 *  while the text and the accessible name stay "19g". */
function splitUnit(text: string) {
  const m = /^(.*?)(g)$/.exec(text);
  if (!m) return text;
  return (
    <>
      <span className="mike-macro-num">{m[1]}</span>
      <span className="mike-macro-unit">{m[2]}</span>
    </>
  );
}

/** Compact inline macro summary (`P 7g  C 9g  F 6.4g`) for diary, search, and quick-log rows. */
export function CompactMacros({
  per100g,
  grams,
}: {
  per100g: Partial<Record<NutrientId, number | null>> | null | undefined;
  grams: number;
}) {
  const t = useT();
  const segments = buildCompactMacros(per100g, grams);
  return (
    <span
      className="mike-food-macros-line"
      aria-label={segments.map((s) => t("{label} {value}", { label: t(s.label), value: s.valueText })).join(", ")}
    >
      {segments.map((seg) => (
        <span key={seg.id} className="mike-compact-macro">
          <span className={`mike-macro-key is-${seg.slug}`} aria-hidden="true">
            {seg.letter}
          </span>
          <span className="mike-macro-val">{splitUnit(seg.valueText)}</span>
        </span>
      ))}
    </span>
  );
}
