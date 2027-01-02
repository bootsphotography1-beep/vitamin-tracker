import { isOn, stepTone } from "./bayer";

/** How many flat tones a fill falls through (stepTone), from the value's end to its start. */
export const STEP_COUNT = 5;
export const STEP_LIST = [0, 1, 2, 3, 4] as const;
/** The quiet wash of the same colour under the cells, so the sparse end of a bar still has an edge. Today's macro bars use the same. */
export const TINT = 0.25;

/** The 4 x 4 tile of one step, in cells. */
export function stepTile(step: number): string {
  const tone = stepTone(step / STEP_COUNT);
  let path = "";
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) if (isOn(tone, x, y)) path += `M${x} ${y}h1v1h-1z`;
  return path;
}

/** Where a step lies on a stretch that ends at its value: step 0 is the last fifth, step 4 the first. */
export function stepSpan(from: number, to: number, step: number): [number, number] {
  const part = (to - from) / STEP_COUNT;
  return [to - part * (step + 1), to - part * step];
}

const svg = (inside: string, size = "") => `url("data:image/svg+xml,${`<svg xmlns='http://www.w3.org/2000/svg'${size}>${inside}</svg>`.replace(/[<>#%]/g, encodeURIComponent)}")`;
const washed = (size: string) => `<rect width='${size}' height='${size}' opacity='${TINT}'/>`;

/** A CSS mask for a whole bar: densest at its value end, whatever size the bar is, with cells of `cell` points. */
function bar(toward: "up" | "end", cell: number): string {
  const tiles = STEP_LIST.map((step) => `<pattern id='s${step}' width='4' height='4' patternUnits='userSpaceOnUse'${cell === 1 ? "" : ` patternTransform='scale(${cell})'`}><path d='${stepTile(step)}'/></pattern>`).join("");
  const bands = STEP_LIST.map((step) => toward === "up"
    ? `<rect y='${step * 20}%' width='100%' height='20%' fill='url(#s${step})'/>`
    : `<rect x='${80 - step * 20}%' width='20%' height='100%' fill='url(#s${step})'/>`).join("");
  return svg(tiles + washed("100%") + bands);
}

/** The masks dither.css carries as custom properties. They are written there by hand from here; tests/dither.test.tsx keeps the two the same. */
export const MASKS: Readonly<Record<string, string>> = {
  /** Upright bars. */
  "--dth-up": bar("up", 2),
  /** Upright marks too small for 2-point cells. */
  "--dth-up-fine": bar("up", 1),
  /** Lying bars, 6 to 12 points thick. */
  "--dth-end": bar("end", 1),
  /** One flat step, for marks with no length to step along. */
  ...Object.fromEntries(STEP_LIST.map((step) => [`--dth-${step}`, svg(`${washed("4")}<path d='${stepTile(step)}'/>`, " width='4' height='4'")])),
};
