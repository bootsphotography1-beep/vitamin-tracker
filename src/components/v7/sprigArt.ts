import sprigLightRaw from "../../assets/v7/buddies/sprig-light.svg?raw";
import sprigDarkRaw from "../../assets/v7/buddies/sprig-dark.svg?raw";
import { splitSprigArt, type SprigArtLayers } from "../../lib/sprigArtLayers";

let layers: { light: SprigArtLayers | null; dark: SprigArtLayers | null } | null = null;

/** Sprig's card art split into layers, light and dark (null for a theme whose export no longer matches). */
export function sprigArtLayers(): { light: SprigArtLayers | null; dark: SprigArtLayers | null } {
  layers ??= { light: splitSprigArt(sprigLightRaw), dark: splitSprigArt(sprigDarkRaw) };
  return layers;
}
