import { useState } from "react";
import { useAppState } from "../state/AppStateContext";
import { setPendingPreferencesSubpage } from "../lib/gettingStartedModel";
import { useVerificationChip } from "../lib/foodVerification/status";
import { VerificationExplainerSheet, VerificationStatusBlock } from "./VerificationChip";

/** Status chip, one-line explanation and explainer sheet for a custom food on
 *  its detail. Renders nothing for quick-macro entries and for foods that were
 *  never queued, so no state is ever claimed that did not happen. */
export function CustomFoodVerificationBlock({ foodId }: { foodId: string }) {
  const { state, dispatch } = useAppState();
  const custom = state.customFoods.find((food) => food.id === foodId);
  const chip = useVerificationChip(custom);
  const [open, setOpen] = useState(false);
  if (!custom || !chip) return null;
  return (
    <>
      <VerificationStatusBlock state={chip} onOpenExplainer={() => setOpen(true)} />
      {open && chip !== "checking" ? (
        <VerificationExplainerSheet
          state={chip}
          onClose={() => setOpen(false)}
          onReadMore={() => {
            setOpen(false);
            setPendingPreferencesSubpage("privacy");
            dispatch({ type: "navigate", view: "preferences" });
          }}
        />
      ) : null}
    </>
  );
}
