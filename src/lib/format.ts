import { NUTRIENT_MAP, type NutrientId, type Unit } from "../data/nutrients";
import { percentOfDailyValue, type NutrientTotal } from "./nutrition";
import { formatNumber as formatLocaleNumber, isEnglish, t } from "../i18n";

/** A rounded amount as text: English keeps the app's plain "1.5"; other
 *  languages use their own decimal mark ("1,5"), still without grouping. */
function amountText(value: number): string {
  return isEnglish() ? String(value) : formatLocaleNumber(value, { useGrouping: false, maximumFractionDigits: 1 });
}

export function formatNumber(v: number, unit: Unit): string {
  switch (unit) {
    case "kcal":
      return amountText(Math.round(v));
    case "g":
      return v >= 10 ? amountText(Math.round(v)) : amountText(Math.round(v * 10) / 10);
    case "mg":
      return v >= 100 ? amountText(Math.round(v)) : amountText(Math.round(v * 10) / 10);
    case "mcg":
    case "mcg DFE":
    case "mcg RAE":
      return amountText(Math.round(v * 10) / 10);
  }
}

export function formatNutrient(total: NutrientTotal): string {
  if (total.sum == null) return "—";
  return formatNumber(total.sum, total.unit);
}

export function withUnit(total: NutrientTotal): string {
  return total.sum == null ? "—" : `${formatNumber(total.sum, total.unit)} ${total.unit}`;
}

/** Rounding-safe thousands separator like the design ("1,300 mg"); other
 *  languages group their own way ("1.300", "1 300"). */
export function groupThousands(n: number): string {
  return isEnglish() ? n.toLocaleString("en-US") : formatLocaleNumber(n);
}

/** "234 / 1,300 mg" style heading value. */
export function headValue(total: NutrientTotal): string {
  const dv = NUTRIENT_MAP[total.id].dailyValue;
  if (total.sum == null) return t("Incomplete data");
  const base = dv == null
    ? `${formatNumber(total.sum, total.unit)} ${total.unit}`
    : `${formatNumber(total.sum, total.unit)} / ${groupThousands(dv)} ${total.unit}`;
  if (!total.complete) return t("{value} · Partial data", { value: base });
  return base;
}

/** Coverage label for a nutrient total: unknown vs partial vs complete. */
export function coverageLabel(total: NutrientTotal): string | null {
  if (total.sum == null) return t("Incomplete data");
  if (!total.complete) return t("Partial data");
  return null;
}

export function pctLabel(total: NutrientTotal): string | null {
  const pct = percentOfDailyValue(total);
  return pct == null ? null : `${Math.round(pct)}%`;
}

export function foodSourceLine(f: { source: string; fdcId?: number }): string {
  return f.source === "usda" ? "USDA" : t("Nutrition label");
}

export function sourceUrl(f: { source: string; fdcId?: number }): string | null {
  return f.source === "usda" && f.fdcId
    ? `https://fdc.nal.usda.gov/food-details/${f.fdcId}/nutrients`
    : null;
}

export function nutrientLabel(id: NutrientId): string {
  return t(NUTRIENT_MAP[id].label);
}

/** Local clock time for a logged entry (`8:12 AM` / locale short time). */
export function formatLogTime(addedAt: number | null | undefined): string {
  if (addedAt == null || !Number.isFinite(addedAt) || addedAt <= 0) return "";
  const date = new Date(addedAt);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** Format a local timestamp as `HH:mm` for `<input type="time">`. */
export function timestampToTimeInput(addedAt: number | null | undefined): string {
  if (addedAt == null || !Number.isFinite(addedAt) || addedAt <= 0) return "";
  const date = new Date(addedAt);
  if (Number.isNaN(date.getTime())) return "";
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** Apply an `HH:mm` string onto `dateKey` (`YYYY-MM-DD`), falling back to `baseMs` date. */
export function applyTimeInputToDate(baseMs: number, dateKey: string, hhmm: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return baseMs;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return baseMs;
  const dateParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (dateParts) {
    const next = new Date(Number(dateParts[1]), Number(dateParts[2]) - 1, Number(dateParts[3]), hours, minutes, 0, 0);
    if (!Number.isNaN(next.getTime())) return next.getTime();
  }
  const fallback = new Date(baseMs);
  if (Number.isNaN(fallback.getTime())) return baseMs;
  fallback.setHours(hours, minutes, 0, 0);
  return fallback.getTime();
}
