import { useLayoutEffect, useRef } from "react";
import { useReducedMotion } from "./motion/useReducedMotion";

/** The streak sheet's flame: pops in, ignites a glow, flickers three times, then rests.
 *  Web Animations on transform and opacity only (the app has no animation library), started
 *  once the sheet has slid in and cancelled when the sheet closes. Reduce Motion: a 200 ms
 *  opacity fade of the flame and glow, nothing else. */

/** Spring for the pop (mass 1): stiffness 420, damping 18 gives a ~12% overshoot. */
export const FLAME_SPRING = { stiffness: 420, damping: 18, mass: 1 } as const;
/** The pop starts this long after the sheet mounts, as its present animation finishes. */
export const FLAME_START_DELAY_MS = 320;
export const FLAME_POP_MS = 520;
/** Three ease-in-out flicker cycles, slightly irregular: 2.7 s in all. */
export const FLAME_FLICKER_CYCLES_MS = [850, 1000, 850] as const;
export const FLAME_REDUCED_FADE_MS = 200;
const GLOW_PEAK = 0.6;
const GLOW_REST = 0.25;
const GLOW_FLICKER_HIGH = 0.4;

/** Spring position 0 -> 1 (overshooting) at `ms`. */
function spring(ms: number): number {
  const { stiffness, damping, mass } = FLAME_SPRING;
  const w = Math.sqrt(stiffness / mass);
  const z = damping / (2 * Math.sqrt(stiffness * mass));
  const wd = w * Math.sqrt(1 - z * z);
  const t = ms / 1000;
  return 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t));
}

/** Wobble -8deg -> 4deg -> 0deg across the pop. */
function wobble(u: number): number {
  const ease = (x: number) => (1 - Math.cos(Math.PI * x)) / 2;
  return u < 0.45 ? -8 + 12 * ease(u / 0.45) : 4 * (1 - ease((u - 0.45) / 0.55));
}

export function buildFlameKeyframes(): { flame: Keyframe[]; glow: Keyframe[]; durationMs: number } {
  const flicker = FLAME_FLICKER_CYCLES_MS.reduce((a, b) => a + b, 0);
  const total = FLAME_POP_MS + flicker;
  const flame: Keyframe[] = [];
  const glow: Keyframe[] = [];
  const steps = 26;
  for (let i = 0; i <= steps; i += 1) {
    const ms = (i / steps) * FLAME_POP_MS;
    const p = i === steps ? 1 : spring(ms);
    const u = ms / FLAME_POP_MS;
    flame.push({
      offset: ms / total,
      opacity: Math.min(1, ms / 150),
      transform: `scale(${(0.4 + 0.6 * p).toFixed(4)}) rotate(${wobble(u).toFixed(3)}deg)`,
    });
  }
  // The glow blooms through the first ~320 ms, then eases down to rest.
  glow.push({ offset: 0, opacity: 0, transform: "scale(0.8)" });
  glow.push({ offset: 320 / total, opacity: GLOW_PEAK, transform: "scale(1.3)", easing: "ease-out" });
  glow.push({ offset: FLAME_POP_MS / total, opacity: GLOW_REST, transform: "scale(1.3)", easing: "ease-in-out" });
  let at = FLAME_POP_MS;
  for (const cycle of FLAME_FLICKER_CYCLES_MS) {
    const mid = at + cycle / 2;
    const end = at + cycle;
    flame.push({ offset: mid / total, transform: "scale(0.97, 1.06) rotate(0deg)", opacity: 1, easing: "ease-in-out" });
    flame.push({ offset: end / total, transform: "scale(1, 1) rotate(0deg)", opacity: 1, easing: "ease-in-out" });
    glow.push({ offset: mid / total, opacity: GLOW_FLICKER_HIGH, transform: "scale(1.3)", easing: "ease-in-out" });
    glow.push({ offset: end / total, opacity: GLOW_REST, transform: "scale(1.3)", easing: "ease-in-out" });
    at = end;
  }
  return { flame, glow, durationMs: total };
}

export function StreakFlame() {
  const reduced = useReducedMotion();
  const flameRef = useRef<SVGSVGElement | null>(null);
  const glowRef = useRef<HTMLSpanElement | null>(null);

  useLayoutEffect(() => {
    const flame = flameRef.current;
    const glow = glowRef.current;
    if (!flame || !glow || typeof flame.animate !== "function") return undefined;
    const running: Animation[] = [];
    if (reduced) {
      const fade = { duration: FLAME_REDUCED_FADE_MS, easing: "ease-out", fill: "both" as const };
      running.push(flame.animate([{ opacity: 0 }, { opacity: 1 }], fade));
      running.push(glow.animate([{ opacity: 0 }, { opacity: GLOW_REST }], fade));
    } else {
      const { flame: flameKeys, glow: glowKeys, durationMs } = buildFlameKeyframes();
      const timing = { duration: durationMs, delay: FLAME_START_DELAY_MS, easing: "linear", fill: "both" as const };
      running.push(flame.animate(flameKeys, timing));
      running.push(glow.animate(glowKeys, timing));
    }
    // Closing the sheet unmounts this, which cancels everything (nothing keeps running).
    return () => running.forEach((animation) => animation.cancel());
  }, [reduced]);

  return (
    <span className="mike-streak-commit-flame-wrap" data-testid="streak-flame" data-motion={reduced ? "reduced" : "full"}>
      <span className="mike-streak-commit-glow" ref={glowRef} aria-hidden="true" />
      <svg ref={flameRef} className="mike-streak-commit-flame" width="88" height="96" viewBox="0 0 88 96" fill="none" aria-hidden="true">
        <ellipse cx="44" cy="86" rx="22" ry="6" fill="var(--mike-amber)" opacity="0.25" />
        <path d="M44 8 C58 26 72 40 72 62 C72 80 60 90 44 90 C28 90 16 80 16 62 C16 46 26 34 34 22 C36 34 32 42 38 46 C36 30 40 18 44 8 Z" fill="var(--mike-amber)" />
        <path d="M44 34 C52 46 58 54 58 66 C58 76 52 82 44 82 C36 82 30 76 30 66 C30 56 36 48 40 40 C42 46 40 52 44 54 C42 44 42 38 44 34 Z" fill="#FDE047" />
        <circle cx="62" cy="24" r="3" fill="var(--mike-amber)" opacity="0.8" />
      </svg>
    </span>
  );
}
