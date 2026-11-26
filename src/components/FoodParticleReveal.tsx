import { useCallback, useEffect, useRef, useState } from "react";
import { useReducedMotion } from "./motion/useReducedMotion";
import { FieldIcon } from "./ui/FieldIcon";
import "../styles/mike-food-particles.css";

export interface SubjectBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FoodParticleRevealProps {
  /** Full captured meal photo URL (data URL or blob URL). */
  photoUrl: string;
  /** On-device Apple Vision transparent PNG cutout of the isolated food subject. */
  cutoutUrl?: string | null;
  /** Matte backdrop color sampled from the background scene (hex `#rrggbb`). */
  backdropColor?: string | null;
  /** Optional normalized (0..1) subject bounding box for web/saliency fallback. */
  subjectBounds?: SubjectBounds | null;
  /** True while Apple Vision is still classifying/segmenting. */
  analyzing?: boolean;
  /** Recognized food name once identified. */
  matchedName?: string | null;
  /** Retake photo action. */
  onRetake: () => void;
}

type RevealPhase = "finding" | "dispersing" | "settled";

interface ParticleField {
  width: number;
  height: number;
  count: number;
  bgR: number;
  bgG: number;
  bgB: number;
  bgPacked: number;
  origBg: Uint32Array;
  isFg: Uint8Array;
  // Flat typed particle arrays (zero per-frame allocations)
  px: Float32Array;
  py: Float32Array;
  vx: Float32Array;
  vy: Float32Array;
  swirl: Float32Array;
  delay: Float32Array;
  life: Float32Array;
  pr: Uint8Array;
  pg: Uint8Array;
  pb: Uint8Array;
}

const CANVAS_W = 420;
const CANVAS_H = 315;
const FINDING_HOLD_MS = 260;
const DISPERSION_DURATION_MS = 1650;

