import { useCallback } from "react";
import { setPendingPreferencesSubpage } from "../../lib/gettingStartedModel";
import { useAppState } from "../../state/AppStateContext";
import { useNutrientNudgesOptional, type NudgeAccess } from "../../state/NutrientNudgeContext";
import { GapsSheet } from "./GapsSheet";
import { NudgeExplainerSheet } from "./NudgeExplainerSheet";

/** Opens Profile › Notifications from anywhere (the Gaps sheet, a denied explainer). */
export function useOpenNotificationSettings() {
  const { dispatch } = useAppState();
  return useCallback(() => {
    setPendingPreferencesSubpage("notifications");
    dispatch({ type: "navigate", view: "preferences" });
  }, [dispatch]);
}

/** The explainer and the Gaps sheet, over whatever screen is showing. */
export function NudgeHost() {
  const nudges = useNutrientNudgesOptional();
  const openSettings = useOpenNotificationSettings();
  const closeExplainer = nudges?.closeExplainer;
  const onExplainerClose = useCallback((result: NudgeAccess | null) => {
    closeExplainer?.();
    // iOS said no (now or before): Settings shows how to turn notifications back on.
    if (result === "denied") openSettings();
  }, [closeExplainer, openSettings]);
  if (!nudges) return null;
  return (
    <>
      {nudges.explainerOpen ? <NudgeExplainerSheet onTurnOn={nudges.turnOn} onClose={onExplainerClose} /> : null}
      {nudges.gaps.open ? (
        <GapsSheet
          evaluation={nudges.evaluation}
          daily={nudges.daily}
          picked={nudges.settings.nutrients}
          note={nudges.gaps.note}
          onClose={nudges.closeGaps}
          onOpenSettings={() => {
            nudges.closeGaps();
            openSettings();
          }}
        />
      ) : null}
    </>
  );
}
