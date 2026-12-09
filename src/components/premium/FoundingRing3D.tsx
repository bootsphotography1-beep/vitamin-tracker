import { useEffect, useRef, useState } from "react";
import type { ExtrudeGeometry, Mesh, MeshStandardMaterial } from "three";
import { haptic } from "../../lib/haptics";
import { mixHex, probeWebGL } from "../ScoreRing3D";
import { useReducedMotion } from "../motion/useReducedMotion";
import { SegmentedRing } from "./SegmentedRing";
import {
  FOUNDING_RING_BEVEL,
  FOUNDING_RING_BURST_MS,
  FOUNDING_RING_DEPTH,
  FOUNDING_RING_FALLBACK_BURST_MS,
  FOUNDING_RING_FALLBACK_FILL_MS,
  FOUNDING_RING_FALLBACK_MAX_PX,
  FOUNDING_RING_FLY_MS,
  FOUNDING_RING_FOV_DEG,
  FOUNDING_RING_GAP_DEG,
  FOUNDING_RING_GREEN,
  FOUNDING_RING_IDLE_SPIN,
  FOUNDING_RING_INNER,
  FOUNDING_RING_LAND_PULSE_MS,
  FOUNDING_RING_MAX_PIXEL_RATIO,
  FOUNDING_RING_OUTER,
  FOUNDING_RING_SEGMENTS,
  FOUNDING_RING_STAGGER_MS,
  FOUNDING_RING_SUCCESS_DELAY_MS,
  FOUNDING_RING_TEAL,
  FOUNDING_RING_TILT_DEG,
  computeFoundingCamera,
  evaluateFoundingBurst,
  evaluateFoundingFly,
  foundingBurstVectors,
  foundingFlySeeds,
  foundingRingLastLandMs,
  foundingRingSuccessAtMs,
  type FoundingBurstBase,
  type FoundingBurstFrame,
  type FoundingBurstVector,
  type FoundingFlyFrame,
  type FoundingFlySeed,
  type FoundingRingFreezeSpec,
} from "./foundingRingModel";

/* The founding-member ring (round 12, AC5–AC9).
 *
 * three is imported lazily, and only once motion is allowed and a real WebGL
 * context exists — the same contract as ScoreRing3D. The canvas is full-screen
 * behind the copy and passes pointer events through. Everything renders on
 * demand: the rAF loop runs for the fly-in, the idle turn and the burst only.
 * `freeze` renders a single deterministic frame for tests/screenshots. */

type ThreeModule = typeof import("three");

export interface FoundingRing3DProps {
  /** Whether the claimed screen is open/mounted. */
  active: boolean;
  /** When true, runs the burst animation (650ms in 3D, 300ms in 2D fallback). */
  bursting: boolean;
  /** Called 60ms after the 28th tile lands (in 3D), or immediately/after fill in fallback, to trigger glow/copy/CTA reveal. */
  onLanded?: () => void;
  /** Called when burst finishes (650ms in 3D, 300ms in 2D fallback). */
  onBurstComplete?: () => void;
  /** Called whenever fallback state (2D SegmentedRing instead of 3D WebGL) changes. */
  onFallbackChange?: (isFallback: boolean) => void;
  /** Optional frozen-time hook for deterministic tests/screenshots. */
  freeze?: FoundingRingFreezeSpec | null;
  /** Optional custom Three loader for unit tests. */
  loadThree?: () => Promise<typeof import("three")>;
  /** Optional WebGL support check override for unit tests. */
  probeWebGLFn?: () => { ok: boolean; detail?: string };
  className?: string;
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(typeof error === "string" ? error : "unknown error");
}

