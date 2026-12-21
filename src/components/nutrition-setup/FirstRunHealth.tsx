import { useId, type RefObject } from "react";
import { useT } from "../../i18n";
import { Icon } from "../ui/Icon";

interface FirstRunHealthProps {
  headingRef: RefObject<HTMLHeadingElement>;
  linked: boolean;
  busy: boolean;
  error: string | null;
  onAnswer: (link: boolean) => void;
}

/** The iOS permission sheet opens only from the primary action. Returning
 *  here via Back shows the existing connection without requesting it again. */
export function FirstRunHealth({ headingRef, linked, busy, error, onAnswer }: FirstRunHealthProps) {
  const t = useT();
  const fill = useId();
  return (
    <div className="ns-form tv3-form tv3-health" data-testid="apple-health-panel"
      data-state={busy ? "connecting" : error ? "error" : linked ? "connected" : "offer"}>
      <h1 ref={headingRef} className="ns-title" tabIndex={-1}>
        {linked ? t("Apple Health linked") : t("Link Apple Health?")}
      </h1>
      <p className="fm-profile-intro">
        {t("Mike can use your workouts and active energy to estimate your daily calorie needs.")}
      </p>
      <svg className="tv3-health-art" viewBox="0 0 300 228" aria-hidden="true" fill="none">
        <defs>
          <linearGradient id={fill} x1="0" x2=".5" y1="0" y2="1">
            <stop stopColor="#ff806a" />
            <stop offset="1" stopColor="#ee2955" />
          </linearGradient>
        </defs>
        <circle cx="150" cy="114" r="106" fill="#ff586d" fillOpacity=".06" />
        <circle cx="150" cy="114" r="83" fill="#ff586d" fillOpacity=".09" />
        <path d="M150 170C142 170 83 132 83 94C83 58 127 46 150 78C173 46 217 58 217 94C217 132 158 170 150 170Z"
          fill={`url(#${fill})`} />
        <path d="M109 113H130L140 95L154 134L165 106L171 113H191"
          stroke="white" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M62 37Q65 51 79 54Q65 57 62 71Q59 57 45 54Q59 51 62 37Z" fill="var(--fam-sun)" />
        <path d="M235 153Q238 171 256 174Q238 177 235 195Q232 177 214 174Q232 171 235 153Z" fill="var(--fam-leaf)" />
        <circle cx="249" cy="72" r="5" fill="var(--fam-berry)" />
        <circle cx="55" cy="163" r="4" fill="var(--fam-sky)" />
      </svg>
      <div className="ns-actions tv3-actions">
        {error ? <p className="ns-error" role="alert">{error}</p> : (
          <p className="tv3-health-privacy">
            <Icon name="lock" size={16} />
            {t("You choose what to share and can change access anytime in Apple Health.")}
          </p>
        )}
        <button type="button" className="mike-button mike-button-full" data-onb-cta
          data-testid="apple-health-connect" onClick={() => onAnswer(true)} disabled={busy} aria-busy={busy}>
          {busy ? t("Linking…") : linked ? t("Continue") : error ? t("Try again") : t("Link Apple Health")}
        </button>
        <button type="button" className="text-link tv3-health-manual" data-testid="apple-health-not-now"
          onClick={() => onAnswer(false)} disabled={busy}>
          {linked ? t("Unlink and set activity manually") : t("Not now, set activity manually")}
        </button>
      </div>
    </div>
  );
}
