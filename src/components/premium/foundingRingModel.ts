import { landingEase, cubicBezier } from "../ScoreRing3D";

/* The founding-member ring timeline, as pure numbers.
 *
 * Ported from docs/design/round12-founding/prototype.html so the same values
 * drive the WebGL renderer and the unit tests: seeded fly-in trajectories, a
 * seeded radial burst, and a settle/spin timeline. Nothing here touches three,
 * the DOM, haptics or timers. */

/* ---- Prototype constants (one world unit = one design point) ---- */

export const FOUNDING_RING_SEGMENTS = 28;
export const FOUNDING_RING_OUTER = 100;
export const FOUNDING_RING_INNER = 78;
export const FOUNDING_RING_GAP_DEG = 3.2;
export const FOUNDING_RING_DEPTH = 11;
export const FOUNDING_RING_BEVEL = 1.5;
export const FOUNDING_RING_TILT_DEG = 24;
export const FOUNDING_RING_FOV_DEG = 30;

export const FOUNDING_RING_TEAL = 0x5cc6cc;
export const FOUNDING_RING_GREEN = 0x7be495;

/** Ring centre sits at 30.5% of the viewport height. */
export const FOUNDING_RING_CENTRE_Y = 0.305;
/** Outer diameter = 60% of the viewport width. */
export const FOUNDING_RING_WIDTH_FRACTION = 0.6;
/** Never let the tilted ring clip vertically: keep at least 52% of the height. */
export const FOUNDING_RING_MIN_HEIGHT_FRACTION = 0.52;

export const FOUNDING_RING_STAGGER_MS = 38;
export const FOUNDING_RING_FLY_MS = 560;
export const FOUNDING_RING_LAND_PULSE_MS = 140;
export const FOUNDING_RING_SUCCESS_DELAY_MS = 60;
export const FOUNDING_RING_BURST_MS = 650;
export const FOUNDING_RING_FALLBACK_BURST_MS = 300;
/** Radians per second of the slow idle turn. */
export const FOUNDING_RING_IDLE_SPIN = 0.132;

export const FOUNDING_RING_FLY_SEED = 11;
export const FOUNDING_RING_BURST_SEED = 5;

export const FOUNDING_RING_MAX_PIXEL_RATIO = 2;
/** The 2D fallback's cap at 393 pt (60% of the width). */
export const FOUNDING_RING_FALLBACK_MAX_PX = 236;
/** How long the 2D fallback takes to fill all 28 segments. */
export const FOUNDING_RING_FALLBACK_FILL_MS = FOUNDING_RING_SEGMENTS * FOUNDING_RING_STAGGER_MS;

const RAD = Math.PI / 180;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const lerp = (from: number, to: number, t: number) => from + (to - from) * t;

/* ---- Camera ---- */

export interface FoundingCamera {
  width: number;
  height: number;
  aspect: number;
  /** Width of the visible plane at the ring's depth. */
  visW: number;
  /** Height of the visible plane at the ring's depth. */
  visH: number;
  /** Camera distance from the ring plane. */
  distance: number;
  /** Camera Y, negative so the ring sits above the centre of the viewport. */
  cameraY: number;
}

/** Places the camera so the ring's outer diameter is 60% of the viewport width
 *  and its centre is 30.5% down the viewport. For 393×852 this yields
 *  ≈ 1348.4 and ≈ -140.9, matching the prototype's 1347 / -141. */
export function computeFoundingCamera(width: number, height: number): FoundingCamera {
  const safeWidth = Number.isFinite(width) && width > 0 ? width : 393;
  const safeHeight = Number.isFinite(height) && height > 0 ? height : 852;
  const aspect = safeWidth / safeHeight;
  const visW = (2 * FOUNDING_RING_OUTER) / FOUNDING_RING_WIDTH_FRACTION;
  const visH = Math.max(visW / aspect, (2 * FOUNDING_RING_OUTER) / FOUNDING_RING_MIN_HEIGHT_FRACTION);
  const distance = visH / (2 * Math.tan((FOUNDING_RING_FOV_DEG * RAD) / 2));
  const cameraY = -(0.5 - FOUNDING_RING_CENTRE_Y) * visH;
  return { width: safeWidth, height: safeHeight, aspect, visW, visH, distance, cameraY };
}

