import { useEffect, useRef, useState, type ReactNode } from "react";
import type { NutrientId } from "../data/nutrients";
import {
  MICRONUTRIENT_RING_SEGMENTS,
  SCORE_NUTRIENT_IDS,
  type MicronutrientSegment,
} from "./diaryNutrientPreviewModel";
import { useReducedMotion } from "./motion/useReducedMotion";

/* The WebGL score ring. Three.js is imported lazily, and only once we know
 * motion is allowed and a real WebGL context can be created. Everything renders
 * on demand: an rAF loop exists only while the ring is being dragged, springing
 * back, or playing a landing pulse. */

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

const DARK_TRACK = 0x25292d;
const DARK_ACCENT = 0x5cc6cc;
const LIGHT_TRACK = 0xeceef0;
const LIGHT_ACCENT = 0x0a6c74;

const RAD = Math.PI / 180;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const lerp = (from: number, to: number, t: number) => from + (to - from) * t;
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const depthFor = (coverage: number) => lerp(SCORE_RING_MIN_DEPTH, SCORE_RING_MAX_DEPTH, clamp(coverage, 0, 1));
const baseEmissive = (coverage: number) => (coverage >= 1 ? 0.25 : 0);

/** The camera distance that makes the ring fit the stage at fov 30°. */
function cameraDistance(): number {
  const viewSpan = 2 * (SCORE_RING_OUTER_RADIUS + 12);
  return (viewSpan / 2) / Math.tan((SCORE_RING_FOV_DEG * RAD) / 2);
}

/** Viewport coordinates of the centre of a segment, including the 24° X-tilt
 *  projection. Ticket 5 uses this to fly landing particles into the right spot.
 *  `stageRect` is the bounding rect of `.mike-score-stage`. */
export function segmentTargetPoint(
  stageRect: DOMRect,
  segmentIndex: number,
  totalSegments: number = MICRONUTRIENT_RING_SEGMENTS,
): { x: number; y: number } {
  const step = (Math.PI * 2) / Math.max(1, totalSegments);
  const angle = Math.PI / 2 - (segmentIndex + 0.5) * step;
  const radius = (SCORE_RING_OUTER_RADIUS + SCORE_RING_INNER_RADIUS) / 2;
  const x = radius * Math.cos(angle);
  const y = radius * Math.sin(angle);
  const tilt = -SCORE_RING_TILT_DEG * RAD;
  const tiltedY = y * Math.cos(tilt);
  const tiltedZ = y * Math.sin(tilt);
  const distance = Math.max(1, cameraDistance() - tiltedZ);
  const halfHeight = distance * Math.tan((SCORE_RING_FOV_DEG * RAD) / 2);
  const scale = stageRect.height / (2 * halfHeight);
  return {
    x: stageRect.left + stageRect.width / 2 + x * scale,
    y: stageRect.top + stageRect.height / 2 - tiltedY * scale,
  };
}

function supportsWebGL(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
    // A truthy stub is not enough: real contexts can create shaders.
    return Boolean(gl && typeof (gl as WebGLRenderingContext).createShader === "function");
  } catch {
    return false;
  }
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

type ThreeModule = typeof import("three");

interface Spring {
  value: number;
  target: number;
  velocity: number;
}

interface SegmentNode {
  id: NutrientId;
  mesh: import("three").Mesh<import("three").ExtrudeGeometry, import("three").MeshStandardMaterial[]>;
  top: import("three").MeshStandardMaterial;
  side: import("three").MeshStandardMaterial;
  glow: import("three").Mesh<import("three").ExtrudeGeometry, import("three").MeshBasicMaterial>;
  coverage: number;
  fromCoverage: number;
  toCoverage: number;
  pulseStart: number | null;
  lastPulseTs: number | undefined;
}

export interface ScoreRing3DProps {
  segments: MicronutrientSegment[];
  /** The flat SVG ring, rendered whenever WebGL is unavailable or lost. */
  fallback: ReactNode;
  /** Timestamp (ms) of the latest landing hit per nutrient, for Ticket 5. */
  pulseTimestamps?: Partial<Record<NutrientId, number>> | null;
  onContextLost?: () => void;
}

interface Engine {
  updateSegments(segments: MicronutrientSegment[], pulses?: Partial<Record<NutrientId, number>> | null): void;
  dispose(): void;
}

