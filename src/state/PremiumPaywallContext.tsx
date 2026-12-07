import { createContext, useContext } from "react";

export interface PremiumPaywallContextValue {
  isClaimed: boolean;
  claimedAt: string | null;
  isOfferOpen: boolean;
  showTodayBanner: boolean;
  openPaywall: (trigger: "banner" | "account") => void;
}

export const PremiumPaywallContext = createContext<PremiumPaywallContextValue | null>(null);

/** Reads the optional Round 11 paywall context, returning null when outside a provider. */
export function usePremiumPaywallOptional(): PremiumPaywallContextValue | null {
  return useContext(PremiumPaywallContext);
}
