import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { ExtrudeGeometry, Mesh, MeshStandardMaterial, Sprite, Texture } from "three";
import type { NutrientId } from "../data/nutrients";
import {
  MICRONUTRIENT_RING_SEGMENTS,
  SCORE_NUTRIENT_IDS,
  type MicronutrientSegment,
} from "./diaryNutrientPreviewModel";
import { useReducedMotion } from "./motion/useReducedMotion";
import { DEFAULT_GAUGE_GROUPS, GAUGE_SHAPE, gaugeRadius, gaugeSegmentAngle, type GaugeShape } from "./micronutrientGaugeGeometry";
import type { MicroTone } from "../lib/v7Micros";

/* The WebGL score ring (design handoff §4, spec 204:1191).
 *
 * Three.js is imported lazily, and only once we know motion is allowed and a real
 * WebGL context can be created. Everything renders on demand: an rAF loop exists
 * only while the ring is being dragged, springing back, or playing a landing
 * pulse. The centre text is DOM (see DiaryNutrientPreview), never WebGL. */

/* ---- Spec constants (points; one world unit = one design point) ---- */

export const SCORE_RING_OUTER_RADIUS = 124;
export const SCORE_RING_INNER_RADIUS = 96;
export const SCORE_RING_GAP_DEG = 3.2;
export const SCORE_RING_BEVEL = 1.5;
export const SCORE_RING_TILT_DEG = 24;
export const SCORE_RING_FOV_DEG = 30;
export const SCORE_RING_MIN_DEPTH = 8;
export const SCORE_RING_MAX_DEPTH = 14;
export const SCORE_RING_PULSE_MS = 260;
export const SCORE_RING_STIFFNESS = 220;
export const SCORE_RING_DAMPING = 22;
export const SCORE_RING_DRAG_MAX_DEG = 18;
/** Radians per second of spin added per pixel scrolled (scroll down → the ring looks down). */
export const SCORE_RING_SCROLL_GAIN = 0.045;
export const SCORE_RING_SIDE_BRIGHTNESS = 0.55;
export const SCORE_RING_FULL_EMISSIVE = 0.25;
export const SCORE_RING_GLOW_PEAK = 1.25;
export const SCORE_RING_MAX_PIXEL_RATIO = 2;
/** Room around the ring in the view, so the near (bottom) edge never clips
 *  after the perspective magnification. */
export const SCORE_RING_VIEW_MARGIN = 24;

/* Each segment is one nutrient. Mike v7 (owner brief 2026-12-10): missing = the
 * ring's grey track, covered = its group colour (vitamins amber, minerals blue),
 * and a partly covered nutrient sits proportionally between them. No clay, no
 * peach, no warm bone tones. Values are the v7 tokens: --v7-radio, --v7-vitamin-fill,
 * --v7-mineral (vitamins are orange #FF8A3D in both themes; gold is for outlines only).
 * Electrolytes use the summary card's green/lime (Figma 246:21 light, 246:27 dark):
 * #1F9254 in light mode, #AFF36A in dark mode, matching --gauge-electrolyte. */
export const SCORE_RING_PALETTE = {
  dark: { track: 0x3a3a3a, accent: 0xff8a3d, mineral: 0x4da3ff, electrolyte: 0xaff36a, missing: 0x3a3a3a },
  light: { track: 0xdadada, accent: 0xff8a3d, mineral: 0x1e7fe8, electrolyte: 0x1f9254, missing: 0xdadada },
} as const;

export type ScoreRingGroup = MicroTone;

/** The covered colour of a group: vitamins amber, minerals blue, electrolytes green. */
export function groupAccent(dark: boolean, group: ScoreRingGroup = "vitamin"): number {
  const palette = dark ? SCORE_RING_PALETTE.dark : SCORE_RING_PALETTE.light;
  return group === "mineral" ? palette.mineral : group === "electrolyte" ? palette.electrolyte : palette.accent;
}

/** Today draws its ring flat (the v7 gauge). The WebGL ring stays in the code, off:
 *  flip this, or call `setScoreRing3DEnabled(true)` in a test, to bring it back. */
let ring3DEnabled = false;
export function setScoreRing3DEnabled(on: boolean): void { ring3DEnabled = on; }
export function isScoreRing3DEnabled(): boolean { return ring3DEnabled; }

const RAD = Math.PI / 180;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const lerp = (from: number, to: number, t: number) => from + (to - from) * t;

/* ---- Pure helpers (exported so the spec values can be pinned in tests) ---- */

/** The easing for a landing hit: cubic-bezier(.2,.8,.2,1). */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (x: number) => number {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t: number) => ((ay * t + by) * t + cy) * t;
  const slopeX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i += 1) {
      const error = sampleX(t) - x;
      if (Math.abs(error) < 1e-6) return sampleY(t);
      const slope = slopeX(t);
      if (Math.abs(slope) < 1e-6) break;
      t -= error / slope;
    }
    let lo = 0;
    let hi = 1;
    t = x;
    for (let i = 0; i < 24; i += 1) {
      const error = sampleX(t) - x;
      if (Math.abs(error) < 1e-6) break;
      if (error > 0) hi = t; else lo = t;
      t = (lo + hi) / 2;
    }
    return sampleY(t);
  };
}

export const landingEase = cubicBezier(0.2, 0.8, 0.2, 1);

