/**
 * The layered buddy rig as plain SVG markup. One pure builder shared by the app (inline SVG with
 * CSS variables, so light and dark and the v7 tokens work) and by the Figma "Mascot v1" page
 * (literal colours), so the frames and the build draw the same parts.
 *
 * Grid: 107.1 x 107.1, the same as the v7 buddy art. Every part is a named group:
 *   halo, leg-l, leg-r, foot-l, foot-r, arm-l, arm-r, body (+ sprout-l, sprout-r | arc-vitamin,
 *   arc-mineral, arc-electrolyte), cheeks, eyes, mouth, props, anchor-head, anchor-eyes,
 *   anchor-neck, anchor-hand-r (empty data points, never drawn).
 * Faces are happy or neutral only. There is no sad, worried or angry face on purpose.
 */
export type RigBuddy = "cap" | "sprig" | "ringo";
export type RigTheme = "light" | "dark";
export type RigPose =
  | "rest" | "walk-a" | "walk-b" | "hop-up" | "hop-land" | "sit" | "cheer" | "wave" | "held" | "sleep" | "settled";
export type RigEyes = "open" | "blink" | "happy" | "half" | "wide" | "look-l" | "look-r";
export type RigMouth = "grin" | "smile" | "o" | "yawn" | "munch";

export interface RigOptions {
  buddy: RigBuddy;
  theme: RigTheme;
  pose?: RigPose;
  eyes?: RigEyes;
  mouth?: RigMouth;
  /** Emit `var(--mk-role, #hex)` colours (the app). Off: literal hex (Figma). */
  css?: boolean;
  /** Draw the props group (sparkles, zzz). */
  props?: boolean;
  halo?: boolean;
  /** Face only: the head and its expression, cropped to a circle on the same grid. No limbs, no feet, no halo. */
  face?: boolean;
}

/** Circle on the 107.1 grid that holds each buddy's face. Cap and Sprig crop their body; Ringo keeps the whole ring. */
export const FACE_CROP: Record<RigBuddy, { cx: number; cy: number; r: number }> = {
  cap: { cx: 53.55, cy: 52, r: 21.4 },
  sprig: { cx: 53.55, cy: 66, r: 24 },
  ringo: { cx: 53.55, cy: 54.89, r: 36.5 },
};

type Arm = "up" | "down" | "out";
interface PoseDef {
  armL: Arm; armR: Arm;
  /** [dx, dy] for the left foot; the right foot mirrors dx. */
  footL: [number, number]; footR: [number, number];
  legs: boolean;
  /** Whole-body transform about the feet line. */
  body: string;
  eyes: RigEyes; mouth: RigMouth;
  sparkles: boolean; zzz: boolean; halo: boolean;
}

const POSES: Record<RigPose, PoseDef> = {
  rest: { armL: "down", armR: "down", footL: [0, 0], footR: [0, 0], legs: false, body: "", eyes: "open", mouth: "smile", sparkles: false, zzz: false, halo: false },
  "walk-a": { armL: "down", armR: "out", footL: [0, -3.5], footR: [0, 0], legs: false, body: "rotate(-4 53.55 92)", eyes: "open", mouth: "smile", sparkles: false, zzz: false, halo: false },
  "walk-b": { armL: "out", armR: "down", footL: [0, 0], footR: [0, -3.5], legs: false, body: "rotate(4 53.55 92)", eyes: "open", mouth: "smile", sparkles: false, zzz: false, halo: false },
  "hop-up": { armL: "up", armR: "up", footL: [1.5, -4], footR: [-1.5, -4], legs: false, body: "translate(0 -6)", eyes: "wide", mouth: "o", sparkles: false, zzz: false, halo: false },
  "hop-land": { armL: "out", armR: "out", footL: [-2, 0], footR: [2, 0], legs: false, body: "translate(53.55 96) scale(1.1 0.9) translate(-53.55 -96)", eyes: "happy", mouth: "grin", sparkles: false, zzz: false, halo: false },
  sit: { armL: "down", armR: "down", footL: [-5, 2], footR: [5, 2], legs: true, body: "translate(0 2.5)", eyes: "open", mouth: "smile", sparkles: false, zzz: false, halo: false },
  cheer: { armL: "up", armR: "up", footL: [-2, 0], footR: [2, 0], legs: false, body: "", eyes: "happy", mouth: "grin", sparkles: true, zzz: false, halo: false },
  wave: { armL: "down", armR: "up", footL: [0, 0], footR: [0, 0], legs: false, body: "", eyes: "happy", mouth: "grin", sparkles: false, zzz: false, halo: false },
  held: { armL: "up", armR: "up", footL: [0, 4], footR: [0, 4], legs: true, body: "translate(0 -3)", eyes: "wide", mouth: "o", sparkles: false, zzz: false, halo: false },
  sleep: { armL: "down", armR: "down", footL: [0, 0], footR: [0, 0], legs: false, body: "rotate(4 53.55 92)", eyes: "blink", mouth: "smile", sparkles: false, zzz: true, halo: false },
  settled: { armL: "down", armR: "down", footL: [0, 0], footR: [0, 0], legs: false, body: "", eyes: "happy", mouth: "smile", sparkles: true, zzz: false, halo: true },
};