/* ---- Angles, homes and the seeded PRNG ---- */

/** Centre angle of tile `index`, radians counter-clockwise from 3 o'clock;
 *  tile 0 starts at 12 o'clock and the ring runs clockwise. */
export function foundingTileMidAngle(index: number, count: number = FOUNDING_RING_SEGMENTS): number {
  return Math.PI / 2 - ((index + 0.5) / Math.max(1, count)) * Math.PI * 2;
}

/** Ring-local centre of a tile (the geometry is translated so this is its pivot). */
export function foundingTileHome(index: number, count: number = FOUNDING_RING_SEGMENTS): FoundingVec3 {
  const mid = foundingTileMidAngle(index, count);
  const radius = (FOUNDING_RING_OUTER + FOUNDING_RING_INNER) / 2;
  return { x: Math.cos(mid) * radius, y: Math.sin(mid) * radius, z: 0 };
}

export interface FoundingVec3 {
  x: number;
  y: number;
  z: number;
}

export interface FoundingEuler {
  x: number;
  y: number;
  z: number;
}

/** The prototype's Lehmer PRNG: s = (s * 16807) % 2147483647. */
export function createSeededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

/** Everything a tile needs to start its flight: its slot and where it comes from. */
export interface FoundingFlySeed {
  index: number;
  mid: number;
  home: FoundingVec3;
  from: FoundingVec3;
  fromRot: FoundingEuler;
}

/** The prototype's fly seed (s = 11): tiles come from all around the screen,
 *  in front of the ring, with a random tumble. `cameraY` lifts the vertical
 *  spread with the ring so the arrival still reads as coming from everywhere. */
export function foundingFlySeeds(
  cameraY: number,
  seed: number = FOUNDING_RING_FLY_SEED,
  count: number = FOUNDING_RING_SEGMENTS,
): FoundingFlySeed[] {
  const random = createSeededRandom(seed);
  const seeds: FoundingFlySeed[] = [];
  for (let i = 0; i < count; i += 1) {
    const mid = foundingTileMidAngle(i, count);
    const theta = random() * Math.PI * 2;
    const dist = 520 + random() * 420;
    const from: FoundingVec3 = {
      x: Math.cos(theta) * dist,
      y: Math.sin(theta) * dist * 1.6 + cameraY,
      z: 450 + random() * 650,
    };
    const fromRot: FoundingEuler = {
      x: (random() - 0.5) * 5,
      y: (random() - 0.5) * 5,
      z: (random() - 0.5) * 5,
    };
    seeds.push({ index: i, mid, home: foundingTileHome(i, count), from, fromRot });
  }
  return seeds;
}

/* ---- Fly-in timeline ---- */

export interface FoundingTileFrame {
  index: number;
  mid: number;
  home: FoundingVec3;
  position: FoundingVec3;
  rotation: FoundingEuler;
  opacity: number;
  scale: number;
  emissive: number;
  landed: boolean;
  /** Absolute ms (from the fly start) at which this tile lands. */
  landedAtMs: number;
  /** 0..1 landing pulse: scale 1 → 1.08 → 1, emissive 0 → .55 → 0. */
  pulse: number;
}

export interface FoundingFlyFrame {
  elapsedMs: number;
  tiles: FoundingTileFrame[];
  landedCount: number;
  allLanded: boolean;
  /** When the 28th tile lands. */
  lastLandMs: number;
  /** Ms since the last landing, or null before it. */
  settledForMs: number | null;
  /** Idle turn, radians (the renderer applies it as a negative Z rotation). */
  spin: number;
}

/** The 28th tile's landing time: (N-1) × 38 ms stagger + 560 ms flight. */
export function foundingRingLastLandMs(count: number = FOUNDING_RING_SEGMENTS): number {
  return (Math.max(1, count) - 1) * FOUNDING_RING_STAGGER_MS + FOUNDING_RING_FLY_MS;
}

