import type { CSSProperties } from "react";
import { MikeMascot } from "./MikeMascot";
import { MIKE_FLECKS, type MikePose } from "./motionModel";
import "./motion.css";

/* Mike's stage (docs/design/mike-motion/README.md).
 *
 *  The stage is the pale mint panel Mike stands in: a 350 × 276 px panel on
 *  the 390 px welcome screen with a 214 px-wide mascot at rest, and a
 *  350 × 250 px panel on the saved-result screen with a 162 px-wide mascot.
 *  The stage and the character scale together on smaller screens, so every
 *  size below is a share of the stage, never a fixed pixel.
 *
 *  The stage owns NO timing: the walk, the bounce and the flecks are CSS
 *  keyframes in motion.css, taken from the verified Figma timelines. */

export interface MikeStageProps {
  /** rest = the standing pose, walk = the entrance, celebrate = the save. */
  pose?: MikePose;
  /** welcome = 350 × 276, success = 350 × 250. */
  size?: "welcome" | "success";
  className?: string;
}

/** The six paper flecks of the save celebration. Purely decorative: they are
 *  hidden from assistive technology and never take a pointer event. */
function FleckBurst() {
  return (
    <div className="mike-flecks" data-mike-part="flecks" aria-hidden="true">
      {MIKE_FLECKS.map((fleck) => {
        const style: CSSProperties & Record<string, string | number> = {
          left: `${fleck.x}%`,
          top: `${fleck.y}%`,
          width: `${fleck.w}px`,
          height: `${fleck.h}px`,
          animationDelay: `${fleck.delay}ms`,
          "--mike-fleck-rotate": `${fleck.rotate}deg`,
        };
        return (
          <span
            key={fleck.id}
            className={`mike-fleck mike-fleck--${fleck.color}`}
            data-mike-fleck={fleck.id}
            style={style}
          />
        );
      })}
    </div>
  );
}

export function MikeStage({ pose = "rest", size = "welcome", className }: MikeStageProps) {
  const stageClass = ["mike-stage", `mike-stage--${size}`, `mike-stage--${pose}`, className]
    .filter(Boolean)
    .join(" ");
  return (
    <div
      className={stageClass}
      data-testid="mike-stage"
      data-mike-stage={size}
      data-mike-pose={pose}
    >
      <span className="mike-stage-halo" data-mike-part="halo" aria-hidden="true" />
      <div className="mike-stage-figure" data-mike-part="figure">
        <MikeMascot pose={pose} className="mike-stage-art" />
      </div>
      {pose === "celebrate" ? <FleckBurst /> : null}
    </div>
  );
}
