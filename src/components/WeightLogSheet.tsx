import { useEffect, useId, useState, type FormEvent } from "react";
import { useT } from "../i18n";
import {
  deleteManualWeightEntry,
  saveManualWeightEntry,
  weighInReadingInRange,
  type MergedWeightPoint,
} from "../lib/bodyMetrics";
import { haptic } from "../lib/haptics";
import { kgToLb, lbToKg, loadUnitSystem, type UnitSystem } from "./nutrition-setup/units";
import { Button } from "./ui/Button";
import { Icon } from "./ui/Icon";
import { useExitGhost } from "./motion/exitGhost";

export interface WeightLogSheetProps {
  open: boolean;
  date: string;
  series: readonly MergedWeightPoint[];
  onClose: () => void;
  onSaved: () => void;
}

function displayWeightNumber(kg: number, units: UnitSystem): number {
  const value = units === "imperial" ? kgToLb(kg) : kg;
  return Math.round(value * 10) / 10;
}

/** "Wed, Dec 2" for a YYYY-MM-DD key (the key itself if it can't be read). */
function formatWeighInDate(dateKey: string): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!parts) return dateKey;
  const date = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
  return date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

export function WeightLogSheet({ open, date, series, onClose, onSaved }: WeightLogSheetProps) {
  const t = useT();

  // React removes this overlay in one commit; a copy plays the exit (motion/exitGhost.ts).
  const exitRef = useExitGhost<HTMLDivElement>("sheet", { panel: ".mike-sheet" });
  const units = loadUnitSystem();
  const unitLabel = units === "imperial" ? "lb" : "kg";
  const titleId = useId();
  const inputId = useId();

  const [valueText, setValueText] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const latest = series[0];
    setValueText(latest ? String(displayWeightNumber(latest.kg, units)) : "");
    setError(null);
  }, [open, series, units]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const num = Number(valueText.trim());
    if (!Number.isFinite(num) || num <= 0) {
      setError(t("Enter a weight reading."));
      return;
    }
    // Bounds are checked in the unit typed (35 to 990 lb, or 15 to 450 kg), inclusive.
    const kg = units === "imperial" ? lbToKg(valueText) : num;
    if (!weighInReadingInRange(num, units) || kg == null || !Number.isFinite(kg)) {
      setError(units === "imperial" ? t("Enter a weight between 35 and 990 lb.") : t("Enter a weight between 15 and 450 kg."));
      return;
    }
    saveManualWeightEntry(date, kg);
    haptic("success");
    onSaved();
    onClose();
  };

  return (
    <div
      ref={exitRef}
      className="mike-sheet-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="mike-sheet mike-weight-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="weight-log-sheet"
      >
        <div className="mike-sheet-head">
          <h2 id={titleId} className="mike-sheet-title">{t("Log weight")}</h2>
          <button type="button" className="mike-close-btn" aria-label={t("Close")} onClick={onClose}>
            <Icon name="close" size={20} />
          </button>
        </div>

        <form onSubmit={submit} className="mike-weight-form">
          <label htmlFor={inputId} className="sr-only">{t("Weight ({unit})", { unit: unitLabel })}</label>
          <div className="mike-weight-input-row">
            <input
              id={inputId}
              type="text"
              inputMode="decimal"
              className="mike-weight-large-input"
              data-testid="weight-log-input"
              placeholder={units === "imperial" ? "168.4" : "76.4"}
              value={valueText}
              onChange={(e) => {
                setValueText(e.target.value);
                setError(null);
              }}
              autoFocus
            />
            <span className="mike-weight-unit-badge">{unitLabel}</span>
          </div>
          {error ? <p className="field-error" role="alert">{error}</p> : null}
          <Button type="submit" data-testid="weight-log-save">{t("Save")}</Button>
        </form>

        {series.length > 0 ? (
          <div className="mike-weight-history">
            <h3 className="mike-weight-history-title">{t("Recent weigh-ins")}</h3>
            <ul className="mike-weight-history-list">
              {series.slice(0, 10).map((pt) => (
                <li key={pt.id} className="mike-weight-history-row" data-testid={`weight-history-row-${pt.date}`}>
                  <span className="mike-weight-history-date">{formatWeighInDate(pt.date)}</span>
                  <span className="mike-weight-history-right">
                    <strong className="mike-weight-history-val">
                      {displayWeightNumber(pt.kg, units)} {unitLabel}
                    </strong>
                    <span className="mike-weight-source-tag">
                      {pt.source === "health" ? t("Health") : t("You")}
                    </span>
                    {pt.source === "manual" ? (
                      <button
                        type="button"
                        className="mike-weight-del-btn"
                        aria-label={t("Delete weigh-in on {date}", { date: formatWeighInDate(pt.date) })}
                        onClick={() => {
                          haptic("light");
                          deleteManualWeightEntry(pt.id);
                          onSaved();
                        }}
                      >
                        <Icon name="trash" size={16} />
                      </button>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="mike-tile-caption">{t("No weigh-ins logged yet.")}</p>
        )}
      </div>
    </div>
  );
}
