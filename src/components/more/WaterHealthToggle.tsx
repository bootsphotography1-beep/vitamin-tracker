import { useEffect, useState } from "react";
import { msg, useT } from "../../i18n";
import {
  APPLE_HEALTH_WATER_WRITE_EVENT,
  canWriteAppleHealthWater,
  isAppleHealthWaterWriteEnabled,
  requestAppleHealthWaterAccess,
  setAppleHealthWaterWriteEnabled,
} from "../../lib/appleHealthWater";
import { haptic } from "../../lib/haptics";
import { MoToggleRow } from "./MoreUi";

const ACCESS_ERROR = msg("Mike couldn’t ask Apple Health for access. Try again, or check Health › Profile › Apps › Mike.");
const SAVE_ERROR = msg("Mike couldn’t save that setting. Nothing was changed.");

/** The "Save water to Apple Health" row on its own, so the Water sheet can
 *  mount the same toggle. Renders nothing where water writing cannot exist
 *  (browser, or a native build without the water methods). */
export function WaterHealthToggle({ testId = "health-write-water", disabled = false }: { testId?: string; disabled?: boolean }) {
  const t = useT();
  const [on, setOn] = useState(isAppleHealthWaterWriteEnabled);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const refresh = () => setOn(isAppleHealthWaterWriteEnabled());
    window.addEventListener(APPLE_HEALTH_WATER_WRITE_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(APPLE_HEALTH_WATER_WRITE_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  if (!canWriteAppleHealthWater()) return null;

  const toggle = async () => {
    if (busy) return;
    setError(null);
    if (on) {
      if (!setAppleHealthWaterWriteEnabled(false)) {
        setError(t(SAVE_ERROR));
        return;
      }
      haptic("selection");
      setOn(false);
      return;
    }
    setBusy(true);
    try {
      await requestAppleHealthWaterAccess();
    } catch {
      setBusy(false);
      setError(t(ACCESS_ERROR));
      return;
    }
    setBusy(false);
    if (!setAppleHealthWaterWriteEnabled(true)) {
      setError(t(SAVE_ERROR));
      return;
    }
    haptic("selection");
    setOn(true);
  };

  return (
    <>
      <MoToggleRow
        icon="water"
        title={t("Save water to Apple Health")}
        on={on}
        disabled={disabled || busy}
        testId={testId}
        onToggle={() => void toggle()}
      />
      {error ? (
        <p className="mo-footnote" role="alert" data-testid={`${testId}-error`} style={{ color: "var(--mo-danger)" }}>
          {error}
        </p>
      ) : null}
    </>
  );
}