/** Extrusion depth: 8 pt when empty, rising to 14 pt at full coverage. */
export function segmentDepth(coverage: number): number {
  return lerp(SCORE_RING_MIN_DEPTH, SCORE_RING_MAX_DEPTH, clamp(coverage, 0, 1));
}

/** Emissive intensity of a top face: 0.25 at 100% coverage, none below. */
export function segmentEmissive(coverage: number): number {
  return coverage >= 1 ? SCORE_RING_FULL_EMISSIVE : 0;
}

/** Soft accent bloom, 0..1: only a fully covered segment glows at rest. */
export function segmentBloom(coverage: number): number {
  return coverage >= 1 ? 1 : 0;
}

/** Linear mix of two 0xRRGGBB colours, done on the sRGB channels so the ring
 *  matches the design's mix(track, accent, coverage). */
export function mixHex(from: number, to: number, t: number): number {
  const k = clamp(t, 0, 1);
  const channel = (shift: number) => {
    const a = (from >> shift) & 0xff;
    const b = (to >> shift) & 0xff;
    return Math.round(a + (b - a) * k);
  };
  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
}

/** Scale the brightness of a 0xRRGGBB colour (sRGB channels). */
export function scaleHex(hex: number, factor: number): number {
  const channel = (shift: number) => clamp(Math.round(((hex >> shift) & 0xff) * factor), 0, 255);
  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
}

/** Top face colour by coverage: the grey track (missing) → the group colour (covered). */
export function segmentTopColor(coverage: number, dark: boolean, group: ScoreRingGroup = "vitamin"): number {
  const palette = dark ? SCORE_RING_PALETTE.dark : SCORE_RING_PALETTE.light;
  return mixHex(palette.missing, groupAccent(dark, group), clamp(coverage, 0, 1));
}

/** Side walls sit at 55% of the face brightness. */
export function segmentSideColor(coverage: number, dark: boolean, group: ScoreRingGroup = "vitamin"): number {
  return scaleHex(segmentTopColor(coverage, dark, group), SCORE_RING_SIDE_BRIGHTNESS);
}

/* ---- Camera and projection (shared by the renderer and segmentTargetPoint) ---- */

/** Distance from the camera to the ring's centre at which the ring (plus margin)
 *  fits the stage at fov 30°. A stage narrower than tall fits by width. */
export function ringCameraDistance(aspect = 1): number {
  const half = SCORE_RING_OUTER_RADIUS + SCORE_RING_VIEW_MARGIN;
  const fit = half / Math.tan((SCORE_RING_FOV_DEG * RAD) / 2);
  return aspect >= 1 || aspect <= 0 ? fit : fit / aspect;
}

/** Viewport coordinates of a point in the ring's own plane (x right, y up, z out
 *  of the face), after the 24° tilt about X and the perspective camera.
 *  `stageRect` is the bounding rect of `.mike-score-stage`. */
export function projectRingPoint(
  stageRect: { left: number; top: number; width: number; height: number },
  x: number,
  y: number,
  z: number,
): { x: number; y: number } {
  const tilt = -SCORE_RING_TILT_DEG * RAD;
  const tiltedY = y * Math.cos(tilt) - z * Math.sin(tilt);
  const tiltedZ = y * Math.sin(tilt) + z * Math.cos(tilt);
  const aspect = stageRect.height > 0 ? stageRect.width / stageRect.height : 1;
  const distance = Math.max(1, ringCameraDistance(aspect) - tiltedZ);
  const scale = stageRect.height / (2 * Math.tan((SCORE_RING_FOV_DEG * RAD) / 2) * distance);
  return {
    x: stageRect.left + stageRect.width / 2 + x * scale,
    y: stageRect.top + stageRect.height / 2 - tiltedY * scale,
  };
}

/** The centre angle of a segment, in radians, counter-clockwise from 3 o'clock:
 *  segment 0 starts at 12 o'clock and the ring runs clockwise. */
export function segmentCenterAngle(segmentIndex: number, totalSegments: number): number {
  const step = (Math.PI * 2) / Math.max(1, totalSegments);
  return Math.PI / 2 - (segmentIndex + 0.5) * step;
}

/** Viewport coordinates of the centre of a segment's top face, including the
 *  24° tilt. Ticket 5 uses this to fly landing particles into the right spot.
 *  `coverage` sets the segment's height (the particle lands on the risen face,
 *  so it defaults to full coverage). */
export function segmentTargetPoint(
  stageRect: DOMRect,
  segmentIndex: number,
  totalSegments: number = MICRONUTRIENT_RING_SEGMENTS,
  coverage = 1,
): { x: number; y: number } {
  const angle = segmentCenterAngle(segmentIndex, totalSegments);
  const radius = (SCORE_RING_OUTER_RADIUS + SCORE_RING_INNER_RADIUS) / 2;
  return projectRingPoint(
    stageRect,
    radius * Math.cos(angle),
    radius * Math.sin(angle),
    segmentDepth(coverage),
  );
}

/** Viewport coordinates of the centre of a segment on the flat gauge (the SVG in
 *  `.mike-score-stage`, scaled to the stage): the v7 88-unit arc, or the 78-unit
 *  "one glance" ring when `shape` says so. */
