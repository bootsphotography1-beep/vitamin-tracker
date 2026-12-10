// The one shared palette for every Mike food icon: one set per hue, each with a base, at most one light tone and
// one mid or dark tone. Every colour an icon uses must be in PALETTE. writeIcons() snaps near-misses to the
// nearest palette entry, and tests/food-icon-art.test.ts fails on any colour that is not in the palette.
// "mid" tones sit between luminance 0.13 and 0.26, so they reach 3:1 on both the light (#F0F0F0) and dark (#1A1A1A) tile.

export const PALETTE = {
  neutral: {
    white: "#FFFFFF", cream: "#FFF3DC", paper: "#F4F1EC", glass: "#E8F0F4", silver: "#AEB6BE",
    greyMid: "#7A7A7A", slate: "#5E6F7A", stoneMid: "#8C7A62", ink: "#2B343A",
  },
  red: { red: "#C94A3F", redMid: "#B8402E", maroon: "#8A3A44", maroonL: "#C5707C" },
  pink: { coral: "#FF8A6B", coralL: "#FFD9CC", pink: "#F2B0A8", pork: "#E4B4A2", rose: "#E0405A", roseL: "#F4A7C8", roseMid: "#C0397A" },
  brown: { choc: "#7A4A2E", brownDark: "#3B2A1E", brownMid: "#96602F", tanD: "#C98A4B", tan: "#D9A15B", tanL: "#F0D9A0", potato: "#A08B72", potatoMid: "#6E5A44", flake: "#C4AE86" },
  gold: { orangeMid: "#C2531E", orange: "#FF9F2E", orangeL: "#FFC36B", goldMid: "#8A6A00", goldD: "#D98A1E", gold: "#FFB020", yellow: "#FFD54A", yellowL: "#FFF0B0" },
  green: { leafMid: "#3F8F2E", lime: "#8CC63F", leafL: "#CFE88A" },
  blue: { blue: "#4C63D6", blueL: "#5A73E8", blueD: "#2B3B9A", water: "#58B4EA" },
  purple: { eggplant: "#6A3F9E", grape: "#7C5CBF", grapeL: "#B9A0F0" },
};

export const HEXES = Object.values(PALETTE).flatMap((g) => Object.values(g));
export const HEX_SET = new Set(HEXES);

const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
function lab(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(lin);
  let x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, y = 0.2126 * r + 0.7152 * g + 0.0722 * b, z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  [x, y, z] = [f(x), f(y), f(z)];
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
export const deltaE = (a, b) => { const [p, q] = [lab(a), lab(b)]; return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };

/** Nearest palette colour (CIE76), with explicit overrides where the nearest would jump hue families. */
const OVERRIDES = { "#E4F2B8": "#CFE88A", "#E3B65A": "#D9A15B", "#E6B964": "#D9A15B", "#E8A93A": "#FFB020", "#EBC585": "#F0D9A0" };
export function snapHex(hex) {
  const up = hex.toUpperCase();
  if (HEX_SET.has(up)) return up;
  if (OVERRIDES[up]) return OVERRIDES[up];
  let best = HEXES[0], bd = Infinity;
  for (const h of HEXES) { const d = deltaE(up, h); if (d < bd) { bd = d; best = h; } }
  return best;
}
/** Snap every #rrggbb in an SVG string, and turn "white" into #FFFFFF. */
export function snapSvg(svg) {
  return svg.replace(/="white"/g, '="#FFFFFF"').replace(/#[0-9a-fA-F]{6}\b/g, (h) => snapHex(h));
}
