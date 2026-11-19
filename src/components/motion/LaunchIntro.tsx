import { useEffect } from "react";
import { MikeMascot } from "./MikeMascot";
import { LAUNCH_SETTLE_MS } from "./launchIntroModel";
import "./shell-motion.css";

/* Mike · the launch intro (design: First launch, node 102:2343).
 *
 *  A true first launch opens on the centered mint-and-lime M. The arms,
 *  face, sprout and legs fade in between 110 and 260 ms, Mike squashes at
 *  290 ms, reaches the 34 px jump apex at 460 ms and lands at 660 ms. By
 *  840 ms the intro is done and the welcome takes its place.
 *
 *  The body jump is animated on an HTML WRAPPER around the artwork, so the
 *  jump, the squash and the landing never touch the SVG paths. The ground
 *  and the shadow are their own element and stay on the floor while Mike is
 *  in the air.
 *
 *  The intro records nothing: it never writes the diary, the draft or the
 *  resume decision. It is skipped entirely for Reduce Motion. */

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
    <div className="ms-launch" data-testid="ms-launch" aria-hidden="true">
      <div className="ms-launch-stage" data-testid="ms-launch-stage">
        {/* The quiet circular backing is stationary and token-based, so the
            web first frame matches the static iOS launch screen: the same
            quiet background and the same M mark, coral accent included. */}
        <div className="ms-launch-backing" data-testid="ms-launch-backing" />
        {/* The ground and its shadow never move: only Mike leaves the
            floor, and only for the length of the jump. */}
        <div className="ms-launch-ground" data-testid="ms-launch-ground" />
        <div className="ms-launch-body" data-testid="ms-launch-body">
          <MikeMascot className="ms-launch-art" size={210} shadow={false} />
        </div>
      </div>
    </div>
  );
}