function hexToRgb(hex?: string | null): [number, number, number] | null {
  if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return null;
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

function packRgba(r: number, g: number, b: number, a = 255): number {
  return ((a & 255) << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255);
}

/** Draw an image into a target box with `object-fit: cover` math so the
 *  background canvas and the full-res foreground cutout align pixel-for-pixel. */
function drawCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  targetW: number,
  targetH: number,
) {
  const iw = img.naturalWidth || targetW;
  const ih = img.naturalHeight || targetH;
  const scale = Math.max(targetW / iw, targetH / ih);
  const sw = targetW / scale;
  const sh = targetH / scale;
  const sx = (iw - sw) * 0.5;
  const sy = (ih - sh) * 0.5;
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Build a deterministic soft-feathered foreground cutout on web / older iOS
 *  when Apple Vision neural masks aren't present, so the particle dispersion
 *  still isolates the centered food cleanly. */
function buildFallbackCutout(
  photo: HTMLImageElement,
  bounds?: SubjectBounds | null,
): { cutoutDataUrl: string | null; maskAlpha: Uint8Array } {
  const maskAlpha = new Uint8Array(CANVAS_W * CANVAS_H);
  const cx = bounds ? (bounds.x + bounds.width * 0.5) * CANVAS_W : CANVAS_W * 0.5;
  const cy = bounds ? (bounds.y + bounds.height * 0.5) * CANVAS_H : CANVAS_H * 0.5;
  const rx = bounds ? Math.max(CANVAS_W * 0.22, bounds.width * CANVAS_W * 0.48) : CANVAS_W * 0.30;
  const ry = bounds ? Math.max(CANVAS_H * 0.26, bounds.height * CANVAS_H * 0.48) : CANVAS_H * 0.36;

  for (let y = 0; y < CANVAS_H; y++) {
    const dy = (y - cy) / ry;
    const dy2 = dy * dy;
    const row = y * CANVAS_W;
    for (let x = 0; x < CANVAS_W; x++) {
      const dx = (x - cx) / rx;
      const dist = Math.sqrt(dx * dx + dy2);
      if (dist <= 0.86) {
        maskAlpha[row + x] = 255;
      } else if (dist < 1.04) {
        const t = 1 - (dist - 0.86) / 0.18;
        maskAlpha[row + x] = Math.round(t * t * (3 - 2 * t) * 255);
      }
    }
  }

  try {
    const off = document.createElement("canvas");
    off.width = CANVAS_W * 2;
    off.height = CANVAS_H * 2;
    const ctx = off.getContext("2d");
    if (!ctx) return { cutoutDataUrl: null, maskAlpha };
    drawCover(ctx, photo, off.width, off.height);

    const maskCanvas = document.createElement("canvas");
    maskCanvas.width = CANVAS_W;
    maskCanvas.height = CANVAS_H;
    const mctx = maskCanvas.getContext("2d");
    if (!mctx) return { cutoutDataUrl: null, maskAlpha };
    const mImg = mctx.createImageData(CANVAS_W, CANVAS_H);
    for (let i = 0; i < maskAlpha.length; i++) {
      const p = i * 4;
      mImg.data[p] = 255;
      mImg.data[p + 1] = 255;
      mImg.data[p + 2] = 255;
      mImg.data[p + 3] = maskAlpha[i];
    }
    mctx.putImageData(mImg, 0, 0);

    ctx.globalCompositeOperation = "destination-in";
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(maskCanvas, 0, 0, off.width, off.height);
    return { cutoutDataUrl: off.toDataURL("image/png"), maskAlpha };
  } catch {
    return { cutoutDataUrl: null, maskAlpha };
  }
}

/** Build the pre-allocated particle field from the captured photo and its
 *  foreground subject mask. Runs once per photo (~3–5 ms). */
function buildParticleField(
  photo: HTMLImageElement,
  cutout: HTMLImageElement | null,
  fallbackMask: Uint8Array | null,
  preferredBackdropHex?: string | null,
): ParticleField | null {
  const work = document.createElement("canvas");
  work.width = CANVAS_W;
  work.height = CANVAS_H;
  const ctx = work.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  drawCover(ctx, photo, CANVAS_W, CANVAS_H);
  const photoData = ctx.getImageData(0, 0, CANVAS_W, CANVAS_H).data;

  const isFg = new Uint8Array(CANVAS_W * CANVAS_H);
  let fgCount = 0;
  let fgSumX = 0;
  let fgSumY = 0;

  if (cutout) {
    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
    drawCover(ctx, cutout, CANVAS_W, CANVAS_H);
    const maskData = ctx.getImageData(0, 0, CANVAS_W, CANVAS_H).data;
    for (let i = 0; i < isFg.length; i++) {
      if (maskData[i * 4 + 3] >= 96) {
        isFg[i] = 1;
        fgCount++;
        fgSumX += i % CANVAS_W;
        fgSumY += (i / CANVAS_W) | 0;
      }
    }
  } else if (fallbackMask) {
    for (let i = 0; i < isFg.length; i++) {
      if (fallbackMask[i] >= 120) {
        isFg[i] = 1;
        fgCount++;
        fgSumX += i % CANVAS_W;
        fgSumY += (i / CANVAS_W) | 0;
      }
    }
  }

  const cx = fgCount > 0 ? fgSumX / fgCount : CANVAS_W * 0.5;
  const cy = fgCount > 0 ? fgSumY / fgCount : CANVAS_H * 0.5;

  // Sample matte backdrop color from background pixels (calm warm/neutral tone
  // matching the scene, just like the smooth table-tone finish in the demo).
  let bgR = 72;
  let bgG = 62;
  let bgB = 54;
  const explicit = hexToRgb(preferredBackdropHex);
  if (explicit) {
    [bgR, bgG, bgB] = explicit;
  } else {
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let sc = 0;
    for (let y = 0; y < CANVAS_H; y += 2) {
      const row = y * CANVAS_W;
      for (let x = 0; x < CANVAS_W; x += 2) {
        if (isFg[row + x]) continue;
        const p = (row + x) * 4;
        sr += photoData[p];
        sg += photoData[p + 1];
        sb += photoData[p + 2];
        sc++;
      }
    }
    if (sc > 20) {
      // Gently deepen & calm the sampled background average so the food pops.
      bgR = Math.round((sr / sc) * 0.84);
      bgG = Math.round((sg / sc) * 0.84);
      bgB = Math.round((sb / sc) * 0.84);
    }
  }

  const origBg = new Uint32Array(CANVAS_W * CANVAS_H);
  for (let i = 0; i < origBg.length; i++) {
    const p = i * 4;
    origBg[i] = packRgba(photoData[p], photoData[p + 1], photoData[p + 2], 255);
  }

  // Approximate distance from foreground silhouette edge via fast 2-pass
  // chamfer distance transform so the dispersion wave blooms smoothly outward
  // from the exact food boundary.
  const distField = new Float32Array(CANVAS_W * CANVAS_H);
  const INF = 1e5;
  for (let i = 0; i < isFg.length; i++) {
    distField[i] = isFg[i] ? 0 : INF;
  }
  for (let y = 0; y < CANVAS_H; y++) {
    const row = y * CANVAS_W;
    for (let x = 0; x < CANVAS_W; x++) {
      const idx = row + x;
      let d = distField[idx];
      if (d === 0) continue;
      if (x > 0) d = Math.min(d, distField[idx - 1] + 1);
      if (y > 0) d = Math.min(d, distField[idx - CANVAS_W] + 1);
      if (x > 0 && y > 0) d = Math.min(d, distField[idx - CANVAS_W - 1] + 1.414);
      if (x + 1 < CANVAS_W && y > 0) d = Math.min(d, distField[idx - CANVAS_W + 1] + 1.414);
      distField[idx] = d;
    }
  }
  let maxDist = 1;
  for (let y = CANVAS_H - 1; y >= 0; y--) {
    const row = y * CANVAS_W;
    for (let x = CANVAS_W - 1; x >= 0; x--) {
      const idx = row + x;
      let d = distField[idx];
      if (x + 1 < CANVAS_W) d = Math.min(d, distField[idx + 1] + 1);
      if (y + 1 < CANVAS_H) d = Math.min(d, distField[idx + CANVAS_W] + 1);
      if (x + 1 < CANVAS_W && y + 1 < CANVAS_H) d = Math.min(d, distField[idx + CANVAS_W + 1] + 1.414);
      if (x > 0 && y + 1 < CANVAS_H) d = Math.min(d, distField[idx + CANVAS_W - 1] + 1.414);
      distField[idx] = d;
      if (d < INF * 0.5 && d > maxDist) maxDist = d;
    }
  }

  // Count background sand particles (stride 2x2 = ~14k–22k crisp fine grains).
  const step = 2;
  let count = 0;
  for (let y = 0; y < CANVAS_H; y += step) {
    const row = y * CANVAS_W;
    for (let x = 0; x < CANVAS_W; x += step) {
      if (!isFg[row + x]) count++;
    }
  }

  const px = new Float32Array(count);
  const py = new Float32Array(count);
  const vx = new Float32Array(count);
  const vy = new Float32Array(count);
  const swirl = new Float32Array(count);
  const delay = new Float32Array(count);
  const life = new Float32Array(count);
  const pr = new Uint8Array(count);
  const pg = new Uint8Array(count);
  const pb = new Uint8Array(count);

  // Fast deterministic PRNG (Mulberry32) so particle dispersion looks rich and organic.
  let seed = 0x517cc1b7;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  let k = 0;
  for (let y = 0; y < CANVAS_H; y += step) {
    const row = y * CANVAS_W;
    for (let x = 0; x < CANVAS_W; x += step) {
      const idx = row + x;
      if (isFg[idx]) continue;

      const p = idx * 4;
      px[k] = x;
      py[k] = y;
      pr[k] = photoData[p];
      pg[k] = photoData[p + 1];
      pb[k] = photoData[p + 2];

      const dx = x - cx;
      const dy = y - cy;
      const len = Math.hypot(dx, dy) || 1;
      const nx = dx / len;
      const ny = dy / len;
      const speed = 10 + rand() * 24;
      const angleJitter = (rand() - 0.5) * 1.45;
      const cosA = Math.cos(angleJitter);
      const sinA = Math.sin(angleJitter);

      vx[k] = (nx * cosA - ny * sinA) * speed;
      vy[k] = (nx * sinA + ny * cosA) * speed - (3 + rand() * 8);
      swirl[k] = (rand() - 0.5) * 16;

      // Wave ripples smoothly outward from the food silhouette edge with soft
      // grain noise so it dissolves like fine sparkling sand.
      const edgeNorm = Math.min(1, distField[idx] / maxDist);
      delay[k] = edgeNorm * 0.38 + rand() * 0.24;
      life[k] = 0.34 + rand() * 0.28;
      k++;
    }
  }

  return {
    width: CANVAS_W,
    height: CANVAS_H,
    count: k,
    bgR,
    bgG,
    bgB,
    bgPacked: packRgba(bgR, bgG, bgB, 255),
    origBg,
    isFg,
    px,
    py,
    vx,
    vy,
    swirl,
    delay,
    life,
    pr,
    pg,
    pb,
  };
}

/**
 * On-device Apple Vision subject isolation + background particle dispersion
 * hero for `FoodPhotoEstimator`.
 *
 * Keeps the isolated food crisp on top while turning every background pixel
 * into thousands of fine color-sampled sand particles that shimmer and dissolve
 * smoothly into a calm scene-matched matte backdrop.
 */
export function FoodParticleReveal({
  photoUrl,
  cutoutUrl,
  backdropColor,
  subjectBounds,
  analyzing = false,
  matchedName,
  onRetake,
}: FoodParticleRevealProps) {
  const reducedMotion = useReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fgLayerRef = useRef<HTMLImageElement>(null);
  const rafRef = useRef<number>(0);

  const [phase, setPhase] = useState<RevealPhase>("finding");
  const [resolvedCutout, setResolvedCutout] = useState<string | null>(cutoutUrl ?? null);
  const [resolvedBackdrop, setResolvedBackdrop] = useState<string>(backdropColor ?? "#243640");
  const [replayNonce, setReplayNonce] = useState(0);

  const replay = useCallback(() => {
    setReplayNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }

    if (analyzing) {
      setPhase("finding");
      return;
    }

    const startReveal = async () => {
      const photo = await loadImage(photoUrl);
      if (cancelled || !photo) {
        if (!cancelled) setPhase("settled");
        return;
      }

      let cutoutImg: HTMLImageElement | null = null;
      let fallbackMask: Uint8Array | null = null;
      let nextCutoutUrl: string | null = cutoutUrl ?? null;

      if (cutoutUrl) {
        cutoutImg = await loadImage(cutoutUrl);
      }
      if (!cutoutImg && !cancelled) {
        const fallback = buildFallbackCutout(photo, subjectBounds);
        fallbackMask = fallback.maskAlpha;
        nextCutoutUrl = fallback.cutoutDataUrl;
      }
      if (cancelled) return;

      setResolvedCutout(nextCutoutUrl);

      const field = buildParticleField(photo, cutoutImg, fallbackMask, backdropColor);
      if (cancelled || !field) {
        if (!cancelled) setPhase("settled");
        return;
      }

      const bgHex = `#${field.bgR.toString(16).padStart(2, "0")}${field.bgG.toString(16).padStart(2, "0")}${field.bgB.toString(16).padStart(2, "0")}`;
      setResolvedBackdrop(bgHex);

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (!canvas || !ctx) {
        setPhase("settled");
        return;
      }

      canvas.width = field.width;
      canvas.height = field.height;
      const frame = ctx.createImageData(field.width, field.height);
      const buf32 = new Uint32Array(frame.data.buffer);

      if (reducedMotion || typeof requestAnimationFrame !== "function") {
        buf32.fill(field.bgPacked);
        ctx.putImageData(frame, 0, 0);
        if (fgLayerRef.current) {
          fgLayerRef.current.style.transform = "scale(1.03)";
        }
        setPhase("settled");
        return;
      }

      // Brief "Finding your food…" hold showing the full crisp photo before dispersion
      buf32.set(field.origBg);
      ctx.putImageData(frame, 0, 0);
      if (fgLayerRef.current) {
        fgLayerRef.current.style.transform = "scale(1)";
      }
      setPhase("finding");

      const startTimer = window.setTimeout(() => {
        if (cancelled) return;
        setPhase("dispersing");
        const t0 = performance.now();

        const renderFrame = (now: number) => {
          if (cancelled) return;
          const progress = Math.min(1, (now - t0) / DISPERSION_DURATION_MS);

          // 1. Start from the smooth scene-matched matte backdrop.
          buf32.fill(field.bgPacked);

          const w = field.width;
          const h = field.height;
          const bgR = field.bgR;
          const bgG = field.bgG;
          const bgB = field.bgB;
          const { px, py, vx, vy, swirl, delay, life, pr, pg, pb, origBg } = field;

          // 2. Render every background grain: intact photo before the wave hits,
          //    then sparkling fine sand particles drifting and dissolving into matte.
          for (let i = 0; i < field.count; i++) {
            const d = delay[i];
            const ox = px[i] | 0;
            const oy = py[i] | 0;

            if (progress < d) {
              // Copy original 2x2 photo patch untouched ahead of the wave.
              const idx = oy * w + ox;
              buf32[idx] = origBg[idx];
              if (ox + 1 < w) buf32[idx + 1] = origBg[idx + 1];
              if (oy + 1 < h) {
                const idx2 = idx + w;
                buf32[idx2] = origBg[idx2];
                if (ox + 1 < w) buf32[idx2 + 1] = origBg[idx2 + 1];
              }
              continue;
            }

            const localT = (progress - d) / life[i];
            if (localT >= 1) continue;

            // Smooth ease-out fine sand grain motion with organic scatter
            const ease = 1 - (1 - localT) * (1 - localT);
            const curl = Math.sin(localT * 4.5 + swirl[i]) * swirl[i] * 0.24 * localT;
            const x = (ox + vx[i] * ease + curl) | 0;
            const y = (oy + vy[i] * ease + localT * localT * 6) | 0;
            if (x < 0 || x >= w || y < 0 || y >= h) continue;

            // Fine sand sparkle at the wave front, then silky dissolve to matte backdrop
            const sparkle = localT < 0.20 ? 1 + (0.20 - localT) * 0.75 : 1;
            const fade = Math.pow(1 - localT, 1.4);
            const r = Math.min(255, Math.round(bgR + (pr[i] * sparkle - bgR) * fade));
            const g = Math.min(255, Math.round(bgG + (pg[i] * sparkle - bgG) * fade));
            const b = Math.min(255, Math.round(bgB + (pb[i] * sparkle - bgB) * fade));
            const packed = packRgba(r, g, b, 255);

            // Crisp single-pixel sand grains (no blocky 2x2 squares)
            buf32[y * w + x] = packed;
            if (localT < 0.32) {
              const x2 = x + ((i & 1) === 0 ? 1 : -1);
              const y2 = y + ((i & 2) === 0 ? 1 : -1);
              if (x2 >= 0 && x2 < w && y2 >= 0 && y2 < h) {
                buf32[y2 * w + x2] = packed;
              }
            }
          }

          ctx.putImageData(frame, 0, 0);

          // 3. Gently lift the sharp isolated food cutout as the background clears.
          if (fgLayerRef.current) {
            const liftEase = 1 - Math.pow(1 - progress, 3);
            const scale = 1 + liftEase * 0.035;
            fgLayerRef.current.style.transform = `scale(${scale.toFixed(4)})`;
          }

          if (progress < 1) {
            rafRef.current = requestAnimationFrame(renderFrame);
          } else {
            buf32.fill(field.bgPacked);
            ctx.putImageData(frame, 0, 0);
            if (fgLayerRef.current) {
              fgLayerRef.current.style.transform = "scale(1.035)";
            }
            setPhase("settled");
          }
        };

        rafRef.current = requestAnimationFrame(renderFrame);
      }, FINDING_HOLD_MS);

      return () => window.clearTimeout(startTimer);
    };

    let cleanupTimer: (() => void) | undefined;
    void startReveal().then((fn) => {
      cleanupTimer = fn;
    });

    return () => {
      cancelled = true;
      cleanupTimer?.();
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, [photoUrl, cutoutUrl, backdropColor, subjectBounds, analyzing, reducedMotion, replayNonce]);

  const statusText =
    analyzing || phase === "finding"
      ? "Finding your food…"
      : phase === "dispersing"
        ? "Isolating your food…"
        : matchedName
          ? `Identified · ${matchedName}`
          : "Food isolated on-device";

  return (
    <section
      className={`calai-photo-hero food-particle-hero is-${phase}`}
      data-testid="food-particle-hero"
      data-phase={phase}
      aria-label="Captured meal photo"
      style={{ backgroundColor: resolvedBackdrop }}
    >
      {/* Full photo underneath for immediate frame-0 paint before canvas initializes */}
      <img
        src={photoUrl}
        alt="Captured meal photo"
        className={`food-particle-base${phase !== "finding" ? " is-hidden" : ""}`}
      />

      {/* High-FPS color-sampled background particle dispersion canvas */}
      <canvas
        ref={canvasRef}
        className="food-particle-canvas"
        aria-hidden="true"
      />

      {/* Crisp, full-resolution isolated food cutout staying sharp above the dispersing background */}
      {resolvedCutout ? (
        <img
          ref={fgLayerRef}
          src={resolvedCutout}
          alt=""
          aria-hidden="true"
          className={`food-particle-subject${phase === "settled" ? " is-lifted" : ""}`}
        />
      ) : null}

      {/* Top/Bottom minimal HUD matching the reference aesthetic */}
      <div className="food-particle-hud">
        <div
          className={`food-particle-status${phase === "settled" ? " is-settled" : ""}`}
          role="status"
          aria-live="polite"
          data-testid="food-particle-status"
        >
          {phase === "settled" ? (
            <span className="food-particle-check" aria-hidden="true">
              <FieldIcon name="check" size={12} />
            </span>
          ) : (
            <span className="food-particle-dot" aria-hidden="true" />
          )}
          <span>{statusText}</span>
        </div>

        <div className="food-particle-actions">
          {phase === "settled" && !reducedMotion ? (
            <button
              type="button"
              className="food-particle-pill"
              data-testid="food-particle-replay"
              onClick={replay}
            >
              Replay
            </button>
          ) : null}
          <button
            type="button"
            className="calai-retake-pill"
            style={{ minHeight: 40 }}
            data-testid="estimator-photo-trigger"
            disabled={analyzing}
            onClick={onRetake}
          >
            Retake
          </button>
        </div>
      </div>
    </section>
  );
}
