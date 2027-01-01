import { isActiveEntitlementRow, type EntitlementRow } from "./entitlements";
import { FOUNDING_CLAIMS_CLOSE_MS } from "./premiumOffer";
import { saveFoundingNoticeSeen, type AuthUser } from "./supabaseAuth";

/** The server grant authorizes the notice. Claim metadata is display copy only.
 * Backfilled grants can be dated after closing, so use signup as the fallback. */
export function foundingMemberSince(user: AuthUser, grant?: EntitlementRow): string | null {
  if (grant?.source !== "grandfathered" || !isActiveEntitlementRow(grant)) return null;
  const signup = user.createdAt;
  if (!signup || !(Date.parse(signup) < FOUNDING_CLAIMS_CLOSE_MS)) return null;
  const claim = user.foundingPremiumClaimedAt;
  return claim && Date.parse(claim) >= Date.parse(signup) && Date.parse(claim) < FOUNDING_CLAIMS_CLOSE_MS
    ? claim : signup;
}

const key = (id: string) => `mike:founding-notice:v1:${id}`;
type NoticeState = "notified" | "shown" | "synced";
const memory = new Map<string, NoticeState>();

export function noticeState(id: string): string | null {
  try { return memory.get(id) ?? localStorage.getItem(key(id)); }
  catch { return memory.get(id) ?? null; }
}

export function rememberNotice(id: string, state: NoticeState) {
  memory.set(id, state);
  try { localStorage.setItem(key(id), state); } catch { /* Still deduplicated in this session. */ }
}

export async function syncNotice(id: string) {
  if (await saveFoundingNoticeSeen(id)) rememberNotice(id, "synced");
}
