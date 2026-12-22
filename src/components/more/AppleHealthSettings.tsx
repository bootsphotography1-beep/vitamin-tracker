import { useEffect, useState } from "react";
import { msg, useT } from "../../i18n";
import {
  APPLE_HEALTH_ENABLED_EVENT,
  APPLE_HEALTH_MEAL_WRITE_EVENT,
  APPLE_HEALTH_WRITE_ERROR_EVENT,
  clearAppleHealthWriteError,
  getLastAppleHealthWriteError,
  isAppleHealthAvailable,
  isAppleHealthEnabled,
  isAppleHealthMealWriteEnabled,
  requestAppleHealthAccess,
  setAppleHealthEnabled,
  setAppleHealthMealWriteEnabled,
  supportsRecentWorkouts,
} from "../../lib/appleHealth";
import {
  APPLE_HEALTH_READS_EVENT,
  loadAppleHealthReadPrefs,
  setAppleHealthReadOn,
  type AppleHealthReadKind,
} from "../../lib/appleHealthReads";
import { haptic } from "../../lib/haptics";
import { MoCard, MoPageHead, MoRow, MoSection, MoToggleRow } from "./MoreUi";
import { clockLabel } from "./moreModel";
import { WaterHealthToggle } from "./WaterHealthToggle";

const ACCESS_ERROR = msg("Mike couldn’t ask Apple Health for access. Try again, or check Health › Profile › Apps › Mike.");
const SAVE_ERROR = msg("Mike couldn’t save that setting. Nothing was changed.");

/** Apple Health (Figma 303:6752 / 304:7041): connection status, what Mike reads, what Mike writes.
 *  Mike never prompts on its own: access is asked for only when the person connects or turns writing on. */
