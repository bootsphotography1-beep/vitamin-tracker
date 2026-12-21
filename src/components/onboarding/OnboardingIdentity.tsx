import type { Ref } from "react";
import { useT } from "../../i18n";
import { Icon } from "../ui/Icon";
import "../../styles/v7/v7.css";
import "../../styles/onboarding-progress.css";

/** The chevron Back button of the fixed onboarding header (44 pt hit area). Keeps the `fm-back` hook the flows already use. */
export function OnboardingBackButton({ onClick, disabled, testId, innerRef }: {
  onClick: () => void;
  disabled?: boolean;
  testId?: string;
  innerRef?: Ref<HTMLButtonElement>;
}) {
  const t = useT();
  return (
    <button type="button" ref={innerRef} className="fm-back onb-back-icon" aria-label={t("Back")} data-testid={testId} disabled={disabled} onClick={onClick}>
      <Icon name="chevronLeft" size={20} />
    </button>
  );
}
