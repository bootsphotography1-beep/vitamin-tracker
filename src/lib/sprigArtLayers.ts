/**
 * Sprig's card art (`src/assets/v7/buddies/sprig-{light,dark}.svg`, the "M2 happy" export) split into the layers the
 * first-run splash morph needs. One source for both ends of the hand-off, so the splash's Sprig and the intro card's
 * Sprig are drawn from the same paths and the swap at the end of the morph is pixel-identical:
 *
 *   body      the green fruit disc (#34D399)
 *   leaf      stem and the two leaves, drawn over the body
 *   face      eyes, blush, mouth and tongue
 *   limbs     arms, hands and feet: not in the morph; they fade in on the card after it (docs/motion/splash-sprig-morph.md)
 *   sparkles  the two small stars: they fade in with the limbs
 *
 * Grid: 107.1 x 107.1, the same as every v7 buddy export. The ids below are the export's own; a re-export that renames
 * them makes `splitSprigArt` return null and the splash falls back to its crossfade (tests/sprig-art-layers.test.ts
 * pins the current file).
 */

export const SPRIG_GRID = 107.1;
/** Body ellipse (Vector_7): centre and size on the 107.1 grid. */
export const SPRIG_BODY = { cx: 53.55, cy: 61.5825, w: 64.26, h: 58.905 } as const;
/** Where the stem leaves the body: the leaf grows from here (Figma master 125:233, pivot 512, 302 of 1024). */
export const SPRIG_STEM_BASE = { x: 53.55, y: 31.585 } as const;

const LAYER_IDS = {
  limbs: ["Vector", "Vector_2", "Vector_3", "Vector_4", "Vector_5", "Vector_6"],
  body: ["Vector_7"],
  leaf: ["Vector_8", "Vector_9", "Vector_10"],
  face: ["Vector_11", "Vector_12", "Vector_13", "Vector_14", "Vector_15", "Vector_16"],
  sparkles: ["Vector_17", "Vector_18"],
} as const;

export type SprigLayer = keyof typeof LAYER_IDS;

export interface SprigArtLayers {
  /** Inner SVG markup of each layer, in paint order, for an `<svg viewBox="0 0 107.1 107.1">`. */
  parts: Record<SprigLayer, string>;
  /** A whole SVG document of the art without limbs and sparkles (body, leaf, face). */
  coreSvg: string;
}

const SVG_OPEN = `<svg xmlns="http://www.w3.org/2000/svg" width="${SPRIG_GRID}" height="${SPRIG_GRID}" viewBox="0 0 ${SPRIG_GRID} ${SPRIG_GRID}" fill="none">`;

/** Splits the raw card-art SVG into its layers, or null when the file is not the export this was written against. */
export function splitSprigArt(raw: string): SprigArtLayers | null {
  const byId = new Map<string, string>();
  for (const match of raw.matchAll(/<path\b[^>]*?\bid="([^"]+)"[^>]*?\/>/g)) {
    byId.set(match[1], match[0]);
  }
  const parts = {} as Record<SprigLayer, string>;
  for (const layer of Object.keys(LAYER_IDS) as SprigLayer[]) {
    const paths: string[] = [];
    for (const id of LAYER_IDS[layer]) {
      const path = byId.get(id);
      if (!path) return null;
      paths.push(path);
    }
    parts[layer] = paths.join("");
  }
  return { parts, coreSvg: `${SVG_OPEN}${parts.body}${parts.leaf}${parts.face}</svg>` };
}

export function svgDataUri(svg: string): string {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
