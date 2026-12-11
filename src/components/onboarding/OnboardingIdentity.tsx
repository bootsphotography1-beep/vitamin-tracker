import type { Ref } from "react";
import { Icon } from "../ui/Icon";
import { BuddyAvatar } from "../v7/BuddyAvatar";
import { buddyById } from "../v7/buddies";
import { useBuddyPrefs } from "../../state/buddyStore";
import "../../styles/v7/v7.css";
import "../../styles/onboarding-progress.css";

/** The chosen buddy as a chip (avatar and name): the identity in the fixed onboarding header, as in Figma "Type + onboarding". */
export function OnboardingBuddyChip() {
  const buddy = buddyById(useBuddyPrefs().buddy);
  if (!buddy) return null;
  return (
    <span className="v7 onb-identity">
      <span className="v7-buddy-chip">
        <BuddyAvatar buddy={buddy.id} size={36} />
        <span className="v7-buddy-chip-name">{buddy.name}</span>
      </span>
    </span>
  );
}

/** The chevron Back button of the fixed onboarding header (44 pt hit area). Keeps the `fm-back` hook the flows already use. */
export function OnboardingBackButton({ onClick, disabled, testId, innerRef }: {
  onClick: () => void;
  disabled?: boolean;
  testId?: string;
  innerRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <button type="button" ref={innerRef} className="fm-back onb-back-icon" aria-label="Back" data-testid={testId} disabled={disabled} onClick={onClick}>
      <Icon name="chevronLeft" size={20} />
    </button>
  );
}

/** The user's chosen buddy, face only and in full colour, wherever onboarding used to show the black Mike figure. Cap when no buddy is chosen yet. */
export function OnboardingBuddyFace({ size, className }: { size: number; className?: string }) {
  const buddy = buddyById(useBuddyPrefs().buddy) ?? buddyById("cap");
  if (!buddy) return null;
  return (
    <span className={className ? `v7 onb-buddy-face ${className}` : "v7 onb-buddy-face"} aria-hidden="true">
      <BuddyAvatar buddy={buddy.id} size={size} />
    </span>
  );
}
