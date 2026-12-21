import "../../styles/v7/v7.css";
import "../../styles/v7/portion-v7.css";
import type { MicroShare } from "../../lib/v7Micros";
import { Num } from "./Num";
import { useT } from "../../i18n";

function formatAmount(n: number): string {
  if (n >= 100) return String(Math.round(n));
  if (n >= 10) return String(Math.round(n * 10) / 10);
  return String(Math.round(n * 100) / 100);
}

/** "Micros in this serving" (Figma v9.1 food detail): a plain grouped list, a dot, the name and the amount. Vitamins read
 *  as a ring, minerals as a blue dot and electrolytes as a green one, the same colours Today uses. */
export function PortionMicros({ rows }: { rows: ReadonlyArray<Pick<MicroShare, "id" | "label" | "amount" | "unit" | "tone">> }) {
  const t = useT();
  if (rows.length === 0) return null;
  return (
    <section className="v7-portion-micros-block" aria-label={t("Micros in this serving")} data-testid="portion-micros-list">
      <p className="v7-portion-micros-title">{t("Micros in this serving")}</p>
      <div className="v7-card v7-portion-micro-list">
        {rows.map((row) => (
          <div key={row.id} className="v7-portion-micro-row">
            <i className="v7-portion-micro-dot" data-tone={row.tone} aria-hidden="true" />
            <span className="v7-portion-micro-name">{t(row.label)}</span>
            <span className="v7-portion-micro-amt"><Num>{formatAmount(row.amount)} {row.unit}</Num></span>
          </div>
        ))}
      </div>
    </section>
  );
}