export function AppleHealthSettings({ onBack }: { onBack: () => void }) {
  const t = useT();
  const [available, setAvailable] = useState<boolean | null>(null);
  const [connected, setConnected] = useState(isAppleHealthEnabled);
  const [reads, setReads] = useState(loadAppleHealthReadPrefs);
  const [writes, setWrites] = useState(isAppleHealthMealWriteEnabled);
  const [writeError, setWriteError] = useState<string | null>(getLastAppleHealthWriteError);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void isAppleHealthAvailable().then((ok) => {
      if (cancelled) return;
      setAvailable(ok);
      if (ok && isAppleHealthEnabled()) setCheckedAt(new Date());
    });
    const refresh = () => {
      setConnected(isAppleHealthEnabled());
      setReads(loadAppleHealthReadPrefs());
      setWrites(isAppleHealthMealWriteEnabled());
      setWriteError(getLastAppleHealthWriteError());
    };
    const events = [APPLE_HEALTH_ENABLED_EVENT, APPLE_HEALTH_MEAL_WRITE_EVENT, APPLE_HEALTH_WRITE_ERROR_EVENT, APPLE_HEALTH_READS_EVENT];
    for (const name of events) window.addEventListener(name, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      cancelled = true;
      for (const name of events) window.removeEventListener(name, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  const connect = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await requestAppleHealthAccess();
    } catch {
      setBusy(false);
      setError(t(ACCESS_ERROR));
      return;
    }
    setBusy(false);
    if (!setAppleHealthEnabled(true)) {
      setError(t(SAVE_ERROR));
      return;
    }
    haptic("success");
    setConnected(true);
    setCheckedAt(new Date());
  };

  const disconnect = () => {
    setError(null);
    if (!setAppleHealthEnabled(false)) {
      setError(t(SAVE_ERROR));
      return;
    }
    haptic("selection");
    setConnected(false);
    setCheckedAt(null);
  };

  const toggleRead = (kind: AppleHealthReadKind) => {
    setError(null);
    const next = !reads[kind];
    if (!setAppleHealthReadOn(kind, next)) {
      setError(t(SAVE_ERROR));
      return;
    }
    haptic("selection");
    setReads((current) => ({ ...current, [kind]: next }));
  };

  const toggleWrites = async () => {
    if (busy) return;
    setError(null);
    if (writes) {
      if (!setAppleHealthMealWriteEnabled(false)) {
        setError(t(SAVE_ERROR));
        return;
      }
      haptic("selection");
      setWrites(false);
      return;
    }
    setBusy(true);
    try {
      await requestAppleHealthAccess();
    } catch {
      setBusy(false);
      setError(t(ACCESS_ERROR));
      return;
    }
    setBusy(false);
    if (!setAppleHealthMealWriteEnabled(true)) {
      setError(t(SAVE_ERROR));
      return;
    }
    clearAppleHealthWriteError();
    haptic("selection");
    setWrites(true);
  };

  const unavailable = available === false;
  const statusDetail = unavailable
    ? t("Available in the iPhone app")
    : connected
      ? checkedAt ? t("Last read {time}", { time: clockLabel(checkedAt.getHours(), checkedAt.getMinutes()) }) : t("Reading what you allow")
      : t("Mike reads nothing until you connect");

  return (
    <div className="mo-page" data-testid="apple-health-settings">
      <MoPageHead title="Apple Health" onBack={onBack} />

      <MoCard testId="apple-health-status">
        {connected && !unavailable ? (
          <MoRow icon="heart" title={t("Connected")} detail={statusDetail} testId="apple-health-connected" />
        ) : (
          <MoRow
            icon="heart"
            title={unavailable ? "Apple Health" : t("Connect Apple Health")}
            detail={statusDetail}
            arrow={!unavailable}
            disabled={unavailable || busy || available == null}
            testId="apple-health-connect"
            onClick={unavailable ? undefined : () => void connect()}
          />
        )}
      </MoCard>

      <MoSection label={t("Mike reads")} note={t("Fills in your body details")} testId="apple-health-reads">
        <MoCard>
          <MoToggleRow icon="weight" title={t("Weight")} on={connected && reads.weight} disabled={!connected || unavailable} testId="health-read-weight" onToggle={() => toggleRead("weight")} />
          <MoToggleRow icon="user" title={t("Height")} on={connected && reads.height} disabled={!connected || unavailable} testId="health-read-height" onToggle={() => toggleRead("height")} />
          <MoToggleRow icon="flame" title={t("Active energy")} on={connected && reads.activeEnergy} disabled={!connected || unavailable} testId="health-read-energy" onToggle={() => toggleRead("activeEnergy")} />
          <MoToggleRow icon="sleep" title={t("Sleep")} on={connected && reads.sleep} disabled={!connected || unavailable} testId="health-read-sleep" onToggle={() => toggleRead("sleep")} />
          {supportsRecentWorkouts() && <MoToggleRow icon="heart" title={t("Workouts")} detail={t("Sessions and average heart rate in Train and Today")} on={connected && reads.workouts} disabled={!connected || unavailable} testId="health-read-workouts" onToggle={() => toggleRead("workouts")} />}
        </MoCard>
      </MoSection>

      <MoSection label={t("Mike writes")} testId="apple-health-writes">
        <MoCard>
          <MoToggleRow
            icon="leaf"
            title={t("Nutrition")}
            detail={t("Macros and 31 micronutrients")}
            on={!unavailable && writes}
            disabled={unavailable || busy}
            testId="health-write-nutrition"
            onToggle={() => void toggleWrites()}
          />
          <WaterHealthToggle disabled={unavailable} />
        </MoCard>
        {writes && writeError ? <p className="mo-footnote" role="status" data-testid="apple-health-write-error">{writeError}</p> : null}
      </MoSection>

      {error ? <p className="mo-footnote" role="alert" data-testid="apple-health-settings-error" style={{ color: "var(--mo-danger)" }}>{error}</p> : null}
      <p className="mo-footnote">{t("To change access later, open the Health app, then Profile, Apps, Mike.")}</p>
      {connected && !unavailable ? (
        <MoCard>
          <MoRow title={t("Stop reading Apple Health")} detail={t("Mike keeps what you already logged")} testId="apple-health-disconnect" onClick={disconnect} />
        </MoCard>
      ) : null}
    </div>
  );
}