interface BuddyDef {
  shoulder: [[number, number], [number, number]];
  /** Relative control points of the raised left arm: c1, c2, end; then the hand centre. */
  armUp: [number, number, number, number, number, number, number, number];
  foot: [[number, number], [number, number]];
  feet: { rx: number; ry: number };
  hip: [[number, number], [number, number]];
  /** Eye baseline (the happy arc's y), eye x centres, mouth top y. */
  eyeBase: number; eyeX: [number, number]; mouthY: number;
  cheeks: [number, number][] | null;
  head: [number, number]; neck: [number, number];
  sparkles: [number, number, number, "vit" | "min" | "ele"][];
  haloC: [number, number, number];
}

const BUDDIES: Record<RigBuddy, BuddyDef> = {
  cap: {
    shoulder: [[32.13, 60.24], [74.97, 60.24]],
    armUp: [-8.925, -0.8925, -13.834, -7.14, -14.726, -18.74, -14.726, -20.08],
    foot: [[42.84, 92.37], [64.26, 92.37]], feet: { rx: 4.02, ry: 4.02 },
    hip: [[42.84, 88], [64.26, 88]],
    eyeBase: 47.19, eyeX: [45.5, 61.58], mouthY: 54.89,
    cheeks: [[38.82, 53.55], [68.28, 53.55]],
    head: [53.55, 22.76], neck: [53.55, 64],
    sparkles: [[21.42, 24.1, 5.36, "vit"], [87.02, 22.76, 6.7, "ele"], [97.73, 61.58, 4.02, "min"]],
    haloC: [53.55, 57, 48],
  },
  sprig: {
    shoulder: [[22.76, 64.26], [84.34, 64.26]],
    armUp: [-8.03, -1.785, -12.5, -8.48, -13.39, -20.08, -13.39, -21.42],
    foot: [[41.5, 91.04], [65.6, 91.04]], feet: { rx: 6.7, ry: 4.0 },
    hip: [[43, 87.5], [64.1, 87.5]],
    eyeBase: 63.26, eyeX: [42.84, 64.26], mouthY: 69.6,
    cheeks: [[34.81, 69.62], [72.29, 69.62]],
    head: [53.55, 26.8], neck: [53.55, 82],
    sparkles: [[17.4, 26.78, 5.36, "vit"], [92.37, 25.44, 6.0, "min"], [100.4, 66.94, 4.0, "ele"]],
    haloC: [53.55, 60, 48],
  },
  ringo: {
    shoulder: [[18.74, 56.23], [88.36, 56.23]],
    armUp: [-7.14, -1.785, -11.16, -8.03, -12.05, -18.74, -12.05, -20.08],
    foot: [[42.84, 93.71], [64.26, 93.71]], feet: { rx: 6.7, ry: 4.0 },
    hip: [[44, 88], [63.1, 88]],
    eyeBase: 53.88, eyeX: [46.86, 60.24], mouthY: 60.24,
    cheeks: [[40.6, 60.4], [66.5, 60.4]],
    head: [53.55, 18.74], neck: [53.55, 78],
    sparkles: [[16.07, 18.74, 5.36, "vit"], [92.37, 16.07, 6.7, "ele"], [100.4, 66.94, 4.0, "min"]],
    haloC: [53.55, 55, 52],
  },
};

