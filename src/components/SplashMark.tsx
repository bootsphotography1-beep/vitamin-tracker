import { useLayoutEffect, useRef } from "react";
import { haptic, hasNativeHaptics } from "../lib/haptics";
import { MARK_LAYERS, MARK_STEM_BASE, MARK_VIEW, splitMark } from "../lib/mikeMarkLayers";
import markRaw from "../assets/mike-mark.svg?raw";
import markInline from "../assets/mike-mark.svg?inline";
import "../styles/splash-mark.css";

/** Mike's app-icon mark on the cold-start splash. It pops at the reveal, bobs while Mike loads, and lifts away as the iris
 *  opens (splash-mark.css). Under Reduce Motion it stands still. */

const layers = splitMark(markRaw);
const percent = (value: number, origin: number) => `${(((value - origin) / MARK_VIEW.size) * 100).toFixed(3)}%`;
const LEAF_ORIGIN = `${percent(MARK_STEM_BASE.x, MARK_VIEW.x)} ${percent(MARK_STEM_BASE.y, MARK_VIEW.y)}`;

export function SplashMark({ playing }: { playing: boolean }) {
  const pop = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!playing || !hasNativeHaptics()) return;
    // Follow the actual CSS clock, including the pause under the native veil.
    // The two interior keyframes are the compressed pose and upward stretch.
    const animation = pop.current?.getAnimations?.().find(a => (a as CSSAnimation).animationName === "splash-mark-pop");
    const effect = animation?.effect as KeyframeEffect | null | undefined;
    if (!effect) return;
    const [, dip, jump] = effect.getKeyframes();
    if (!dip || !jump) return;
    let dipped = false;
    let frame: number;
    const follow = () => {
      const progress = effect.getComputedTiming().progress;
      if (progress == null || progress >= 1 || document.hidden) return;
      // If startup stalled across both poses, only play the current beat.
      if (progress >= jump.computedOffset) {
        haptic("medium");
        return;
      }
      if (!dipped && progress >= dip.computedOffset) {
        dipped = true;
        haptic("light");
      }
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  return (
    <div className="splash-mark" data-testid="cold-start-mark" aria-hidden="true">
      <div className="splash-mark__hop">
        <div className="splash-mark__bob">
          <div className="splash-mark__pop" ref={pop}>
            {layers ? MARK_LAYERS.map((layer) => (
              <div
                key={layer}
                className={`splash-mark__layer splash-mark__${layer}`}
                style={layer === "leaf" ? { transformOrigin: LEAF_ORIGIN } : undefined}
              >
                <svg
                  viewBox={`${MARK_VIEW.x} ${MARK_VIEW.y} ${MARK_VIEW.size} ${MARK_VIEW.size}`}
                  width="100%"
                  height="100%"
                  fill="none"
                  focusable="false"
                  aria-hidden="true"
                  dangerouslySetInnerHTML={{ __html: layers[layer] }}
                />
              </div>
            )) : (
              <div className="splash-mark__layer">
                <img src={markInline} alt="" decoding="sync" loading="eager" draggable={false} />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
