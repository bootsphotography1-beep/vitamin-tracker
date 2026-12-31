import type { scaleFood } from "../../lib/nutrition";
import { t, useT } from "../../i18n";
import { EasedNumber } from "../orbit/EasedNumber";
import { macroFigure } from "./amounts";

export type Scaled = Pick<ReturnType<typeof scaleFood>, "energy" | "protein" | "carbohydrates" | "totalFat">;

const MACROS = [["protein", "P"], ["carbohydrates", "C"], ["totalFat", "F"]] as const;

/** "105 cal  1.3P  27C  0.4F": the figures in grey, the letter in the macro's colour. Drawing only; whoever shows it says the
 *  same numbers in words. `live` counts to a new amount instead of swapping. */
export function MacroLine({ scaled, live = false, className = "" }: { scaled: Scaled; live?: boolean; className?: string }) {
  const t = useT();
  const figure = (value: number, format: (n: number) => string) => (live ? <EasedNumber value={value} format={format} /> : format(value));
  return (
    <span className={`afs-macros${className ? ` ${className}` : ""}`} aria-hidden="true">
      <span className="afs-cal">{scaled.energy == null ? "—" : figure(scaled.energy, (n) => String(Math.round(n)))} {t("cal")}</span>
      {MACROS.map(([id, letter]) => (
        <span key={id} data-macro={id}>{scaled[id] == null ? "—" : figure(scaled[id], macroFigure)}<i>{letter}</i></span>
      ))}
    </span>
  );
}

/** The same numbers for VoiceOver. */
export function macroWords({ energy, protein, carbohydrates, totalFat }: Scaled): string {
  const part = (label: string, n: number | null) => (n == null ? null : `${label} ${macroFigure(n)} g`);
  return [energy == null ? null : `${t("Calories")} ${Math.round(energy)}`, part(t("Protein"), protein), part(t("Carbs"), carbohydrates), part(t("Fat"), totalFat)]
    .filter(Boolean).join(", ");
}