export function flatSegmentTargetPoint(
  stageRect: { left: number; top: number; width: number; height: number },
  segmentIndex: number,
  totalSegments: number = MICRONUTRIENT_RING_SEGMENTS,
  shape: GaugeShape = GAUGE_SHAPE,
): { x: number; y: number } {
  const groups = totalSegments === DEFAULT_GAUGE_GROUPS.length ? DEFAULT_GAUGE_GROUPS : DEFAULT_GAUGE_GROUPS.slice(0, totalSegments);
  const a = (gaugeSegmentAngle(segmentIndex, groups, shape) * Math.PI) / 180;
  const scale = Math.min(stageRect.width, stageRect.height) / shape.size;
  const radius = gaugeRadius(shape);
  return {
    x: stageRect.left + stageRect.width / 2 + radius * scale * Math.cos(a),
    y: stageRect.top + stageRect.height / 2 + radius * scale * Math.sin(a),
  };
}

/** The point a landing particle flies to: the flat ring's segment, or the 3D one when 3D is on. */
export function ringTargetPoint(
  stageRect: DOMRect,
  segmentIndex: number,
  totalSegments: number = MICRONUTRIENT_RING_SEGMENTS,
  coverage = 1,
  shape: GaugeShape = GAUGE_SHAPE,
): { x: number; y: number } {
  return ring3DEnabled
    ? segmentTargetPoint(stageRect, segmentIndex, totalSegments, coverage)
    : flatSegmentTargetPoint(stageRect, segmentIndex, totalSegments, shape);
}

/* ---- Capability checks ---- */

/** Does the ring turn with the pointer and scroll? On the web it does (gaze,
 *  scroll spin, drag tilt). In the Capacitor native shell it rests at its static
 *  pose, so the input listeners are never added there. */
export function ringFollowsInput(): boolean {
  if (typeof window === "undefined") return true;
  const cap = (window as Window & {
    Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
  }).Capacitor;
  if (cap?.isNativePlatform?.() === true) return false;
  const platform = cap?.getPlatform?.();
  return platform !== "ios" && platform !== "android";
}

export interface WebGLProbe {
  ok: boolean;
  /** Why the probe said no, for the native log. */
  detail?: string;
}

/** Can this page create a WebGL context at all? On the iPad Simulator (iOS 27,
 *  WKWebView) a ring started right after this probe renders, so the probe's
 *  `loseContext()` is not what keeps the ring flat there. */
export function probeWebGL(): WebGLProbe {
  if (typeof document === "undefined") return { ok: false, detail: "no document" };
  try {
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl2") || canvas.getContext("webgl")) as WebGLRenderingContext | null;
    if (!gl) return { ok: false, detail: "getContext returned null" };
    // A truthy stub is not enough: real contexts can create shaders.
    if (typeof gl.createShader !== "function") return { ok: false, detail: "context cannot create shaders" };
    // Hand the probe context back so it never counts against the page's limit.
    try { gl.getExtension?.("WEBGL_lose_context")?.loseContext(); } catch { /* best effort */ }
    return { ok: true };
  } catch (error) {
    return { ok: false, detail: errorMessage(error) };
  }
}

export function supportsWebGL(): boolean {
  return probeWebGL().ok;
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(errorMessage(error));
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error == null) return "";
  try { return String(error); } catch { return "unknown error"; }
}

function prefersDark(): boolean {
  if (typeof document === "undefined") return true;
  const attr = document.documentElement.getAttribute("data-theme")
    ?? document.body?.getAttribute("data-theme");
  if (attr === "dark") return true;
  if (attr === "light") return false;
  try {
    return typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    return true;
  }
}

/* ---- The engine ---- */

type ThreeModule = typeof import("three");
export type ScoreRing3DFallbackReason = "context-lost" | "unavailable";
/** Why the stage shows the flat ring, or is about to show the 3D one. `null`
 *  once the 3D ring has drawn its first frame. */
export type ScoreRing3DReason = "loading" | "reduced-motion" | "no-webgl" | "flat" | ScoreRing3DFallbackReason;
type PulseMap = Partial<Record<NutrientId, number>> | null | undefined;

interface Spring {
  value: number;
  target: number;
  velocity: number;
}

interface SegmentNode {
  id: NutrientId;
  mesh: Mesh<ExtrudeGeometry, MeshStandardMaterial[]>;
  top: MeshStandardMaterial;
  side: MeshStandardMaterial;
  halo: Sprite | null;
  /** Coverage currently on screen (animates towards `to`). */
  coverage: number;
  from: number;
  to: number;
  pulseStart: number | null;
  /** True for a landing hit (timestamp changed): adds the 1 → 1.25 → 1 glow. */
  flare: boolean;
  lastPulseTs: number | undefined;
  hidden: boolean;
  group: ScoreRingGroup;
}

interface Engine {
  update(segments: MicronutrientSegment[], pulses: PulseMap): void;
  setHiddenSegments(count: number): void;
  dispose(): void;
}

interface EngineHooks {
  /** The first frame has been drawn: the flat ring can cross-fade out. */
  onFrame(): void;
  onContextLost(): void;
}

/* The extrusion is built 1 unit deep and scaled in Z per segment, so a single
 * geometry is shared by all 28 segments. */
const BEVEL_THICKNESS = 0.15;
const GEOMETRY_DEPTH = 1 + 2 * BEVEL_THICKNESS;
const HALO_SIZE = 64;
const HALO_BASE_Z = 1;
const LANDING_FLASH_EMISSIVE = 0.14;
const LANDING_FLASH_BLOOM = 0.55;

