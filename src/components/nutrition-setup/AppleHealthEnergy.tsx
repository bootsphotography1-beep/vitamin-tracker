import { useEffect, useState } from "react";
import {
  APPLE_HEALTH_ENABLED_EVENT,
  APPLE_HEALTH_ENABLED_KEY,
  isAppleHealthEnabled,
  readAppleHealthActiveEnergy,
} from "../../lib/appleHealth";
import { healthDateLabel } from "./healthFormat";
import "../../styles/mike-nutrition-setup.css";

export interface AppleHealthEnergyProps {
  /** The local day to read (YYYY-MM-DD). */
  date: string;
}

/** One reading, together with the day it belongs to. */
interface Reading {
  date: string;
  kilocalories: number | null;
}

/**
 * A compact readout of the active energy Apple Health recorded for one day.
 *
 * It shows NOTHING unless the person enabled the connection. The amount is
 * only shown once the bridge has answered FOR THAT DAY: while the read is
 * in flight the readout stays quiet, and the previous day's amount is never
 * carried over to a new date. A zero is shown only when the bridge really
 * reported zero.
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
    readAppleHealthActiveEnergy(date)
      .then((amount) => {
        if (cancelled || !isAppleHealthEnabled()) return;
        setResult({ date, kilocalories: amount });
        setReading(false);
      })
      .catch(() => {
        if (cancelled || !isAppleHealthEnabled()) return;
        setResult({ date, kilocalories: null });
        setReading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [date, enabled]);

  if (!enabled) return null;

  // The reading for THIS day only: a result from another day is never shown.
  const current = result && result.date === date ? result : null;

  return (
    <div className="ns-energy" data-testid="apple-health-energy">
      <p className="ns-energy-label">Active energy · {healthDateLabel(date)}</p>
      {current == null || reading ? (
        <p className="ns-energy-empty">Reading Apple Health…</p>
      ) : current.kilocalories == null ? (
        <p className="ns-energy-empty">No active energy data for this day.</p>
      ) : (
        <p className="mike-energy-value ns-energy-value" data-testid="apple-health-amount">
          {Math.round(current.kilocalories)} <span className="mike-energy-unit">kcal</span>
        </p>
      )}
      <p className="ns-energy-source">Source · Apple Health</p>
    </div>
  );
}
