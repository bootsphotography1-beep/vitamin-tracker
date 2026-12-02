import { useEffect, useState } from "react";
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
  const labelPrefix = bothPresent
    ? "Calories out"
    : current?.restingKcal != null && current.activeKcal == null
      ? "Resting energy"
      : "Active energy";

  return (
    <div className="ns-energy" data-testid="apple-health-energy">
      <p className="ns-energy-label">{labelPrefix} · {healthDateLabel(date)}</p>
      {current == null || reading ? (
        <p className="ns-energy-empty">Reading Apple Health…</p>
      ) : current.totalKcal == null ? (
        <p className="ns-energy-empty">No active or resting energy data for this day.</p>
      ) : (
        <>
          <p className="mike-energy-value ns-energy-value" data-testid="apple-health-amount">
            {Math.round(current.totalKcal)} <span className="mike-energy-unit">kcal</span>
          </p>
          {bothPresent ? (
            <p className="ns-energy-source" data-testid="apple-health-energy-breakdown">
              Active {Math.round(current.activeKcal!)} kcal · Resting {Math.round(current.restingKcal!)} kcal
            </p>
          ) : null}
        </>
      )}
      <p className="ns-energy-source">Source · Apple Health</p>
    </div>
  );
}
