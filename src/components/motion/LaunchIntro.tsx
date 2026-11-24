import { useEffect } from "react";
import { MikeMascot } from "./MikeMascot";
import { LAUNCH_SETTLE_MS } from "./launchIntroModel";
import "./shell-motion.css";

export interface LaunchIntroProps {
  /** The intro is over: show the welcome. */
  onDone: () => void;
}

export function LaunchIntro({ onDone }: LaunchIntroProps) {
  useEffect(() => {
    const timer = window.setTimeout(() => onDone(), LAUNCH_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [onDone]);

  return (
    <div className="ms-launch" data-testid="ms-launch">
      <div className="ms-launch-stage" data-testid="ms-launch-stage" aria-hidden="true">
        <div className="ms-launch-ground" data-testid="ms-launch-ground" />
        <div className="ms-launch-body" data-testid="ms-launch-body">
          <MikeMascot className="ms-launch-art" variant="stage" pose="walk" size={210} shadow={false} />
        </div>
      </div>
      <button type="button" className="ms-launch-skip" onClick={onDone}>
        Skip intro
      </button>
    </div>
  );
}