const HEX = {
  ink: "#1A1A1A", inkDark: "#FFFFFF", blush: "#FF6B5E",
  vit: "#FFB020", min: "#4DA3FF", ele: "#34D399",
  capA: "#FFB020", capB: "#FF8A3D", sprigBody: "#34D399", sprigArm: "#1E9E6C", leafA: "#B5E04B", leafB: "#5EDB98",
  ringArm: "#8A8A8A",
};

const n = (v: number) => (Math.round(v * 100) / 100).toString();

function star(cx: number, cy: number, r: number): string {
  const t = r / 3;
  return `M${n(cx)} ${n(cy - r)}C${n(cx)} ${n(cy - t)} ${n(cx + t)} ${n(cy)} ${n(cx + r)} ${n(cy)}C${n(cx + t)} ${n(cy)} ${n(cx)} ${n(cy + t)} ${n(cx)} ${n(cy + r)}C${n(cx)} ${n(cy + t)} ${n(cx - t)} ${n(cy)} ${n(cx - r)} ${n(cy)}C${n(cx - t)} ${n(cy)} ${n(cx)} ${n(cy - t)} ${n(cx)} ${n(cy - r)}Z`;
}

function armPath(def: BuddyDef, side: 0 | 1, kind: Arm, color: string): string {
  const [sx, sy] = def.shoulder[side];
  const m = side === 0 ? 1 : -1; // mirror x for the right arm
  let rel: number[];
  let hand: [number, number];
  if (kind === "up") {
    const a = def.armUp;
    rel = [a[0], a[1], a[2], a[3], a[4], a[5]];
    hand = [a[6], a[7]];
  } else if (kind === "out") {
    rel = [-7, -0.5, -12, -3, -16, -9.2];
    hand = [-16, -10.4];
  } else {
    rel = [-2.5, 4, -4.8, 9.5, -5.2, 15.8];
    hand = [-5.2, 16.8];
  }
  const c = rel.map((v, i) => n(i % 2 === 0 ? v * m : v)).join(" ");
  const id = side === 0 ? "arm-l" : "arm-r";
  return `<g id="${id}"><path d="M${n(sx)} ${n(sy)}c${c}" stroke="${color}" stroke-width="9" stroke-linecap="round" fill="none"/><circle cx="${n(sx + hand[0] * m)}" cy="${n(sy + hand[1])}" r="4.69" fill="${color}"/></g>`;
}

