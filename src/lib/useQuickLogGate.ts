import { useCallback } from "react";
import { useAppState } from "../state/AppStateContext";
import { usePremiumOptional } from "../state/PremiumContext";
import { gatePremiumFeature, type FeatureGateResult } from "./premiumGate";

export interface QuickLogGateOutcome {
  allowed: boolean;
  result: FeatureGateResult;
}

/**
 * Quick Log is Premium-only (`mike_pro` or grandfathered founding members, Fin 2026-12-20).
 * Every Quick Log entry point asks this before opening it:
 * - Premium: allowed.
 * - Not Premium, `paywall_enabled` off: a calm toast with the founding-members note, never a paywall.
 * - Not Premium, `paywall_enabled` on: Mike's upgrade sheet (iOS) or the web Premium message.
 *
 * `feedback: "caller"` skips the toast so a surface where the toast can't be seen (a modal
 * `<dialog>`) can show the message inline instead.
 */
export function useQuickLogGate() {
  const premium = usePremiumOptional();
  const { dispatch } = useAppState();
  return useCallback(
    async (opts: { feedback?: "toast" | "caller" } = {}): Promise<QuickLogGateOutcome> => {
      const result = premium
        ? await premium.checkFeatureAccess("quick_log")
        : await gatePremiumFeature("quick_log", { isPremium: false });
      if (!result.allowed && result.webMessage && opts.feedback !== "caller") {
        dispatch({ type: "toast", toast: { kind: "info", message: result.webMessage } });
      }
      return { allowed: result.allowed, result };
    },
    [premium, dispatch],
  );
}
