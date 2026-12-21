import "../../styles/v7/v7.css";
import { Num } from "./Num";
import type { MicroShare } from "../../lib/v7Micros";
import { useT } from "../../i18n";

/** "Micronutrients in this entry" with its "% daily value" list. */
export function MicroList({ rows }: { rows: ReadonlyArray<{ id: string } & Pick<MicroShare, "label" | "pct" | "amount" | "unit" | "tone">> }) {
  const t = useT();
  if (rows.length === 0) return null;
  return (
    <>
      <div className="v7-micro-head">
        <p className="v7-micro-title">{t("Micronutrients in this entry")}</p>
        <p className="v7-micro-dv">{t("% daily value")}</p>
      </div>
      <div className="v7-card v7-micro-list">
        {rows.map((r) => (
          <div key={r.id} className="v7-micro-row">
            <span className="v7-micro-name">{t(r.label)}</span>
            <span className="v7-bar-track">
              <span className="v7-bar-fill" data-tone={r.tone} style={{ display: "block", width: Math.max(5, Math.min(100, r.pct) * 0.34) }} />
            </span>
            <span className="v7-micro-pct" data-tone={r.tone}><Num>{r.pct}%</Num></span>
            <span className="v7-micro-amt"><Num>{formatAmount(r.amount)} {r.unit}</Num></span>
          </div>
        ))}
      </div>
    </>
  );
}

function formatAmount(n: number): string {
  if (n >= 100) return String(Math.round(n));
  if (n >= 10) return String(Math.round(n * 10) / 10);
  return String(Math.round(n * 100) / 100);
}