function now(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

/* WebKit sometimes refuses the full attribute set but still hands out a basic
 * context, so a failure retries once with alpha only. */
function createRenderer(THREE: ThreeModule, holder: HTMLDivElement) {
  let lastError: Error | null = null;
  for (const antialias of [true, false]) {
    const canvas = document.createElement("canvas");
    canvas.className = "founding-ring-3d-canvas";
    canvas.setAttribute("aria-hidden", "true");
    // Full-screen: the drawing buffer is sized by the renderer, the element
    // stretches to its holder.
    canvas.style.position = "absolute";
    canvas.style.inset = "0";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    canvas.style.pointerEvents = "none";
    holder.appendChild(canvas);
    try {
      const renderer = new THREE.WebGLRenderer({ canvas, antialias, alpha: true });
      return { canvas, renderer };
    } catch (error) {
      canvas.remove();
      lastError = asError(error);
    }
  }
  throw lastError ?? new Error("WebGL renderer unavailable");
}

interface EngineHooks {
  onLanded(): void;
  onBurstComplete(): void;
  onContextLost(): void;
}

interface Engine {
  /** Starts the burst from each tile's current position and rotation. */
  burst(): void;
  dispose(): void;
}

function createEngine(
  THREE: ThreeModule,
  holder: HTMLDivElement,
  freeze: FoundingRingFreezeSpec | null,
  hooks: EngineHooks,
): Engine {
  const {
    Scene, PerspectiveCamera, Group, Mesh, Shape, ExtrudeGeometry, MeshStandardMaterial,
    AmbientLight, DirectionalLight,
  } = THREE;

  const { canvas, renderer } = createRenderer(THREE, holder);
  const boneAccent = document.documentElement.dataset.skin === "bone-mono"
    ? getComputedStyle(holder).getPropertyValue("--mike-accent").trim()
    : "";
  renderer.setPixelRatio(Math.min(FOUNDING_RING_MAX_PIXEL_RATIO, window.devicePixelRatio || 1));
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const camera = new PerspectiveCamera(FOUNDING_RING_FOV_DEG, 1, 10, 6000);

  /* Camera looks straight down -Z; the Y offset places the ring 30.5% down the
   * viewport rather than centring it. */
  let view = computeFoundingCamera(
    holder.clientWidth || window.innerWidth || 393,
    holder.clientHeight || window.innerHeight || 852,
  );
  camera.aspect = view.aspect;
  camera.position.set(0, view.cameraY, view.distance);
  camera.updateProjectionMatrix();

  scene.add(new AmbientLight(0xffffff, 0.55));
  const key = new DirectionalLight(0xffffff, 1.4);
  key.position.set(-180, 260, 420);
  const rim = new DirectionalLight(boneAccent || FOUNDING_RING_GREEN, 0.6);
  rim.position.set(260, -200, 120);
  scene.add(key, rim);

  const ringGroup = new Group();
  ringGroup.rotation.x = -FOUNDING_RING_TILT_DEG * (Math.PI / 180);
  scene.add(ringGroup);

  const seeds: FoundingFlySeed[] = foundingFlySeeds(view.cameraY);
  const tiles: Array<{
    mesh: Mesh<ExtrudeGeometry, MeshStandardMaterial>;
    material: MeshStandardMaterial;
    seed: FoundingFlySeed;
  }> = [];

  seeds.forEach((seed, index) => {
    const arcStart = Math.PI / 2 - (index / FOUNDING_RING_SEGMENTS) * Math.PI * 2 - (FOUNDING_RING_GAP_DEG * Math.PI) / 360;
    const arcEnd = Math.PI / 2 - ((index + 1) / FOUNDING_RING_SEGMENTS) * Math.PI * 2 + (FOUNDING_RING_GAP_DEG * Math.PI) / 360;
    const shape = new Shape();
    shape.absarc(0, 0, FOUNDING_RING_OUTER, arcStart, arcEnd, true);
    shape.absarc(0, 0, FOUNDING_RING_INNER, arcEnd, arcStart, false);
    const geometry = new ExtrudeGeometry(shape, {
      depth: FOUNDING_RING_DEPTH,
      bevelEnabled: true,
      bevelThickness: FOUNDING_RING_BEVEL,
      bevelSize: FOUNDING_RING_BEVEL,
      bevelSegments: 2,
      curveSegments: 6,
    });
    geometry.translate(0, 0, -FOUNDING_RING_DEPTH / 2);
    // The pivot is the tile's own centre, so a tumbler spins in place.
    geometry.translate(-seed.home.x, -seed.home.y, 0);

    const colour = boneAccent || mixHex(FOUNDING_RING_TEAL, FOUNDING_RING_GREEN, index / (FOUNDING_RING_SEGMENTS - 1));
    const material = new MeshStandardMaterial({
      color: colour,
      roughness: 0.42,
      metalness: 0.12,
      emissive: colour,
      emissiveIntensity: 0,
    });
    // The local three typings keep `transparent` on Material itself.
    material.transparent = true;
    material.opacity = 0;
    const mesh = new Mesh(geometry, material);
    mesh.position.set(seed.home.x, seed.home.y, seed.home.z);
    ringGroup.add(mesh);
    tiles.push({ mesh, material, seed });
  });

  let disposed = false;
  let rafId: number | null = null;
  let mode: "fly" | "settled" | "burst" | "done" = "fly";
  let flyStart = now();
  let burstStart = 0;
  let successTimer: number | null = null;
  let silentLandings = false;
  const landedFlags = tiles.map(() => false);
  let burstBases: FoundingBurstBase[] = [];
  let burstVectors: FoundingBurstVector[] = [];
  const frozen = freeze != null;

  function applyFly(frame: FoundingFlyFrame) {
    frame.tiles.forEach((tile) => {
      const node = tiles[tile.index];
      if (!node) return;
      node.mesh.position.set(tile.position.x, tile.position.y, tile.position.z);
      node.mesh.rotation.set(tile.rotation.x, tile.rotation.y, tile.rotation.z);
      node.mesh.scale.set(tile.scale, tile.scale, tile.scale);
      node.material.opacity = tile.opacity;
      node.material.emissiveIntensity = tile.emissive;
    });
    ringGroup.rotation.z = -frame.spin;
  }

  function applyBurst(frame: FoundingBurstFrame) {
    frame.tiles.forEach((tile) => {
      const node = tiles[tile.index];
      if (!node) return;
      node.mesh.position.set(tile.position.x, tile.position.y, tile.position.z);
      node.mesh.rotation.set(tile.rotation.x, tile.rotation.y, tile.rotation.z);
      node.mesh.scale.set(1, 1, 1);
      node.material.opacity = tile.opacity;
      node.material.emissiveIntensity = tile.emissive;
    });
  }

  function tick(frameTime: number) {
    rafId = null;
    if (disposed) return;
    // Backgrounded: stop the loop; visibilitychange restarts it.
    if (typeof document !== "undefined" && document.hidden) return;
    if (mode === "fly" || mode === "settled") {
      const frame = evaluateFoundingFly(frameTime - flyStart, seeds);
      applyFly(frame);
      const silent = silentLandings;
      silentLandings = false;
      frame.tiles.forEach((tile) => {
        if (tile.landed && !landedFlags[tile.index]) {
          landedFlags[tile.index] = true;
          // One light haptic per landing. This is deliberately not routed
          // through the global tap dedupe (`markHapticFired`).
          if (!silent) haptic("light");
        }
      });
      if (mode === "fly" && frame.allLanded) {
        mode = "settled";
        successTimer = window.setTimeout(() => {
          successTimer = null;
          if (disposed) return;
          if (!silent) haptic("success");
          hooks.onLanded();
        }, FOUNDING_RING_SUCCESS_DELAY_MS);
      }
    } else if (mode === "burst") {
      const frame = evaluateFoundingBurst(frameTime - burstStart, burstBases, burstVectors);
      applyBurst(frame);
      if (frame.progress >= 1) {
        mode = "done";
        hooks.onBurstComplete();
      }
    }
    renderer.render(scene, camera);
    if (mode !== "done") rafId = requestAnimationFrame(tick);
  }

  function startBurst() {
    if (disposed || frozen || mode === "burst" || mode === "done") return;
    if (successTimer != null) {
      window.clearTimeout(successTimer);
      successTimer = null;
    }
    mode = "burst";
    burstStart = now();
    // Capture where each tile is right now, so a burst that interrupts the
    // fly-in starts cleanly instead of snapping to an end state.
    burstBases = tiles.map(({ mesh, material }) => ({
      position: { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z },
      rotation: { x: mesh.rotation.x, y: mesh.rotation.y, z: mesh.rotation.z },
      opacity: material.opacity,
    }));
    burstVectors = foundingBurstVectors(seeds.map((seed) => seed.mid));
    if (rafId == null) rafId = requestAnimationFrame(tick);
  }

  function resize() {
    view = computeFoundingCamera(
      holder.clientWidth || window.innerWidth || 393,
      holder.clientHeight || window.innerHeight || 852,
    );
    renderer.setPixelRatio(Math.min(FOUNDING_RING_MAX_PIXEL_RATIO, window.devicePixelRatio || 1));
    renderer.setSize(view.width, view.height, false);
    camera.aspect = view.aspect;
    camera.position.set(0, view.cameraY, view.distance);
    camera.updateProjectionMatrix();
  }

  const onVisibility = () => {
    if (document.hidden) {
      if (rafId != null) cancelAnimationFrame(rafId);
      rafId = null;
    } else if (!frozen && mode !== "done" && rafId == null) {
      // Returning after a gap: land the tiles that landed while hidden without
      // a burst of haptics.
      silentLandings = true;
      rafId = requestAnimationFrame(tick);
    }
  };

  const onContextLost = (event: Event) => {
    event.preventDefault();
    if (disposed) return;
    hooks.onContextLost();
  };

  canvas.addEventListener("webglcontextlost", onContextLost);
  window.addEventListener("resize", resize);
  if (!frozen) document.addEventListener("visibilitychange", onVisibility);

  resize();

  if (freeze) {
    // One frame, no loop and no haptics: the frozen pose for a test or shot.
    if (freeze.phase === "fly") {
      const frame = evaluateFoundingFly(freeze.elapsedMs, seeds);
      applyFly(frame);
      if (freeze.elapsedMs >= foundingRingSuccessAtMs(seeds.length)) hooks.onLanded();
    } else {
      // Frozen burst starts from the landed ring: every tile at home, opaque.
      const bases: FoundingBurstBase[] = seeds.map((seed) => ({
        position: { ...seed.home },
        rotation: { x: 0, y: 0, z: 0 },
        opacity: 1,
      }));
      const vectors = foundingBurstVectors(seeds.map((seed) => seed.mid));
      applyBurst(evaluateFoundingBurst(freeze.elapsedMs, bases, vectors));
    }
    renderer.render(scene, camera);
  } else {
    flyStart = now();
    mode = "fly";
    rafId = requestAnimationFrame(tick);
  }

  return {
    burst: startBurst,
    dispose() {
      if (disposed) return;
      disposed = true;
      canvas.removeEventListener("webglcontextlost", onContextLost);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVisibility);
      if (rafId != null) cancelAnimationFrame(rafId);
      rafId = null;
      if (successTimer != null) window.clearTimeout(successTimer);
      successTimer = null;
      tiles.forEach(({ mesh, material }) => {
        mesh.geometry.dispose();
        material.dispose();
      });
      renderer.dispose();
      renderer.forceContextLoss?.();
      canvas.remove();
    },
  };
}