/** A soft white radial falloff, tinted per theme through the sprite colour. */
function makeHaloTexture(THREE: ThreeModule): Texture | null {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext("2d");
    if (!ctx || typeof ctx.createRadialGradient !== "function") return null;
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, "rgba(255,255,255,1)");
    gradient.addColorStop(0.35, "rgba(255,255,255,0.45)");
    gradient.addColorStop(0.7, "rgba(255,255,255,0.1)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(canvas);
  } catch {
    return null;
  }
}

/* WebKit can refuse a context for its requested attributes (antialias,
 * powerPreference) when it will still hand out a basic one, so the first
 * failure retries on a fresh canvas with alpha only. The flat ring only takes
 * over when both attempts fail. */
const RENDERER_ATTEMPTS: ReadonlyArray<Record<string, unknown>> = [
  { antialias: true, alpha: true, powerPreference: "high-performance" },
  { alpha: true },
];

function createRenderer(
  THREE: ThreeModule,
  holder: HTMLDivElement,
): { canvas: HTMLCanvasElement; renderer: InstanceType<ThreeModule["WebGLRenderer"]> } {
  let firstError: Error | null = null;
  let lastError: Error | null = null;
  for (const options of RENDERER_ATTEMPTS) {
    const canvas = document.createElement("canvas");
    canvas.className = "score-ring-3d-canvas";
    canvas.setAttribute("aria-hidden", "true");
    holder.appendChild(canvas);
    try {
      const renderer = new THREE.WebGLRenderer({ canvas, ...options });
      if (firstError) {
        console.warn(
          "[score-ring] full WebGL context failed, running with basic attributes:",
          firstError.message,
        );
      }
      return { canvas, renderer };
    } catch (error) {
      canvas.remove();
      lastError = asError(error);
      firstError ??= lastError;
    }
  }
  throw lastError ?? new Error("WebGL renderer unavailable");
}

