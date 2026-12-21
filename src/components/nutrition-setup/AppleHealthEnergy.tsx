import { useEffect, useState } from "react";
import { useT } from "../../i18n";
import {
  APPLE_HEALTH_ENABLED_EVENT,
  APPLE_HEALTH_ENABLED_KEY,
  isAppleHealthEnabled,
  readAppleHealthDailyEnergy,
  type MikeHealthDailyEnergy,
} from "../../lib/appleHealth";
import { healthDateLabel } from "./healthFormat";

export interface AppleHealthEnergyProps {
  /** The local day to read (YYYY-MM-DD). */
  date: string;
}

/** One reading, together with the day it belongs to. */
interface Reading {
  date: string;
  energy: MikeHealthDailyEnergy;
}

const EMPTY_ENERGY: MikeHealthDailyEnergy = {
  activeKcal: null,
  restingKcal: null,
  totalKcal: null,
};

/**
 * A compact readout of the active and resting energy Apple Health recorded for one day.
 *
 * It shows NOTHING unless the person enabled the connection. The amount is
 * only shown once the bridge has answered FOR THAT DAY: while the read is
 * in flight the readout stays quiet, and the previous day's amount is never
 * carried over to a new date. A zero is shown only when the bridge really
 * reported zero; missing resting energy never invents 0.
 *
 * No sample is ever stored: every render asks the bridge again.
 */
export function AppleHealthEnergy({ date }: AppleHealthEnergyProps) {
  const t = useT();
  const [enabled, setEnabled] = useState(isAppleHealthEnabled);
  const [reading, setReading] = useState(false);
  const [result, setResult] = useState<Reading | null>(null);

  useEffect(() => {
    const refresh = () => {
      const next = isAppleHealthEnabled();
      setEnabled(next);
      if (!next) setResult(null);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key == null || event.key === APPLE_HEALTH_ENABLED_KEY) refresh();
    };
    window.addEventListener(APPLE_HEALTH_ENABLED_EVENT, refresh);
    window.addEventListener("storage", onStorage);
    refresh();
    return () => {
      window.removeEventListener(APPLE_HEALTH_ENABLED_EVENT, refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setReading(true);
    readAppleHealthDailyEnergy(date)
      .then((energy) => {
        if (cancelled || !isAppleHealthEnabled()) return;
        setResult({ date, energy });
        setReading(false);
      })
      .catch(() => {
        if (cancelled || !isAppleHealthEnabled()) return;
        setResult({ date, energy: EMPTY_ENERGY });
        setReading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [date, enabled]);

  if (!enabled) return null;

  // The reading for THIS day only: a result from another day is never shown.
  const current = result && result.date === date ? result.energy : null;
  const bothPresent = current != null && current.activeKcal != null && current.restingKcal != null;
  const label = bothPresent
    ? t("Calories out · {date}", { date: healthDateLabel(date) })
    : current?.restingKcal != null && current.activeKcal == null
      ? t("Resting energy · {date}", { date: healthDateLabel(date) })
      : t("Active energy · {date}", { date: healthDateLabel(date) });

  return (
    <div className="ns-energy" data-testid="apple-health-energy">
      <p className="ns-energy-label">{label}</p>
      {current == null || reading ? (
        <p className="ns-energy-empty">{t("Reading Apple Health…")}</p>
      ) : current.totalKcal == null ? (
        <p className="ns-energy-empty">{t("No active or resting energy data for this day.")}</p>
      ) : (
        <>
          <p className="mike-energy-value ns-energy-value" data-testid="apple-health-amount">
            {Math.round(current.totalKcal)} <span className="mike-energy-unit">kcal</span>
          </p>
          {bothPresent ? (
            <p className="ns-energy-source" data-testid="apple-health-energy-breakdown">
              {t("Active {active} kcal · Resting {resting} kcal", { active: Math.round(current.activeKcal!), resting: Math.round(current.restingKcal!) })}
            </p>
          ) : null}
        </>
      )}
      <p className="ns-energy-source">{t("Source · Apple Health")}</p>
    </div>
  );
}
