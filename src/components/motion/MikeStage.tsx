import type { CSSProperties } from "react";
import { MikeMascot } from "./MikeMascot";
import { MIKE_FLECKS, MIKE_FLECK_LIFE_MS, normalizeMikePose, type MikePose } from "./motionModel";
import "./motion.css";

export interface MikeStageProps {
  pose?: MikePose;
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
          "--mike-fleck-rotate": `${fleck.rotate}deg`,
          "--mike-fleck-x": fleck.x < 50 ? "-7px" : "7px",
          "--mike-fleck-duration": `${MIKE_FLECK_LIFE_MS}ms`,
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
      data-mike-mood={normalizeMikePose(pose)}
    >
      <div className="mike-stage-figure" data-mike-part="figure">
        <div className="mike-stage-pose">
          <MikeMascot variant="stage" pose={pose} className="mike-stage-art" />
        </div>
      </div>
      {pose === "celebrate" ? <FleckBurst /> : null}
    </div>
  );
}