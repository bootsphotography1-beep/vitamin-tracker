import type { AuthUser } from "../../lib/supabaseAuth";
import { readPaywallRecord } from "../../lib/premiumOffer";
import { usePremiumOptional } from "../../state/PremiumContext";
import { useAuth } from "../../state/AuthContext";
import { usePremiumPaywallOptional } from "../../state/PremiumPaywallContext";

/** A founding member: the claim on the account, or one saved on this device (pending or done). */
export function isFoundingMember(user: AuthUser | null | undefined): boolean {
  if (user?.foundingPremiumClaimedAt) return true;
  const record = readPaywallRecord();
  return Boolean(record?.claimedAt || record?.pendingClaimAt);
}

/** Plan facts for More, You and Account. Outside a PremiumProvider (standalone tests) the paywall's claim,
 *  the account and the device's claim record still decide founding membership. */
export function usePlan(): { premium: boolean; founding: boolean } {
  const premium = usePremiumOptional();
  const paywall = usePremiumPaywallOptional();
  const auth = useAuth();
  const founding = premium
    ? premium.isFoundingMember
    : paywall?.isClaimed === true || (auth.status === "authenticated" && isFoundingMember(auth.user));
  return { premium: (premium?.isPremium ?? false) || founding, founding };
}