/** When the success haptic and `onLanded` fire: 60 ms after the last landing. */
export function foundingRingSuccessAtMs(count: number = FOUNDING_RING_SEGMENTS): number {
  return foundingRingLastLandMs(count) + FOUNDING_RING_SUCCESS_DELAY_MS;
}

/** The whole fly-in at `elapsedMs`, with the idle turn once every tile has landed. */
export function evaluateFoundingFly(elapsedMs: number, seeds: FoundingFlySeed[]): FoundingFlyFrame {
  const t = Math.max(0, Number.isFinite(elapsedMs) ? elapsedMs : 0);
  const tiles: FoundingTileFrame[] = seeds.map((seed) => {
    const start = seed.index * FOUNDING_RING_STAGGER_MS;
    const k = clamp((t - start) / FOUNDING_RING_FLY_MS, 0, 1);
    const eased = landingEase(k);
    const landed = k >= 1;
    const landedAtMs = start + FOUNDING_RING_FLY_MS;
    const sinceLand = landed ? t - landedAtMs : -1;
    const pulse = sinceLand >= 0 && sinceLand < FOUNDING_RING_LAND_PULSE_MS
      ? Math.sin((sinceLand / FOUNDING_RING_LAND_PULSE_MS) * Math.PI)
      : 0;
    return {
      index: seed.index,
      mid: seed.mid,
      home: seed.home,
      position: {
        x: lerp(seed.from.x, seed.home.x, eased),
        y: lerp(seed.from.y, seed.home.y, eased),
        z: lerp(seed.from.z, seed.home.z, eased),
      },
      rotation: {
        x: seed.fromRot.x * (1 - eased),
        y: seed.fromRot.y * (1 - eased),
        z: seed.fromRot.z * (1 - eased),
      },
      // Fully opaque a third of the way through the flight.
      opacity: Math.min(1, k * 3),
      scale: 1 + 0.08 * pulse,
      emissive: 0.55 * pulse,
      landed,
      landedAtMs,
      pulse,
    };
  });

  const lastLandMs = foundingRingLastLandMs(seeds.length);
  const settledForMs = t >= lastLandMs ? t - lastLandMs : null;
  return {
    elapsedMs: t,
    tiles,
    landedCount: tiles.filter((tile) => tile.landed).length,
    allLanded: tiles.length > 0 && tiles.every((tile) => tile.landed),
    lastLandMs,
    settledForMs,
    spin: settledForMs == null ? 0 : FOUNDING_RING_IDLE_SPIN * (settledForMs / 1000),
  };
}

/* ---- Burst ---- */

export interface FoundingBurstBase {
  position: FoundingVec3;
  rotation: FoundingEuler;
  opacity: number;
}

export interface FoundingBurstVector {
  /** Displacement from the start position. */
  dp: FoundingVec3;
  /** Additional tumbling rotation. */
  dr: FoundingEuler;
}

/** The prototype's burst seed (s = 5): each tile flies along its own angle with
 *  ±26° of scatter, 480–1240 units out and 520–940 toward the camera. */
export function foundingBurstVectors(
  mids: number[],
  seed: number = FOUNDING_RING_BURST_SEED,
): FoundingBurstVector[] {
  const random = createSeededRandom(seed);
  return mids.map((mid) => {
    const angle = mid + (random() - 0.5) * 0.9;
    const radial = 480 + random() * 760;
    const z = 520 + random() * 420;
    return {
      dp: { x: Math.cos(angle) * radial, y: Math.sin(angle) * radial, z },
      dr: {
        x: (random() - 0.5) * 6,
        y: (random() - 0.5) * 6,
        z: (random() - 0.5) * 6,
      },
    };
  });
}

export interface FoundingBurstTileFrame {
  index: number;
  position: FoundingVec3;
  rotation: FoundingEuler;
  opacity: number;
  emissive: number;
}

export interface FoundingBurstFrame {
  elapsedMs: number;
  /** 0..1 burst progress. */
  progress: number;
  tiles: FoundingBurstTileFrame[];
}

export const burstEase = cubicBezier(0.4, 0, 1, 1);

