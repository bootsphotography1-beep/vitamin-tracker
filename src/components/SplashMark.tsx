import { MARK_LAYERS, MARK_STEM_BASE, MARK_VIEW, splitMark } from "../lib/mikeMarkLayers";
import markRaw from "../assets/mike-mark.svg?raw";
import markInline from "../assets/mike-mark.svg?inline";
import "../styles/splash-mark.css";

/** Mike's app-icon mark on the cold-start splash. It pops at the reveal, bobs while Mike loads, and lifts away as the iris
 *  opens (splash-mark.css). Under Reduce Motion it stands still. */

const layers = splitMark(markRaw);
const percent = (value: number, origin: number) => `${(((value - origin) / MARK_VIEW.size) * 100).toFixed(3)}%`;
const LEAF_ORIGIN = `${percent(MARK_STEM_BASE.x, MARK_VIEW.x)} ${percent(MARK_STEM_BASE.y, MARK_VIEW.y)}`;

export function SplashMark() {
  return (
    <div className="splash-mark" data-testid="cold-start-mark" aria-hidden="true">
      <div className="splash-mark__hop">
        <div className="splash-mark__bob">
          <div className="splash-mark__pop">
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