function createEngine(
  THREE: ThreeModule,
  holder: HTMLDivElement,
  segments: MicronutrientSegment[],
  pulses: PulseMap,
  hooks: EngineHooks,
): Engine {
  const {
    Scene, PerspectiveCamera, Group, Mesh, Shape, ExtrudeGeometry, MeshStandardMaterial,
    SpriteMaterial, Sprite, AmbientLight, DirectionalLight, AdditiveBlending, NormalBlending,
  } = THREE;

  const { canvas, renderer } = createRenderer(THREE, holder);
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const camera = new PerspectiveCamera(SCORE_RING_FOV_DEG, 1, 10, 2000);
  camera.position.set(0, 0, ringCameraDistance(1));
  camera.lookAt(0, 0, 0);

  /* The ring lives in a group tilted back 24° about X; dragging adds ±18° on top. */
  const group = new Group();
  group.rotation.x = -SCORE_RING_TILT_DEG * RAD;
  scene.add(group);

  /* Key light from the top-left, a soft fill from the front, and ambient so the
   * top faces land on their spec colour (three ≥ r155 lights are not scaled by π). */
  const ambient = new AmbientLight(0xffffff, 1.0);
  const key = new DirectionalLight(0xffffff, 1.35);
  key.position.set(-180, 220, 280);
  const fill = new DirectionalLight(0xffffff, 0.55);
  fill.position.set(20, -60, 320);
  scene.add(ambient, key, fill);

  /* One shared geometry: segment 0 spans 12 o'clock → +12.86° clockwise, exactly
   * like the flat ring. Every other segment is only a Z rotation away. */
  const total = SCORE_NUTRIENT_IDS.length;
  const step = (Math.PI * 2) / total;
  const gap = SCORE_RING_GAP_DEG * RAD;
  const arcStart = Math.PI / 2 - step + gap / 2;
  const arcEnd = Math.PI / 2 - gap / 2;
  const shape = new Shape();
  shape.moveTo(SCORE_RING_OUTER_RADIUS * Math.cos(arcStart), SCORE_RING_OUTER_RADIUS * Math.sin(arcStart));
  shape.absarc(0, 0, SCORE_RING_OUTER_RADIUS, arcStart, arcEnd, false);
  shape.lineTo(SCORE_RING_INNER_RADIUS * Math.cos(arcEnd), SCORE_RING_INNER_RADIUS * Math.sin(arcEnd));
  shape.absarc(0, 0, SCORE_RING_INNER_RADIUS, arcEnd, arcStart, true);
  shape.closePath();
  const geometry = new ExtrudeGeometry(shape, {
    depth: 1,
    bevelEnabled: true,
    bevelThickness: BEVEL_THICKNESS,
    bevelSize: SCORE_RING_BEVEL,
    // The wall stays on the 124 / 96 pt outline; only the lid is rounded in.
    bevelOffset: -SCORE_RING_BEVEL,
    bevelSegments: 2,
    curveSegments: 6,
  });
  geometry.translate(0, 0, BEVEL_THICKNESS); // base sits on z = 0

  const haloTexture = makeHaloTexture(THREE);
  const radius = (SCORE_RING_OUTER_RADIUS + SCORE_RING_INNER_RADIUS) / 2;
  const coverageById = new Map<NutrientId, number>();
  segments.forEach((segment) => coverageById.set(segment.id, clamp(segment.coverage, 0, 1)));
  const groupById = new Map<NutrientId, ScoreRingGroup>(segments.map((segment) => [segment.id, segment.group]));

  let dark = prefersDark();
  const nodes: SegmentNode[] = [];
  const nodeById = new Map<NutrientId, SegmentNode>();
  const ownedMaterials: Array<{ dispose(): void }> = [];

  SCORE_NUTRIENT_IDS.forEach((id, index) => {
    const coverage = coverageById.get(id) ?? 0;
    const segGroup = groupById.get(id) ?? "vitamin";
    const top = new MeshStandardMaterial({
      color: segmentTopColor(coverage, dark, segGroup),
      emissive: groupAccent(dark, segGroup),
      emissiveIntensity: segmentEmissive(coverage),
      metalness: 0.05,
      roughness: 0.5,
    });
    const side = new MeshStandardMaterial({
      color: segmentSideColor(coverage, dark, segGroup),
      emissive: segmentSideColor(coverage, dark, segGroup),
      emissiveIntensity: 0.35,
      metalness: 0.05,
      roughness: 0.7,
    });
    const mesh = new Mesh(geometry, [top, side]);
    mesh.rotation.z = -index * step;
    mesh.scale.z = segmentDepth(coverage) / GEOMETRY_DEPTH;
    group.add(mesh);
    ownedMaterials.push(top, side);

    let halo: Sprite | null = null;
    if (haloTexture) {
      const haloMaterial = new SpriteMaterial({
        map: haloTexture,
        color: groupAccent(dark, segGroup),
        transparent: true,
        opacity: 0,
        depthWrite: false,
        // Depth-tested and seated on the base plane: the faces hide the middle of
        // the sprite, so the bloom haloes the segment instead of washing it out.
        depthTest: true,
        blending: dark ? AdditiveBlending : NormalBlending,
      });
      halo = new Sprite(haloMaterial);
      const angle = segmentCenterAngle(index, total);
      halo.position.set(radius * Math.cos(angle), radius * Math.sin(angle), HALO_BASE_Z);
      halo.scale.set(HALO_SIZE, HALO_SIZE, 1);
      halo.renderOrder = 10;
      halo.visible = false;
      group.add(halo);
      ownedMaterials.push(haloMaterial);
    }

    const node: SegmentNode = {
      id, mesh, top, side, halo,
      coverage, from: coverage, to: coverage,
      pulseStart: null, flare: false,
      lastPulseTs: pulses?.[id], hidden: false, group: segGroup,
    };
    nodes.push(node);
    nodeById.set(id, node);
  });

  /** Draw one segment at `coverage`. `emissive` / `bloom` are the resting values
   *  (possibly mid-tween); `flare` is 0..1 and drives the landing glow. */
  function paint(node: SegmentNode, coverage: number, emissive: number, bloom: number, flare: number) {
    node.mesh.visible = !node.hidden;
    if (node.halo) node.halo.visible = !node.hidden && node.halo.material.opacity > 0.003;
    const glow = 1 + (SCORE_RING_GLOW_PEAK - 1) * flare; // 1 → 1.25 → 1
    const accent = groupAccent(dark, node.group);
    const sideHex = segmentSideColor(coverage, dark, node.group);
    const depth = segmentDepth(coverage);
    node.top.color.setHex(segmentTopColor(coverage, dark, node.group));
    node.top.emissive.setHex(accent);
    node.top.emissiveIntensity = emissive * glow + LANDING_FLASH_EMISSIVE * flare;
    node.side.color.setHex(sideHex);
    node.side.emissive.setHex(sideHex);
    node.mesh.scale.z = depth / GEOMETRY_DEPTH;
    if (node.halo) {
      const strength = bloom * glow + LANDING_FLASH_BLOOM * flare;
      node.halo.material.color.setHex(accent);
      node.halo.material.blending = dark ? AdditiveBlending : NormalBlending;
      node.halo.material.opacity = clamp(strength * (dark ? 0.5 : 0.3), 0, 1);
      node.halo.visible = !node.hidden && node.halo.material.opacity > 0.003;
      node.halo.scale.set(HALO_SIZE * glow, HALO_SIZE * glow, 1);
    }
  }

  function settle(node: SegmentNode) {
    node.coverage = node.to;
    node.from = node.to;
    node.pulseStart = null;
    node.flare = false;
    paint(node, node.coverage, segmentEmissive(node.coverage), segmentBloom(node.coverage), 0);
  }

  nodes.forEach(settle);

  const offsetX: Spring = { value: 0, target: 0, velocity: 0 };
  const offsetY: Spring = { value: 0, target: 0, velocity: 0 };
  const limit = SCORE_RING_DRAG_MAX_DEG * RAD;

  let rafId: number | null = null;
  let lastTime = 0;
  let dragging = false;
  let pointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let baseX = 0;
  let baseY = 0;
  let announced = false;
  let disposed = false;

  function integrate(spring: Spring, dt: number): boolean {
    const acceleration = -SCORE_RING_STIFFNESS * (spring.value - spring.target)
      - SCORE_RING_DAMPING * spring.velocity;
    spring.velocity += acceleration * dt;
    spring.value += spring.velocity * dt;
    if (Math.abs(spring.value - spring.target) < 0.0005 && Math.abs(spring.velocity) < 0.005) {
      spring.value = spring.target;
      spring.velocity = 0;
      return false;
    }
    return true;
  }

  function tick(now: number) {
    rafId = null;
    if (disposed) return;
    const dt = lastTime === 0 ? 0 : Math.min(0.032, Math.max(0, (now - lastTime) / 1000));
    lastTime = now;

    const springingX = integrate(offsetX, dt);
    const springingY = integrate(offsetY, dt);
    offsetX.value = clamp(offsetX.value, -limit, limit);
    offsetY.value = clamp(offsetY.value, -limit, limit);
    group.rotation.x = -SCORE_RING_TILT_DEG * RAD + offsetX.value;
    group.rotation.y = offsetY.value;

    let animating = false;
    nodes.forEach((node) => {
      if (node.pulseStart == null) return;
      const t = clamp((now - node.pulseStart) / SCORE_RING_PULSE_MS, 0, 1);
      if (t >= 1) {
        settle(node);
        return;
      }
      animating = true;
      const eased = landingEase(t);
      const coverage = lerp(node.from, node.to, eased);
      paint(
        node,
        coverage,
        lerp(segmentEmissive(node.from), segmentEmissive(node.to), eased),
        lerp(segmentBloom(node.from), segmentBloom(node.to), eased),
        node.flare ? Math.sin(Math.PI * t) : 0,
      );
      node.coverage = coverage;
    });

    renderer.render(scene, camera);
    if (!announced) {
      announced = true;
      hooks.onFrame();
    }
    if (springingX || springingY || animating) {
      rafId = requestAnimationFrame(tick);
    } else {
      lastTime = 0;
    }
  }

  function requestRender() {
    if (disposed) return;
    if (typeof document !== "undefined" && document.hidden) return;
    if (rafId == null) rafId = requestAnimationFrame(tick);
  }

  function renderImmediately() {
    if (disposed || (typeof document !== "undefined" && document.hidden)) return;
    renderer.render(scene, camera);
    if (!announced) {
      announced = true;
      hooks.onFrame();
    }
  }

  function resize() {
    const width = holder.clientWidth || 264;
    const height = holder.clientHeight || 264;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, SCORE_RING_MAX_PIXEL_RATIO));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.position.set(0, 0, ringCameraDistance(camera.aspect));
    camera.updateProjectionMatrix();
    requestRender();
  }

  function applyTheme() {
    dark = prefersDark();
    nodes.forEach((node) => {
      if (node.pulseStart == null) {
        paint(node, node.coverage, segmentEmissive(node.coverage), segmentBloom(node.coverage), 0);
      }
    });
    requestRender();
  }

  const followsInput = ringFollowsInput();
  const onPointerDown = (event: PointerEvent) => {
    dragging = true;
    pointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    baseX = offsetX.value;
    baseY = offsetY.value;
    canvas.classList.add("is-dragging");
    try { canvas.setPointerCapture(event.pointerId); } catch { /* not available everywhere */ }
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!dragging || (pointerId != null && event.pointerId !== pointerId)) return;
    // A slow drag: 0.12° per pixel, clamped to ±18° on each axis.
    const dx = (event.clientX - startX) * 0.12 * RAD;
    const dy = (event.clientY - startY) * 0.12 * RAD;
    offsetX.value = clamp(baseX + dy, -limit, limit);
    offsetY.value = clamp(baseY + dx, -limit, limit);
    offsetX.target = offsetX.value;
    offsetY.target = offsetY.value;
    offsetX.velocity = 0;
    offsetY.velocity = 0;
    requestRender();
  };
  const onPointerUp = (event: PointerEvent) => {
    if (!dragging || (pointerId != null && event.pointerId !== pointerId)) return;
    dragging = false;
    pointerId = null;
    offsetX.target = 0;
    offsetY.target = 0;
    canvas.classList.remove("is-dragging");
    requestRender();
  };
  /* The ring follows the user: while a finger is down anywhere on the page it
   * turns to look at it, and scrolling tips it the way the page moves (scroll
   * down, it looks down; a sideways swipe turns it left or right). Both spring
   * back to rest. */
  let gazeId: number | null = null;
  let visible = true;
  const gazeLimit = limit * 0.8;
  const lookAt = (clientX: number, clientY: number) => {
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const w = Math.max(1, (window.innerWidth || rect.width) / 2);
    const h = Math.max(1, (window.innerHeight || rect.height) / 2);
    offsetY.target = clamp((clientX - cx) / w, -1, 1) * gazeLimit;
    offsetX.target = clamp((clientY - cy) / h, -1, 1) * gazeLimit;
    requestRender();
  };
  const onGazeDown = (event: PointerEvent) => {
    if (dragging || event.target === canvas || !visible) return;
    gazeId = event.pointerId;
    lookAt(event.clientX, event.clientY);
  };
  /* A fine pointer (a mouse) stands in for the finger on the web: wherever it
   * is over the page the ring looks at it, with the same angle limits and the
   * same spring, and it comes back to rest when the pointer leaves the window.
   * A finger still only looks while it is down. */
  const isMouse = (event: PointerEvent) => event.pointerType === "mouse";
  const onGazeMove = (event: PointerEvent) => {
    if (dragging) return;
    if (isMouse(event)) {
      if (visible) lookAt(event.clientX, event.clientY);
      return;
    }
    if (gazeId == null || event.pointerId !== gazeId) return;
    lookAt(event.clientX, event.clientY);
  };
  const onGazeUp = (event: PointerEvent) => {
    // A mouse button release does not end the hover: the ring keeps looking.
    if (isMouse(event)) { gazeId = null; return; }
    if (gazeId == null || event.pointerId !== gazeId) return;
    gazeId = null;
    if (!dragging) {
      offsetX.target = 0;
      offsetY.target = 0;
      requestRender();
    }
  };
  const onMouseAway = (event: MouseEvent) => {
    if (event.relatedTarget != null || dragging) return;
    offsetX.target = 0;
    offsetY.target = 0;
    requestRender();
  };
  const scrollSeen = new WeakMap<object, { top: number; left: number }>();
  const onAnyScroll = (event: Event) => {
    const el = (event.target instanceof Element ? event.target : document.scrollingElement) as Element | null;
    if (!el || dragging) return;
    const now = { top: el.scrollTop, left: el.scrollLeft };
    const was = scrollSeen.get(el);
    scrollSeen.set(el, now);
    if (!was || !visible) return;
    const dy = clamp(now.top - was.top, -60, 60);
    const dx = clamp(now.left - was.left, -60, 60);
    if (dy === 0 && dx === 0) return;
    offsetX.velocity = clamp(offsetX.velocity + dy * SCORE_RING_SCROLL_GAIN, -6, 6);
    offsetY.velocity = clamp(offsetY.velocity + dx * SCORE_RING_SCROLL_GAIN, -6, 6);
    requestRender();
  };
  const seenObserver = typeof IntersectionObserver === "function"
    ? new IntersectionObserver((entries) => { visible = entries.some((entry) => entry.isIntersecting); })
    : null;
  seenObserver?.observe(canvas);

  const onContextLost = (event: Event) => {
    event.preventDefault();
    hooks.onContextLost();
  };
  const onVisibility = () => {
    if (document.hidden) {
      // Backgrounded: stop the loop. Nothing else is running.
      if (rafId != null) cancelAnimationFrame(rafId);
      rafId = null;
      lastTime = 0;
    } else {
      requestRender();
    }
  };

  // The native app keeps the ring still: no gaze, scroll spin or drag tilt, so
  // these input listeners are never added there. Taps are handled by the stage.
  if (followsInput) {
    canvas.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointerdown", onGazeDown, { passive: true });
    window.addEventListener("pointermove", onGazeMove, { passive: true });
    window.addEventListener("pointerup", onGazeUp, { passive: true });
    window.addEventListener("pointercancel", onGazeUp, { passive: true });
    window.addEventListener("scroll", onAnyScroll, { capture: true, passive: true });
    document.documentElement.addEventListener("mouseleave", onMouseAway);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
  }
  canvas.addEventListener("webglcontextlost", onContextLost);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("resize", resize);

  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
  observer?.observe(holder);

  const media = (() => {
    try {
      return typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    } catch { return null; }
  })();
  if (media) {
    if (typeof media.addEventListener === "function") media.addEventListener("change", applyTheme);
    else if (typeof media.addListener === "function") media.addListener(applyTheme);
  }
  const mutations = typeof MutationObserver === "undefined" ? null : new MutationObserver(applyTheme);
  mutations?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  resize();

  return {
    setHiddenSegments(count) {
      const hiddenCount = clamp(Math.floor(Number.isFinite(count) ? count : 0), 0, nodes.length);
      nodes.forEach((node, index) => {
        node.hidden = index < hiddenCount;
        node.mesh.visible = !node.hidden;
        if (node.halo) node.halo.visible = !node.hidden && node.halo.material.opacity > 0.003;
      });
      // The caller can run in the same rAF as a tile animation. Draw now so the
      // hidden geometry is committed before the browser's next paint.
      renderImmediately();
    },
    update(next, nextPulses) {
      const now = performance.now();
      let changed = false;
      next.forEach((segment) => {
        const node = nodeById.get(segment.id);
        if (!node) return;
        const coverage = clamp(segment.coverage, 0, 1);
        const ts = nextPulses?.[segment.id];
        const landed = typeof ts === "number" && ts !== node.lastPulseTs;
        const moved = Math.abs(node.to - coverage) > 0.0001;
        node.lastPulseTs = ts;
        if (!landed && !moved) return;
        // A new timestamp is a landing hit; a coverage change on its own still
        // tweens over the same 260 ms, just without the glow pulse.
        node.from = node.coverage;
        node.to = coverage;
        node.pulseStart = now;
        node.flare = landed;
        changed = true;
      });
      if (changed) requestRender();
    },
    dispose() {
      disposed = true;
      canvas.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerdown", onGazeDown);
      window.removeEventListener("pointermove", onGazeMove);
      window.removeEventListener("pointerup", onGazeUp);
      window.removeEventListener("pointercancel", onGazeUp);
      window.removeEventListener("scroll", onAnyScroll, { capture: true });
      document.documentElement.removeEventListener("mouseleave", onMouseAway);
      seenObserver?.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("resize", resize);
      observer?.disconnect();
      mutations?.disconnect();
      if (media) {
        if (typeof media.removeEventListener === "function") media.removeEventListener("change", applyTheme);
        else if (typeof media.removeListener === "function") media.removeListener(applyTheme);
      }
      if (rafId != null) cancelAnimationFrame(rafId);
      rafId = null;
      ownedMaterials.forEach((material) => material.dispose());
      haloTexture?.dispose();
      geometry.dispose();
      renderer.dispose();
      // Free the GL context right away: iOS only allows a handful at a time.
      renderer.forceContextLoss?.();
      canvas.remove();
    },
  };
}