/* ---- React ---- */

export function FoundingRing3D({
  active,
  bursting,
  onLanded,
  onBurstComplete,
  onFallbackChange,
  freeze = null,
  loadThree,
  probeWebGLFn,
  className,
}: FoundingRing3DProps) {
  const reducedMotion = useReducedMotion();
  const [webglOk] = useState(() => (probeWebGLFn ? probeWebGLFn().ok : probeWebGL().ok));
  const [failed, setFailed] = useState(false);
  const [engineReady, setEngineReady] = useState(0);
  const holderRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<Engine | null>(null);
  const loaderRef = useRef(loadThree);
  loaderRef.current = loadThree;
  const burstFiredRef = useRef(false);
  const landedFiredRef = useRef(false);
  const latest = useRef({ onLanded, onBurstComplete, onFallbackChange });
  latest.current = { onLanded, onBurstComplete, onFallbackChange };

  const can3D = active && webglOk && !failed && (freeze !== null || !reducedMotion);
  const isFallback = active && !can3D;
  const frozen = freeze !== null;
  const freezeKey = freeze ? `${freeze.phase}:${freeze.elapsedMs}` : "none";
  const frozenLanded = freeze?.phase === "fly" && freeze.elapsedMs >= foundingRingSuccessAtMs();
  const showBursting = isFallback && bursting;

  /* Report the fallback state whenever it changes. */
  useEffect(() => {
    if (!active) return;
    latest.current.onFallbackChange?.(isFallback);
  }, [active, isFallback]);

  /* Reset the one-shot guards when the screen closes, so a replay starts clean. */
  useEffect(() => {
    if (active) return;
    burstFiredRef.current = false;
    landedFiredRef.current = false;
  }, [active]);

  /* Build the WebGL engine only while 3D is allowed. */
  useEffect(() => {
    if (!can3D) return undefined;
    const holder = holderRef.current;
    if (!holder) return undefined;
    let cancelled = false;
    let engine: Engine | null = null;
    const loader = loaderRef.current ?? (() => import("three"));
    loader()
      .then((THREE) => {
        if (cancelled) return;
        try {
          engine = createEngine(THREE, holder, freeze, {
            onLanded: () => latest.current.onLanded?.(),
            onBurstComplete: () => latest.current.onBurstComplete?.(),
            onContextLost: () => {
              engine?.dispose();
              engine = null;
              engineRef.current = null;
              setFailed(true);
            },
          });
          engineRef.current = engine;
          setEngineReady((count) => count + 1);
        } catch {
          holder.textContent = "";
          setFailed(true);
        }
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      const current = engine;
      current?.dispose();
      engine = null;
      if (engineRef.current === current) engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [can3D, freezeKey]);

  /* Burst: one medium haptic, then the engine flies each tile out. */
  useEffect(() => {
    if (!bursting) {
      burstFiredRef.current = false;
      return;
    }
    if (!active || !can3D || frozen || burstFiredRef.current) return;
    const engine = engineRef.current;
    if (!engine) return;
    burstFiredRef.current = true;
    haptic("medium");
    engine.burst();
  }, [bursting, active, can3D, frozen, engineReady]);

  /* 2D fallback: the reveal fires after the 28-segment fill, or at once when
   * motion is reduced (and the haptic stays silent there). */
  useEffect(() => {
    if (!isFallback || !active) return undefined;
    if (landedFiredRef.current) return undefined;
    if (reducedMotion || frozenLanded) {
      landedFiredRef.current = true;
      latest.current.onLanded?.();
      return undefined;
    }
    const timer = window.setTimeout(() => {
      landedFiredRef.current = true;
      haptic("success");
      latest.current.onLanded?.();
    }, FOUNDING_RING_FALLBACK_FILL_MS + FOUNDING_RING_SUCCESS_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [isFallback, active, reducedMotion, frozenLanded]);

  /* 2D fallback burst: a 300 ms crossfade, then tell the parent. */
  useEffect(() => {
    if (!isFallback || !bursting) return undefined;
    const timer = window.setTimeout(() => {
      latest.current.onBurstComplete?.();
    }, FOUNDING_RING_FALLBACK_BURST_MS);
    return () => window.clearTimeout(timer);
  }, [isFallback, bursting]);

  /* The 2D ring's diameter: min(60vw, 236px), kept in sync with the viewport. */
  const [fallbackSize, setFallbackSize] = useState(() => {
    const width = typeof window === "undefined" ? 393 : window.innerWidth || 393;
    return Math.max(1, Math.min(width * 0.6, FOUNDING_RING_FALLBACK_MAX_PX));
  });
  useEffect(() => {
    if (!isFallback) return undefined;
    const onResize = () => {
      const width = window.innerWidth || 393;
      setFallbackSize(Math.max(1, Math.min(width * 0.6, FOUNDING_RING_FALLBACK_MAX_PX)));
    };
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [isFallback]);

  if (!active) return null;

  const rootStyle = {
    position: "absolute" as const,
    inset: 0,
    // Above the background, below the copy, and it never eats a tap.
    zIndex: 1,
    pointerEvents: "none" as const,
  };

  return (
    <div className={`founding-ring ${className ?? ""}`.trim()} data-testid="founding-ring" style={rootStyle}>
      {can3D ? (
        <div
          ref={holderRef}
          className="founding-ring-3d"
          data-testid="founding-ring-3d"
          aria-hidden="true"
          style={rootStyle}
        />
      ) : (
        <div
          className="founding-ring-fallback"
          data-testid="founding-ring-fallback"
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: "30.5%",
            transform: "translateY(-50%)",
            display: "flex",
            justifyContent: "center",
            pointerEvents: "none",
            opacity: showBursting ? 0 : 1,
            transition: showBursting ? `opacity ${FOUNDING_RING_FALLBACK_BURST_MS}ms ease` : undefined,
          }}
        >
          <SegmentedRing
            size={fallbackSize}
            radius={fallbackSize * 0.445}
            strokeWidth={fallbackSize * 0.11}
            segments={FOUNDING_RING_SEGMENTS}
            gapDeg={FOUNDING_RING_GAP_DEG}
            animateFill={!reducedMotion}
            durationMs={FOUNDING_RING_FALLBACK_FILL_MS}
          />
        </div>
      )}
    </div>
  );
}

export default FoundingRing3D;

/* Keep the model's spec values referenced from the component's public surface
 * so a future ticket can import them from either module. */
export {
  FOUNDING_RING_BURST_MS,
  FOUNDING_RING_FALLBACK_BURST_MS,
  FOUNDING_RING_FLY_MS,
  FOUNDING_RING_IDLE_SPIN,
  FOUNDING_RING_LAND_PULSE_MS,
  FOUNDING_RING_SEGMENTS,
  FOUNDING_RING_STAGGER_MS,
  FOUNDING_RING_SUCCESS_DELAY_MS,
  foundingRingLastLandMs,
  foundingRingSuccessAtMs,
};
