import { haptic } from "../../lib/haptics";
import { useOfferCountdown } from "./PaywallSheet";
import "../../styles/premium-paywall-shared.css";

export interface TodayPremiumBannerProps {
  onClaim: () => void;
  nowOverride?: number | Date;
}

/** Slim Today reminder banner shown above the bento after an earlier-day paywall dismissal. */
export function TodayPremiumBanner({ onClaim, nowOverride }: TodayPremiumBannerProps) {
  const countdown = useOfferCountdown(nowOverride);

  const handleClick = () => {
    haptic("light");
    onClaim();
  };

  return (
    <button
      type="button"
      className="pw-today-banner"
      data-testid="today-premium-banner"
      onClick={handleClick}
    >
      <span className="pw-today-banner-ic" aria-hidden="true">
        ∞
      </span>
      <span className="pw-today-banner-text">
        <b>Free Premium, forever</b>
        <span>{countdown.bannerLabel}</span>
      </span>
      <span className="pw-today-banner-go">Claim</span>
    </button>
  );
}
