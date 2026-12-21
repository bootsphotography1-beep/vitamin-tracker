/**
 * Mike's mark (`src/assets/mike-mark.svg`): the face on the app icon. Split into the three groups the cold-start splash
 * moves on their own (SplashMark): the body, the leaves and the face. The native launch pictures are drawn from the same
 * file (scripts/make-launch-mark.mjs), so the launch screen, the veil and the first web frame are one picture.
 */

/** The file's own view box, cropped like the app icon. */
export const MARK_VIEW = { x: 13.5, y: 12.5, size: 80 } as const;
/** Where the stem leaves the body: the leaves sway from here. */
export const MARK_STEM_BASE = { x: 53.55, y: 31.585 } as const;

export const MARK_LAYERS = ["body", "leaf", "face"] as const;
export type MarkLayer = (typeof MARK_LAYERS)[number];

/** Inner SVG markup of each layer, or null when the file is not the one this was written against. */
export function splitMark(raw: string): Record<MarkLayer, string> | null {
  const parts = {} as Record<MarkLayer, string>;
  for (const layer of MARK_LAYERS) {
    const match = raw.match(new RegExp(`<g id="${layer}">([\\s\\S]*?)</g>`));
    if (!match) return null;
    parts[layer] = match[1];
  }
  return parts;
}