export function rigSvg(opts: RigOptions): string {
  const { buddy, theme, css = false } = opts;
  const pose = opts.pose ?? "rest";
  const P = POSES[pose];
  const def = BUDDIES[buddy];
  const col = (role: string, hex: string) => (css ? `var(--mk-${role},${hex})` : hex);
  const inkHex = buddy === "ringo" && theme === "dark" ? HEX.inkDark : HEX.ink;
  const ink = col("ink", inkHex);
  const pupil = HEX.ink;
  const blush = col("blush", HEX.blush);
  const armHex = buddy === "cap" ? HEX.capB : buddy === "sprig" ? HEX.sprigArm : HEX.ringArm;
  const arm = col("arm", armHex);
  const vit = col("vit", HEX.vit), min = col("min", HEX.min), ele = col("ele", HEX.ele);
  const tone = { vit, min, ele };

  const eyes = opts.eyes ?? P.eyes;
  const mouth = opts.mouth ?? P.mouth;

  // Feet and legs
  const feet: string[] = [];
  const legs: string[] = [];
  ([0, 1] as const).forEach((i) => {
    const [fx, fy] = def.foot[i];
    const [dx, dy] = i === 0 ? P.footL : P.footR;
    const x = fx + dx, y = fy + dy;
    const id = i === 0 ? "l" : "r";
    feet.push(`<ellipse id="foot-${id}" cx="${n(x)}" cy="${n(y)}" rx="${def.feet.rx}" ry="${def.feet.ry}" fill="${arm}"/>`);
    if (P.legs) {
      const [hx, hy] = def.hip[i];
      legs.push(`<path id="leg-${id}" d="M${n(hx)} ${n(hy)}L${n(x)} ${n(y - 1)}" stroke="${arm}" stroke-width="5.5" stroke-linecap="round" fill="none"/>`);
    }
  });

  // Body
  let body = "";
  if (buddy === "cap") {
    body = `<g id="body"><path id="body-top" d="M32.13 54.89V44.18C32.13 38.5 34.39 33.05 38.4 29.03C42.42 25.02 47.87 22.76 53.55 22.76C59.23 22.76 64.68 25.02 68.7 29.03C72.71 33.05 74.97 38.5 74.97 44.18V54.89H32.13Z" fill="${col("body-a", HEX.capA)}"/><path id="body-bottom" d="M32.13 54.89V69.62C32.13 75.3 34.39 80.74 38.4 84.76C42.42 88.78 47.87 91.04 53.55 91.04C59.23 91.04 64.68 88.78 68.7 84.76C72.71 80.74 74.97 75.3 74.97 69.62V54.89H32.13Z" fill="${col("body-b", HEX.capB)}"/></g>`;
  } else if (buddy === "sprig") {
    body = `<g id="body"><path id="body-fruit" d="M53.55 91.04C71.29 91.04 85.68 77.85 85.68 61.58C85.68 45.32 71.29 32.13 53.55 32.13C35.81 32.13 21.42 45.32 21.42 61.58C21.42 77.85 35.81 91.04 53.55 91.04Z" fill="${col("body-a", HEX.sprigBody)}"/><path id="stem" d="M53.55 33.47V26.78" stroke="${arm}" stroke-width="4" stroke-linecap="round" fill="none"/><path id="sprout-l" d="M53.55 29.45C42.84 29.45 37.49 22.76 38.82 14.73C47.53 14.73 53.55 20.75 53.55 29.45Z" fill="${col("leaf-a", HEX.leafA)}"/><path id="sprout-r" d="M53.55 29.45C63.59 29.45 69.62 22.76 68.28 14.73C59.57 14.73 53.55 20.75 53.55 29.45Z" fill="${col("leaf-b", HEX.leafB)}"/></g>`;
  } else {
    body = `<g id="body"><circle id="track" cx="53.55" cy="54.89" r="29.45" stroke="${col("track", HEX.ringArm)}" stroke-opacity="0.25" stroke-width="20" fill="none"/><path id="arc-vitamin" d="M53.55 18.74C60.86 18.74 67.998 20.96 74.023 25.1C80.047 29.24 84.674 35.11 87.294 41.94C89.913 48.76 90.402 56.22 88.696 63.33C86.989 70.44 83.167 76.86 77.735 81.75L68.778 71.8C72.2 68.72 74.607 64.68 75.682 60.2C76.756 55.73 76.449 51.03 74.799 46.73C73.15 42.44 70.236 38.74 66.442 36.13C62.648 33.53 58.153 32.13 53.55 32.13V18.74Z" fill="${vit}"/><path id="arc-mineral" d="M74.796 84.13C68.882 88.43 61.803 90.83 54.495 91.03C47.187 91.22 39.992 89.19 33.861 85.21C27.73 81.22 22.95 75.48 20.153 68.72C17.356 61.97 16.673 54.52 18.194 47.37L31.287 50.16C30.329 54.66 30.759 59.35 32.52 63.6C34.281 67.85 37.291 71.47 41.151 73.98C45.011 76.48 49.541 77.76 54.142 77.64C58.743 77.52 63.2 76.01 66.924 73.3L74.796 84.13Z" fill="${min}"/><path id="arc-electrolyte" d="M19.171 43.72C21.331 37.07 25.372 31.19 30.804 26.8C36.235 22.4 42.825 19.67 49.775 18.94L51.174 32.26C46.798 32.72 42.648 34.43 39.228 37.2C35.808 39.97 33.263 43.67 31.902 47.85L19.171 43.72Z" fill="${ele}"/></g>`;
  }

  // Cheeks
  const cheeks = def.cheeks
    ? `<g id="cheeks">${def.cheeks.map(([x, y]) => `<circle cx="${n(x)}" cy="${n(y)}" r="3" fill="${blush}" opacity="0.55"/>`).join("")}</g>`
    : "";

  // Eyes
  const by = def.eyeBase;
  const cy = by - 1.7;
  const eyeParts = def.eyeX.map((ex) => {
    switch (eyes) {
      case "happy":
        return `<path d="M${n(ex - 3.35)} ${n(by)}C${n(ex - 1.12)} ${n(by - 3.35)} ${n(ex + 1.12)} ${n(by - 3.35)} ${n(ex + 3.35)} ${n(by)}" stroke="${ink}" stroke-width="3" stroke-linecap="round" fill="none"/>`;
      case "blink":
        return `<path d="M${n(ex - 3.35)} ${n(cy - 0.4)}Q${n(ex)} ${n(cy + 2.4)} ${n(ex + 3.35)} ${n(cy - 0.4)}" stroke="${ink}" stroke-width="3" stroke-linecap="round" fill="none"/>`;
      case "half":
        return `<path d="M${n(ex - 4.3)} ${n(cy)}A4.3 4.3 0 0 0 ${n(ex + 4.3)} ${n(cy)}Z" fill="#FFFFFF"/><path d="M${n(ex - 2.5)} ${n(cy)}A2.5 2.5 0 0 0 ${n(ex + 2.5)} ${n(cy)}Z" fill="${pupil}"/><path d="M${n(ex - 4.8)} ${n(cy)}L${n(ex + 4.8)} ${n(cy)}" stroke="${ink}" stroke-width="2.4" stroke-linecap="round"/>`;
      default: {
        const wide = eyes === "wide";
        const look = eyes === "look-l" ? -1.7 : eyes === "look-r" ? 1.7 : 0;
        const rs = wide ? 5 : 4.3;
        const rp = wide ? 2.9 : 2.5;
        return `<circle cx="${n(ex)}" cy="${n(cy)}" r="${rs}" fill="#FFFFFF"/><circle data-pupil="" cx="${n(ex + look)}" cy="${n(cy)}" r="${rp}" fill="${pupil}"/><circle data-pupil="" cx="${n(ex + look + 0.9)}" cy="${n(cy - 0.9)}" r="0.8" fill="#FFFFFF"/>`;
      }
    }
  });

  // Mouth
  const mx = 53.55, my = def.mouthY;
  let mouthSvg: string;
  switch (mouth) {
    case "grin":
      mouthSvg = `<path d="M${n(mx - 6.7)} ${n(my)}C${n(mx - 2.25)} ${n(my + 7.14)} ${n(mx + 2.25)} ${n(my + 7.14)} ${n(mx + 6.7)} ${n(my)}Z" fill="${ink}"/><path d="M${n(mx - 3.35)} ${n(my + 5.35)}C${n(mx - 1.1)} ${n(my + 4)} ${n(mx + 1.1)} ${n(my + 4)} ${n(mx + 3.35)} ${n(my + 5.35)}C${n(mx + 1.1)} ${n(my + 7.6)} ${n(mx - 1.1)} ${n(my + 7.6)} ${n(mx - 3.35)} ${n(my + 5.35)}Z" fill="${blush}"/>`;
      break;
    case "o":
      mouthSvg = `<ellipse cx="${n(mx)}" cy="${n(my + 3)}" rx="2.3" ry="3" fill="${ink}"/>`;
      break;
    case "yawn":
      mouthSvg = `<ellipse cx="${n(mx)}" cy="${n(my + 4)}" rx="4" ry="5.2" fill="${ink}"/><ellipse cx="${n(mx)}" cy="${n(my + 7)}" rx="2.6" ry="1.8" fill="${blush}"/>`;
      break;
    case "munch":
      mouthSvg = `<path d="M${n(mx - 3.6)} ${n(my + 1)}Q${n(mx)} ${n(my + 6.5)} ${n(mx + 3.6)} ${n(my + 1)}Q${n(mx)} ${n(my + 2.5)} ${n(mx - 3.6)} ${n(my + 1)}Z" fill="${ink}"/>`;
      break;
    default:
      mouthSvg = `<path d="M${n(mx - 4.2)} ${n(my + 1)}Q${n(mx)} ${n(my + 6)} ${n(mx + 4.2)} ${n(my + 1)}" stroke="${ink}" stroke-width="2.6" stroke-linecap="round" fill="none"/>`;
  }

  // Props
  let props = "";
  if (opts.props !== false && (P.sparkles || P.zzz)) {
    const parts: string[] = [];
    if (P.sparkles) {
      def.sparkles.forEach(([x, y, r, t]) => parts.push(`<path d="${star(x, y, r)}" fill="${tone[t]}"/>`));
    }
    if (P.zzz) {
      const z = (x: number, y: number, s: number) => `<path d="M${n(x)} ${n(y)}h${n(s)}l${n(-s)} ${n(s)}h${n(s)}" stroke="${ink}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`;
      parts.push(z(76, 26, 5), z(84, 15, 7), z(93, 3, 9));
    }
    props = `<g id="props">${parts.join("")}</g>`;
  }

  const halo = P.halo || opts.halo
    ? `<circle id="halo" cx="${def.haloC[0]}" cy="${def.haloC[1]}" r="${def.haloC[2]}" stroke="${vit}" stroke-opacity="0.45" stroke-width="2" fill="none"/>`
    : "";

  const anchors = `<g id="anchors"><circle id="anchor-head" cx="${def.head[0]}" cy="${def.head[1]}" r="0.5" fill="none"/><circle id="anchor-eyes" cx="53.55" cy="${n(cy)}" r="0.5" fill="none"/><circle id="anchor-neck" cx="${def.neck[0]}" cy="${def.neck[1]}" r="0.5" fill="none"/><circle id="anchor-hand-r" cx="${n(def.shoulder[1][0] - def.armUp[6])}" cy="${n(def.shoulder[1][1] + def.armUp[7])}" r="0.5" fill="none"/></g>`;

  if (opts.face) {
    const { cx, cy, r } = FACE_CROP[buddy];
    const zzz = P.zzz && opts.props !== false ? props : "";
    const clip = `mk-face-${buddy}`;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(2 * r)}" height="${n(2 * r)}" viewBox="${n(cx - r)} ${n(cy - r)} ${n(2 * r)} ${n(2 * r)}" fill="none" overflow="visible"><defs><clipPath id="${clip}"><circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}"/></clipPath></defs><g id="buddy"><g id="face-crop" clip-path="url(#${clip})">${body}${cheeks}<g id="eyes">${eyeParts.join("")}</g><g id="mouth">${mouthSvg}</g></g></g>${zzz}</svg>`;
  }

  const bodyWrap = P.body ? ` transform="${P.body}"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="107.1" height="107.1" viewBox="0 0 107.1 107.1" fill="none" overflow="visible">${halo}<g id="buddy"${bodyWrap}>${legs.join("")}${feet.join("")}${armPath(def, 0, P.armL, arm)}${armPath(def, 1, P.armR, arm)}${body}${cheeks}<g id="eyes">${eyeParts.join("")}</g><g id="mouth">${mouthSvg}</g>${anchors}</g>${props}</svg>`;
}

export const RIG_BUDDIES: readonly RigBuddy[] = ["cap", "sprig", "ringo"];
export const RIG_POSES: readonly RigPose[] = ["rest", "walk-a", "walk-b", "hop-up", "hop-land", "sit", "cheer", "wave", "held", "sleep", "settled"];
export const RIG_ANCHORS = {
  cap: { head: BUDDIES.cap.head, neck: BUDDIES.cap.neck, eyes: [53.55, BUDDIES.cap.eyeBase - 1.7], handR: [BUDDIES.cap.shoulder[1][0] + 14.726, BUDDIES.cap.shoulder[1][1] - 20.08] },
  sprig: { head: BUDDIES.sprig.head, neck: BUDDIES.sprig.neck, eyes: [53.55, BUDDIES.sprig.eyeBase - 1.7], handR: [BUDDIES.sprig.shoulder[1][0] + 13.39, BUDDIES.sprig.shoulder[1][1] - 21.42] },
  ringo: { head: BUDDIES.ringo.head, neck: BUDDIES.ringo.neck, eyes: [53.55, BUDDIES.ringo.eyeBase - 1.7], handR: [BUDDIES.ringo.shoulder[1][0] + 12.05, BUDDIES.ringo.shoulder[1][1] - 20.08] },
} as const;