/** The burst at `elapsedMs`, clamped to 0..650. Opacity fades out from 35%. */
export function evaluateFoundingBurst(
  elapsedMs: number,
  bases: FoundingBurstBase[],
  vectors: FoundingBurstVector[],
): FoundingBurstFrame {
  const t = clamp(Number.isFinite(elapsedMs) ? elapsedMs : 0, 0, FOUNDING_RING_BURST_MS);
  const k = t / FOUNDING_RING_BURST_MS;
  const eased = burstEase(k);
  const fade = 1 - Math.max(0, (k - 0.35) / 0.65);
  return {
    elapsedMs: t,
    progress: k,
    tiles: bases.map((base, index) => {
      const vector = vectors[index] ?? { dp: { x: 0, y: 0, z: 0 }, dr: { x: 0, y: 0, z: 0 } };
      return {
        index,
        position: {
          x: base.position.x + vector.dp.x * eased,
          y: base.position.y + vector.dp.y * eased,
          z: base.position.z + vector.dp.z * eased,
        },
        rotation: {
          x: base.rotation.x + vector.dr.x * eased,
          y: base.rotation.y + vector.dr.y * eased,
          z: base.rotation.z + vector.dr.z * eased,
        },
        opacity: base.opacity * fade,
        emissive: 0.4 * (1 - k),
      };
    }),
  };
}

/* ---- Frozen-time hook (dev only) ---- */

export type FoundingRingFreezePhase = "fly" | "burst";

export interface FoundingRingFreezeSpec {
  phase: FoundingRingFreezePhase;
  elapsedMs: number;
}

const FREEZE_PATTERN = /^(fly|burst):(-?\d+(?:\.\d+)?)$/;

/** Parses `fly:700`, `fly:3000`, `burst:300` (a string or `{phase, elapsedMs}`). */
export function parseFoundingRingFreeze(value: unknown): FoundingRingFreezeSpec | null {
  if (value == null) return null;
  if (typeof value === "object") {
    const candidate = value as { phase?: unknown; elapsedMs?: unknown };
    if ((candidate.phase === "fly" || candidate.phase === "burst")
      && typeof candidate.elapsedMs === "number" && Number.isFinite(candidate.elapsedMs)) {
      return { phase: candidate.phase, elapsedMs: Math.max(0, candidate.elapsedMs) };
    }
    return null;
  }
  if (typeof value !== "string") return null;
  const match = FREEZE_PATTERN.exec(value.trim());
  if (!match) return null;
  const elapsedMs = Number(match[2]);
  if (!Number.isFinite(elapsedMs)) return null;
  return { phase: match[1] as FoundingRingFreezePhase, elapsedMs: Math.max(0, elapsedMs) };
}

function isNativeRuntime(): boolean {
  if (typeof window === "undefined") return false;
  const cap = (window as Window & {
    Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
  }).Capacitor;
  if (typeof cap?.isNativePlatform === "function") return cap.isNativePlatform();
  const platform = cap?.getPlatform?.();
  return platform === "ios" || platform === "android";
}

function isDevRuntime(): boolean {
  return typeof import.meta !== "undefined"
    && Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV);
}

declare global {
  interface Window {
    __MIKE_FOUNDING_RING_FREEZE__?: unknown;
  }
}

/** Reads `?ringFreeze=fly:700` (or `window.__MIKE_FOUNDING_RING_FREEZE__`) for
 *  deterministic tests and screenshots. Always null on native production builds,
 *  the same gate as `getPaywallDevOverride`. */
export function readFoundingRingFreezeParam(
  search?: string,
  opts?: { isDev?: boolean; isNative?: boolean },
): FoundingRingFreezeSpec | null {
  const isDev = opts?.isDev ?? isDevRuntime();
  const isNative = opts?.isNative ?? isNativeRuntime();
  if (isNative && !isDev) return null;

  if (typeof window !== "undefined") {
    const globalSpec = parseFoundingRingFreeze(window.__MIKE_FOUNDING_RING_FREEZE__);
    if (globalSpec) return globalSpec;
  }

  const rawSearch = search ?? (typeof window !== "undefined" ? window.location.search : "");
  if (!rawSearch) return null;
  return parseFoundingRingFreeze(new URLSearchParams(rawSearch).get("ringFreeze"));
}
