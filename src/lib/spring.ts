/**
 * SwiftUI-style spring (response in seconds, dampingFraction) as a CSS
 * `linear()` easing, so the web layer moves with the same two numbers the
 * native layer would use. No animation library needed.
 *
 *   response         = period of the undamped oscillation (SwiftUI `response`)
 *   dampingFraction  = 1 is critically damped; below 1 overshoots a little
 */
export interface SpringCss {
  /** Total duration in ms until the spring has settled to within 0.1%. */
  durationMs: number;
  /** A CSS `linear(...)` timing function that follows the spring. */
  easing: string;
}

const cache = new Map<string, SpringCss>();

export function springCss(response: number, dampingFraction: number): SpringCss {
  const key = `${response}:${dampingFraction}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const omega = (2 * Math.PI) / response;
  const zeta = Math.min(dampingFraction, 0.999);
  const omegaD = omega * Math.sqrt(1 - zeta * zeta);
  const position = (t: number) =>
    1 - Math.exp(-zeta * omega * t) * (Math.cos(omegaD * t) + ((zeta * omega) / omegaD) * Math.sin(omegaD * t));
  // Settle: the last time the curve is more than 0.1% away from 1.
  let settle = response;
  for (let t = response; t < response * 8; t += 0.005) {
    if (Math.abs(position(t) - 1) > 0.001) settle = t;
  }
  const duration = settle + 0.02;
  const steps = 28;
  const points: string[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = (i / steps) * duration;
    points.push(`${(i === steps ? 1 : position(t)).toFixed(4)} ${((i / steps) * 100).toFixed(2)}%`);
  }
  const out = { durationMs: Math.round(duration * 1000), easing: `linear(${points.join(", ")})` };
  cache.set(key, out);
  return out;
}

/** Dropdown open and close: grows out of the unit pill. */
export const DROPDOWN_SPRING = { response: 0.35, dampingFraction: 0.85 } as const;
/** Selection (Yes/No and radio cards). */
export const SELECTION_SPRING = { response: 0.3, dampingFraction: 0.8 } as const;
