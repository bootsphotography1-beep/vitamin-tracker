import { useId } from "react";
import { SPRIG_BODY, SPRIG_FACE, SPRIG_LEAF } from "../v7/MikePillMark";
import { normalizeMikePose, type MikePose } from "./motionModel";
import { useT } from "../../i18n";

export interface MikeMascotProps {
  size?: number;
  className?: string;
  pose?: MikePose;
  variant?: "stage" | "wordmark";
  reactionKey?: number;
}

const LIMB = "#1E9E6C";

/** Sprig, Mike's logo. At rest he is exactly the face on the app icon; a celebration adds his feet and raised arms.
 *  Motion (the leaf's sway, the arms going up) is in app.css under "Sprig". */
export function MikeMascot({ size, className, pose = "rest", variant = "stage", reactionKey }: MikeMascotProps) {
  const t = useT();
  const svgId = useId();
  const mood = normalizeMikePose(pose);
  const wordmark = variant === "wordmark";
  const celebrating = mood === "thumbs-up" && !wordmark;
  const reaction = mood === "thumbs-up" ? `up-${reactionKey ?? 0}` : "rest";
  return (
    <svg
      id={svgId}
      className={["mike-mascot", `mike-mascot--${variant}`, className].filter(Boolean).join(" ")}
      viewBox={celebrating ? "0 1 107.1 107.1" : "13.5 12.5 80 80"}
      width={size}
      height={size}
      fill="none"
      role={wordmark ? undefined : "img"}
      aria-label={wordmark ? undefined : t("Mike nutrition mascot")}
      aria-hidden={wordmark ? true : undefined}
      data-mike-pose={pose}
      data-mike-mood={mood}
      data-mike-variant={variant}
      preserveAspectRatio="xMidYMid meet"
    >
      <g className="mike-figure" data-mike-part="figure">
        {celebrating ? (
          <g key={reaction} data-mike-part="limbs" stroke={LIMB} strokeWidth="9" strokeLinecap="round">
            <path className="mike-arm mike-arm-left" d="M22.7588 64.26C14.7263 62.475 10.2638 55.7812 9.37125 44.1787" />
            <path className="mike-arm mike-arm-right" d="M84.3412 64.26C92.3737 62.475 96.8362 55.7812 97.7287 44.1787" />
            <g fill={LIMB} stroke="none" data-mike-part="feet">
              <ellipse cx="41.5" cy="91.035" rx="6.694" ry="4.016" />
              <ellipse cx="65.6" cy="91.035" rx="6.694" ry="4.016" />
            </g>
          </g>
        ) : null}
        <g data-mike-part="body">{SPRIG_BODY}</g>
        <g key={`leaf-${reaction}`} className="mike-sprout" data-mike-part="sprout">{SPRIG_LEAF}</g>
        <g data-mike-part="face">{SPRIG_FACE}</g>
      </g>
    </svg>
  );
}

export default MikeMascot;