/* ---- React ---- */

export interface ScoreRing3DProps {
  segments: MicronutrientSegment[];
  /** Timestamp (ms) of the latest landing hit per nutrient, for Ticket 5. A new
   *  value makes that segment rise to its new height and colour with a glow. */
  pulseTimestamps?: Partial<Record<NutrientId, number>> | null;
  /** The first frame is on screen (true), or the ring went away (false). */
  onReady?: (ready: boolean) => void;
  /** WebGL context lost, or three could not start. The caller shows the flat ring. */
  onFallback?: (reason: ScoreRing3DFallbackReason, error?: Error) => void;
}

export interface ScoreRing3DHandle {
  /** Hide the first N segments in visual order, or restore all with 0. */
  setHiddenSegments(count: number): void;
}

/** Mounts the canvas and runs the engine. Render it only while 3D is allowed. */
export const ScoreRing3D = forwardRef<ScoreRing3DHandle, ScoreRing3DProps>(function ScoreRing3D(
  { segments, pulseTimestamps, onReady, onFallback }, ref,
) {
  const holderRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<Engine | null>(null);
  const hiddenSegmentsRef = useRef(0);
  const latest = useRef({ segments, pulseTimestamps, onReady, onFallback });
  latest.current = { segments, pulseTimestamps, onReady, onFallback };
  useImperativeHandle(ref, () => ({
    setHiddenSegments(count: number) {
      hiddenSegmentsRef.current = count;
      engineRef.current?.setHiddenSegments(count);
    },
  }), []);

  useEffect(() => {
    const holder = holderRef.current;
    if (!holder) return undefined;
    let cancelled = false;
    import("three")
      .then((THREE) => {
        if (cancelled) return;
        try {
          engineRef.current = createEngine(
            THREE, holder, latest.current.segments, latest.current.pulseTimestamps,
            {
              onFrame: () => latest.current.onReady?.(true),
              onContextLost: () => latest.current.onFallback?.("context-lost", new Error("webglcontextlost")),
            },
          );
          engineRef.current.setHiddenSegments(hiddenSegmentsRef.current);
        } catch (error) {
          holder.textContent = "";
          latest.current.onFallback?.("unavailable", asError(error));
        }
      })
      .catch((error) => { if (!cancelled) latest.current.onFallback?.("unavailable", asError(error)); });
    return () => {
      cancelled = true;
      engineRef.current?.dispose();
      engineRef.current = null;
      latest.current.onReady?.(false);
    };
  }, []);

  useEffect(() => {
    engineRef.current?.update(segments, pulseTimestamps);
  }, [segments, pulseTimestamps]);

  return <div className="score-ring-3d" data-testid="score-ring-3d" ref={holderRef} aria-hidden="true" />;
});

