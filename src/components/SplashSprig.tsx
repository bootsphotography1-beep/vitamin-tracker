import { SPRIG_BODY, SPRIG_GRID, SPRIG_STEM_BASE, type SprigLayer } from "../lib/sprigArtLayers";
import { sprigArtLayers } from "./v7/sprigCoreArt";
import sprigLightInline from "../assets/v7/buddies/sprig-light.svg?inline";
import sprigDarkInline from "../assets/v7/buddies/sprig-dark.svg?inline";
import "../styles/splash-sprig.css";

/**
 * Sprig on the cold-start splash: the round fruit from the app icon, drawn from his card art's own layers so he can move
 * while Mike loads. He pops in at the reveal, bobs, his leaf sways, his arms cheer and his sparkles twinkle; at the iris he
 * squashes, hops up and shrinks into Today (splash-sprig.css). Under Reduce Motion he stands still.
 *
 * Layers, back to front: limbs, body, leaf, face, sparkles. If the export can no longer be split (a re-export renamed its
 * ids), the whole card art is shown as one image and only the bob and hop play.
 */

const LAYERS: readonly SprigLayer[] = ["limbs", "body", "leaf", "face", "sparkles"];

function gridOrigin(x: number, y: number): string {
  return `${((x / SPRIG_GRID) * 100).toFixed(3)}% ${((y / SPRIG_GRID) * 100).toFixed(3)}%`;
}

/** Where each layer turns or scales from, on the 107.1 grid. */
const ORIGINS: Partial<Record<SprigLayer, string>> = {
  leaf: gridOrigin(SPRIG_STEM_BASE.x, SPRIG_STEM_BASE.y),
  limbs: gridOrigin(SPRIG_BODY.cx, SPRIG_BODY.cy),
};

function LayerSvg({ markup }: { markup: string }) {
  return (
    <svg
      viewBox={`0 0 ${SPRIG_GRID} ${SPRIG_GRID}`}
      width="100%"
      height="100%"
      fill="none"
      focusable="false"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}

function Art({ theme }: { theme: "light" | "dark" }) {
  const layers = sprigArtLayers()[theme];
  const className = `splash-sprig__art splash-sprig__art--${theme}`;
  if (!layers) {
    return (
      <div className={className} data-sprig-art="whole">
        <img src={theme === "light" ? sprigLightInline : sprigDarkInline} alt="" decoding="sync" loading="eager" draggable={false} />
      </div>
    );
  }
  return (
    <div className={className} data-sprig-art="layers">
      {LAYERS.map((layer) => (
        <div
          key={layer}
          className={`splash-sprig__layer splash-sprig__${layer}`}
          data-sprig-layer={layer}
          style={ORIGINS[layer] ? { transformOrigin: ORIGINS[layer] } : undefined}
        >
          <LayerSvg markup={layers.parts[layer]} />
        </div>
      ))}
    </div>
  );
}

export function SplashSprig() {
  return (
    <div className="splash-sprig" data-testid="cold-start-sprig-figure" aria-hidden="true">
      <div className="splash-sprig__hop">
        <div className="splash-sprig__bob">
          <div className="splash-sprig__pop">
            <Art theme="light" />
            <Art theme="dark" />
          </div>
        </div>
      </div>
    </div>
  );
}