function createEngine(
  THREE: ThreeModule,
  holder: HTMLDivElement,
  segments: MicronutrientSegment[],
  pulses: Partial<Record<NutrientId, number>> | null | undefined,
  onLost: () => void,
): Engine {
  const {
    WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, Shape, ExtrudeGeometry,
    CircleGeometry, MeshStandardMaterial, MeshBasicMaterial, AmbientLight,
    DirectionalLight, Color, AdditiveBlending,
  } = THREE;

  const canvas = document.createElement("canvas");
  canvas.className = "score-ring-3d-canvas";
  canvas.setAttribute("aria-hidden", "true");
  holder.appendChild(canvas);

  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const camera = new PerspectiveCamera(SCORE_RING_FOV_DEG, 1, 1, 2000);
  camera.position.set(0, 0, cameraDistance());
  camera.lookAt(0, 0, 0);

  const group = new Group();
  group.rotation.x = -SCORE_RING_TILT_DEG * RAD;
  scene.add(group);

  const ambient = new AmbientLight(0xffffff, 0.55);
  const key = new DirectionalLight(0xffffff, 1.4); // key from top-left
  key.position.set(-180, 220, 280);
  const fill = new DirectionalLight(0xffffff, 0.45); // soft front fill
  fill.position.set(20, -60, 320);
  scene.add(ambient, key, fill);

  // Soft contact shadow: three concentric translucent ellipses under the ring.
  const shadowGeometry = new CircleGeometry(1, 48);
  const shadowLayers: import("three").Mesh<import("three").CircleGeometry, import("three").MeshBasicMaterial>[] = [];
  ([
    [152, 36, 0.06], [118, 27, 0.09], [84, 18, 0.12],
  ] as const).forEach(([w, h, opacity]) => {
    const material = new MeshBasicMaterial({
      color: 0x000000, transparent: true, opacity, depthWrite: false,
    });
    const mesh = new Mesh(shadowGeometry, material);
    mesh.scale.set(w, h, 1);
    mesh.position.set(0, -142, -24);
    mesh.renderOrder = -1;
    scene.add(mesh);
    shadowLayers.push(mesh);
  });

  // One shared geometry, centred at 12 o'clock; each segment is only a Z
  // rotation and a Z scale away from this shape.
  const step = (Math.PI * 2) / Math.max(1, segments.length);
  const gap = SCORE_RING_GAP_DEG * RAD;
  const start = Math.PI / 2 - step / 2 + gap / 2;
  const end = Math.PI / 2 + step / 2 - gap / 2;
  const shape = new Shape();
  shape.moveTo(SCORE_RING_OUTER_RADIUS * Math.cos(start), SCORE_RING_OUTER_RADIUS * Math.sin(start));
  shape.absarc(0, 0, SCORE_RING_OUTER_RADIUS, start, end, false);
  shape.lineTo(SCORE_RING_INNER_RADIUS * Math.cos(end), SCORE_RING_INNER_RADIUS * Math.sin(end));
  shape.absarc(0, 0, SCORE_RING_INNER_RADIUS, end, start, true);
  shape.closePath();
  const geometry = new ExtrudeGeometry(shape, {
    depth: 1,
    bevelEnabled: true,
    bevelThickness: 0.12,
    bevelSize: SCORE_RING_BEVEL,
    bevelSegments: 2,
    curveSegments: 8,
  });

  const nodes: SegmentNode[] = [];
  const ownedMaterials: import("three").Material[] = [];
  let dark = prefersDark();
  let track = new Color(dark ? DARK_TRACK : LIGHT_TRACK);
  let accent = new Color(dark ? DARK_ACCENT : LIGHT_ACCENT);

  const mix = (coverage: number) => track.clone().lerp(accent, clamp(coverage, 0, 1));

  segments.forEach((segment, index) => {
    const coverage = clamp(segment.coverage, 0, 1);
    const face = mix(coverage);
    const top = new MeshStandardMaterial({
      color: face,
      emissive: accent.clone(),
      emissiveIntensity: baseEmissive(coverage),
      metalness: 0.05,
      roughness: 0.5,
    });
    const side = new MeshStandardMaterial({
      color: face.clone().multiplyScalar(0.55), // side walls at ~55% brightness
      emissive: accent.clone(),
      emissiveIntensity: baseEmissive(coverage) * 0.4,
      metalness: 0.05,
      roughness: 0.7,
    });
    const glow = new MeshBasicMaterial({
      color: accent.clone(),
      transparent: true,
      opacity: coverage >= 1 ? 0.06 : 0,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    const mesh = new Mesh(geometry, [top, side]);
    mesh.rotation.z = -index * step;
    mesh.scale.z = depthFor(coverage);
    const glowMesh = new Mesh(geometry, glow);
    glowMesh.rotation.z = mesh.rotation.z;
    glowMesh.scale.set(1.035, 1.035, mesh.scale.z * 0.92);
    glowMesh.position.z = -1;
    group.add(glowMesh, mesh);
    ownedMaterials.push(top, side, glow);
    nodes.push({
      id: segment.id,
      mesh,
      top,
      side,
      glow: glowMesh,
      coverage,
      fromCoverage: coverage,
      toCoverage: coverage,
      pulseStart: null,
      lastPulseTs: pulses?.[segment.id],
    });
  });

  function applyTheme() {
    dark = prefersDark();
    track = new Color(dark ? DARK_TRACK : LIGHT_TRACK);
    accent = new Color(dark ? DARK_ACCENT : LIGHT_ACCENT);
    nodes.forEach((node) => {
      const face = mix(node.coverage);
      node.top.color.copy(face);
      node.side.color.copy(face).multiplyScalar(0.55);
      node.top.emissive.copy(accent);
      node.side.emissive.copy(accent);
      node.glow.material.color.copy(accent);
    });
    shadowLayers.forEach((layer) => { layer.material.opacity = dark ? 0.1 : 0.07; });
    requestRender();
  }

  const offsetX: Spring = { value: 0, target: 0, velocity: 0 };
  const offsetY: Spring = { value: 0, target: 0, velocity: 0 };
  const limit = SCORE_RING_DRAG_MAX_DEG * RAD;

  let rafId: number | null = null;
  let lastTime = 0;
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let baseX = 0;
  let baseY = 0;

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
    const dt = lastTime === 0 ? 0 : Math.min(0.032, (now - lastTime) / 1000);
    lastTime = now;

    const springingX = integrate(offsetX, dt);
    const springingY = integrate(offsetY, dt);
    group.rotation.x = -SCORE_RING_TILT_DEG * RAD + offsetX.value;
    group.rotation.y = offsetY.value;

    let pulsing = false;
    nodes.forEach((node) => {
      if (node.pulseStart == null) return;
      const t = (now - node.pulseStart) / SCORE_RING_PULSE_MS;
      if (t >= 1) {
        node.coverage = node.toCoverage;
        node.pulseStart = null;
        const face = mix(node.coverage);
        node.top.color.copy(face);
        node.side.color.copy(face).multiplyScalar(0.55);
        node.top.emissiveIntensity = baseEmissive(node.coverage);
        node.side.emissiveIntensity = baseEmissive(node.coverage) * 0.4;
        node.mesh.scale.z = depthFor(node.coverage);
        node.glow.scale.z = node.mesh.scale.z * 0.92;
        node.glow.material.opacity = node.coverage >= 1 ? 0.06 : 0;
        return;
      }
      pulsing = true;
      const eased = easeOutCubic(clamp(t, 0, 1));
      node.coverage = lerp(node.fromCoverage, node.toCoverage, eased);
      const glowFactor = 1 + 0.25 * Math.sin(Math.PI * clamp(t, 0, 1)); // 1 → 1.25 → 1
      const face = mix(node.coverage);
      node.top.color.copy(face);
      node.side.color.copy(face).multiplyScalar(0.55);
      node.top.emissiveIntensity = (node.coverage >= 1 ? 0.25 : 0.12) * glowFactor;
      node.side.emissiveIntensity = node.top.emissiveIntensity * 0.4;
      node.mesh.scale.z = depthFor(node.coverage);
      node.glow.scale.z = node.mesh.scale.z * 0.92;
      node.glow.material.opacity = 0.06 * glowFactor;
    });

    renderer.render(scene, camera);
    if (springingX || springingY || pulsing) {
      rafId = requestAnimationFrame(tick);
    } else {
      lastTime = 0;
    }
  }

  function requestRender() {
    if (typeof document !== "undefined" && document.hidden) return;
    if (rafId == null) rafId = requestAnimationFrame(tick);
  }

  function resize() {
    const width = holder.clientWidth || 240;
    const height = holder.clientHeight || 240;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    requestRender();
  }

  const onPointerDown = (event: PointerEvent) => {
    dragging = true;
    startX = event.clientX;
    startY = event.clientY;
    baseX = offsetX.value;
    baseY = offsetY.value;
    canvas.style.cursor = "grabbing";
    try { canvas.setPointerCapture(event.pointerId); } catch { /* not in happy-dom */ }
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!dragging) return;
    const dx = (event.clientX - startX) * 0.12 * RAD;
    const dy = (event.clientY - startY) * 0.12 * RAD;
    offsetX.value = clamp(baseX - dy, -limit, limit);
    offsetY.value = clamp(baseY + dx, -limit, limit);
    offsetX.target = offsetX.value;
    offsetY.target = offsetY.value;
    offsetX.velocity = 0;
    offsetY.velocity = 0;
    requestRender();
  };
  const onPointerUp = () => {
    if (!dragging) return;
    dragging = false;
    offsetX.target = 0;
    offsetY.target = 0;
    canvas.style.cursor = "grab";
    requestRender();
  };
  const onContextLost = (event: Event) => {
    event.preventDefault();
    onLost();
  };
  const onVisibility = () => {
    if (document.hidden) {
      if (rafId != null) cancelAnimationFrame(rafId);
      rafId = null;
      lastTime = 0;
    } else {
      requestRender();
    }
  };

  canvas.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);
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
  const onThemeChange = () => applyTheme();
  if (media) {
    if (typeof media.addEventListener === "function") media.addEventListener("change", onThemeChange);
    else if (typeof media.addListener === "function") media.addListener(onThemeChange);
  }
  const mutations = typeof MutationObserver === "undefined" ? null
    : new MutationObserver(onThemeChange);
  mutations?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  resize();
  applyTheme();
  requestRender();

  return {
    updateSegments(next, nextPulses) {
      let changed = next.length !== nodes.length;
      next.forEach((segment, index) => {
        const node = nodes[index];
        if (!node) return;
        if (node.id !== segment.id) changed = true;
        const coverage = clamp(segment.coverage, 0, 1);
        const ts = nextPulses?.[segment.id];
        if (Math.abs(node.toCoverage - coverage) > 0.0001) {
          node.fromCoverage = node.coverage;
          node.toCoverage = coverage;
          if (typeof ts === "number") {
            node.pulseStart = performance.now();
            node.lastPulseTs = ts;
          }
          changed = true;
        } else if (typeof ts === "number" && ts !== node.lastPulseTs) {
          node.fromCoverage = node.coverage;
          node.toCoverage = coverage;
          node.pulseStart = performance.now();
          node.lastPulseTs = ts;
          changed = true;
        }
      });
      if (changed) requestRender();
    },
    dispose() {
      canvas.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("resize", resize);
      observer?.disconnect();
      mutations?.disconnect();
      if (media) {
        if (typeof media.removeEventListener === "function") media.removeEventListener("change", onThemeChange);
        else if (typeof media.removeListener === "function") media.removeListener(onThemeChange);
      }
      if (rafId != null) cancelAnimationFrame(rafId);
      rafId = null;
      ownedMaterials.forEach((material) => material.dispose());
      shadowGeometry.dispose();
      geometry.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}

export function ScoreRing3D({ segments, fallback, pulseTimestamps, onContextLost }: ScoreRing3DProps) {
  const holderRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<Engine | null>(null);
  const segmentsRef = useRef(segments);
  const pulsesRef = useRef(pulseTimestamps);
  const lostRef = useRef(onContextLost);
  segmentsRef.current = segments;
  pulsesRef.current = pulseTimestamps;
  lostRef.current = onContextLost;

  const reducedMotion = useReducedMotion();
  const [webgl] = useState(supportsWebGL);
  const [failed, setFailed] = useState(false);
  const enabled = !reducedMotion && webgl && !failed;

  useEffect(() => {
    if (!enabled || !holderRef.current) return;
    let cancelled = false;
    import("three")
      .then((THREE) => {
        if (cancelled || !holderRef.current) return;
        try {
          engineRef.current = createEngine(
            THREE, holderRef.current, segmentsRef.current, pulsesRef.current,
            () => { setFailed(true); lostRef.current?.(); },
          );
        } catch {
          setFailed(true);
        }
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => {
      cancelled = true;
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [enabled]);

  useEffect(() => {
    engineRef.current?.updateSegments(segments, pulseTimestamps);
  }, [segments, pulseTimestamps]);

  if (!enabled) return <>{fallback}</>;

  return (
    <div className="score-ring-3d" data-testid="score-ring-3d" ref={holderRef} aria-hidden="true" />
  );
}