export interface ScoreRing3DMode {
  /** 3D is allowed and nothing has failed: mount <ScoreRing3D /> and size the stage for it. */
  enabled: boolean;
  /** The 3D canvas has drawn its first frame: cross-fade the flat ring out. */
  ready: boolean;
  /** Why the flat ring is showing (`data-ring-reason`): `loading` while three
   *  and the first frame are on their way, `null` once the 3D ring is live. */
  reason: ScoreRing3DReason | null;
  /** The error text behind a fallback, when there is one. */
  detail?: string;
  onReady: (ready: boolean) => void;
  onFallback: (reason: ScoreRing3DFallbackReason, error?: Error) => void;
}

/** Reduce Motion, no WebGL, or a lost context all land on the flat SVG ring. */
export function useScoreRing3D(): ScoreRing3DMode {
  const reducedMotion = useReducedMotion();
  const [probe] = useState(probeWebGL);
  const [failure, setFailure] = useState<{ reason: ScoreRing3DFallbackReason; message?: string } | null>(null);
  const [ready, setReady] = useState(false);
  const enabled = ring3DEnabled && !reducedMotion && probe.ok && failure == null;
  const reason: ScoreRing3DReason | null = !ring3DEnabled
    ? "flat"
    : reducedMotion
    ? "reduced-motion"
    : !probe.ok
      ? "no-webgl"
      : failure
        ? failure.reason
        : ready ? null : "loading";
  const onFallback = useCallback((why: ScoreRing3DFallbackReason, error?: Error) => {
    setFailure((current) => current ?? { reason: why, message: error?.message });
  }, []);

  // Say why the flat ring is showing. Debug builds of the Capacitor shell
  // (loggingBehavior "debug") print the console to the app's stdout, which
  // `xcrun simctl launch --console` or Xcode shows; it is not in `log stream`.
  const detail = reason === "no-webgl" ? probe.detail : failure?.message;
  useEffect(() => {
    if (reason == null || reason === "loading" || reason === "flat") return;
    console.warn("[score-ring] fallback:", reason, detail);
  }, [reason, detail]);

  // A ring stuck on "loading" never reaches a fallback, so say so after a beat.
  useEffect(() => {
    if (reason !== "loading") return undefined;
    const timer = window.setTimeout(() => {
      console.warn("[score-ring] still loading after 4s, hidden:", typeof document !== "undefined" && document.hidden);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [reason]);

  return { enabled, ready: enabled && ready, reason, detail, onReady: setReady, onFallback };
}
