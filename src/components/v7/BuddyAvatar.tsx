import "../../styles/v7/v7.css";
import { buddyById } from "./buddies";
import type { BuddyId } from "../../state/buddyStore";

/** The buddy's round avatar (a face crop of the happy pose). 46 on Today, 36 in onboarding. */
export function BuddyAvatar({ buddy, size }: { buddy: BuddyId; size: number }) {
  const def = buddyById(buddy);
  if (!def) return null;
  return (
    <span className="v7-avatar" style={{ width: size, height: size }} aria-hidden="true">
      <img className="v7-art-light" src={def.light} alt="" />
      <img className="v7-art-dark" src={def.dark} alt="" />
    </span>
  );
}

/** The buddy's full illustration in a rounded tile (buddy cards). */
export function BuddyArt({ buddy, size, shared }: { buddy: BuddyId; size: number; shared?: boolean }) {
  const def = buddyById(buddy);
  if (!def) return null;
  return (
    <span className="v7-art" style={{ width: size, height: size }} aria-hidden="true">
      <img className="v7-art-light v7-art-full" data-onb-buddy={shared || undefined} src={def.light} alt="" />
      <img className="v7-art-dark v7-art-full" data-onb-buddy={shared || undefined} src={def.dark} alt="" />
    </span>
  );
}
