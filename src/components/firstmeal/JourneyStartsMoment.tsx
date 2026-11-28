import { useId } from "react";
import { findMikeTheme } from "../../lib/mikeCustomization";
import "./mike-phase2-onboarding.css";

export interface JourneyStartsMomentProps {
  /** The person's first name, when they gave one. */
  firstName?: string | null;
  /** Mike's active theme id, so the dome wears the chosen colourway. */
  themeId?: string | null;
  /** The journey starts: open the diary and close the walkthrough. */
  onBegin: () => void;
}

/**
 * The post-onboarding journey moment (Phase 2 · Pillar 2C).
 *
 * A calm full-screen breath: the greeting sits in the upper third, Mike
 * rises from the bottom edge in the colourway the person chose, and one
 * button opens the diary. It is shown once, at the end of the first run,
 * and never on a replay.
 */
export function JourneyStartsMoment({ firstName, themeId, onBegin }: JourneyStartsMomentProps) {
  const gradientId = `fm2-dome-${useId().replace(/:/g, "")}`;
  const theme = findMikeTheme(themeId);
  const bodyLeft = theme?.bodyLeft ?? "#31DEB6";
  const bodyRight = theme?.bodyRight ?? "#AFF36A";
  const sproutDark = theme?.sproutDark ?? "#38A95B";
  const sproutLight = theme?.sproutLight ?? "#69C94B";
  const name = (firstName ?? "").trim();

  return (
    <section className="fm2-journey" data-testid="fm-journey-starts">
      <div className="fm2-journey-copy">
        <p className="fm2-eyebrow">Take a breath</p>
        <h1 className="fm2-journey-title" data-testid="fm-journey-title">
          {name ? `Your journey starts now, ${name}.` : "Your journey starts now."}
        </h1>
        <p className="fm2-subtitle">One honest meal at a time. Mike’s right here with you.</p>
      </div>

      <div className="fm2-journey-stage">
        <div className="fm2-dome-rise">
          <svg
            className="fm2-dome"
            viewBox="0 0 390 320"
            preserveAspectRatio="xMidYMax slice"
            role="img"
            aria-label="Mike rises from the bottom of the screen, smiling calmly"
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stopColor={bodyLeft} />
                <stop offset="1" stopColor={bodyRight} />
              </linearGradient>
            </defs>

            {/* Mike's dome, rising across the full width. */}
            <path
              d="M0 320 V190 C0 106 87 40 195 40 C303 40 390 106 390 190 V320 Z"
              fill={`url(#${gradientId})`}
            />

            {/* The botanical sprout, cresting over the apex. */}
            <path
              d="M195 46 C195 28 190 16 180 6"
              fill="none"
              stroke={sproutDark}
              strokeWidth="8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path d="M188 24 C168 22 156 10 158 0 C174 2 190 12 188 24 Z" fill={sproutDark} />
            <path d="M192 18 C196 4 210 0 226 2 C224 16 210 24 192 18 Z" fill={sproutLight} />

            {/* Peaceful closed eyes and a serene smile. */}
            <g fill="none" stroke="#102B3F" strokeWidth="9" strokeLinecap="round">
              <path d="M118 150 Q142 176 166 150" />
              <path d="M224 150 Q248 176 272 150" />
              <path d="M160 208 Q195 234 230 208" />
            </g>
          </svg>
        </div>

        <div className="fm2-journey-cta">
          <button type="button" className="fm2-journey-btn" data-testid="fm-journey-begin" onClick={onBegin}>
            Start my diary
          </button>
        </div>
      </div>
    </section>
  );
}
