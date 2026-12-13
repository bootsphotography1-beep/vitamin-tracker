import sprigLightRaw from "../../assets/v7/buddies/sprig-light.svg?raw";
import sprigDarkRaw from "../../assets/v7/buddies/sprig-dark.svg?raw";
import { splitSprigArt, svgDataUri, type SprigArtLayers } from "../../lib/sprigArtLayers";

let layers: { light: SprigArtLayers | null; dark: SprigArtLayers | null } | null = null;
let core: { light: string; dark: string } | null = null;

/** Sprig's card art split into layers, light and dark (null for a theme whose export no longer matches). */
export function sprigArtLayers(): { light: SprigArtLayers | null; dark: SprigArtLayers | null } {
  layers ??= { light: splitSprigArt(sprigLightRaw), dark: splitSprigArt(sprigDarkRaw) };
  return layers;
}

/** Sprig's card art without arms, feet and sparkles, as image URLs (null when the export cannot be split). */
export function sprigCoreArt(): { light: string; dark: string } | null {
  const { light, dark } = sprigArtLayers();
  if (!light || !dark) return null;
  core ??= { light: svgDataUri(light.coreSvg), dark: svgDataUri(dark.coreSvg) };
  return core;
}
