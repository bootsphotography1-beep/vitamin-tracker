import { haptic } from "../../lib/haptics";
import { useT } from "../../i18n";
import { useOfferCountdown } from "./PaywallSheet";
import "../../styles/premium-paywall-shared.css";

export interface TodayPremiumBannerProps {
  onClaim: () => void;
  nowOverride?: number | Date;
}

/** Slim Today reminder banner shown above the bento after an earlier-day paywall dismissal. */
export function TodayPremiumBanner({ onClaim, nowOverride }: TodayPremiumBannerProps) {
  const t = useT();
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
        <b>{t("Free Premium, forever")}</b>
        <span>{countdown.bannerLabel}</span>
      </span>
      <span className="pw-today-banner-go">{t("Claim")}</span>
    </button>
  );
}
