// Damped step response sampled as CSS linear() stops. Normalizing the last
// sample keeps successive clips connected even when their duration is short.
export function spring(response: number, damping: number, duration: number): string {
  const omega = 2 * Math.PI / response;
  const wd = omega * Math.sqrt(1 - damping ** 2);
  const sample = (t: number) => 1 - Math.exp(-damping * omega * t) *
    (Math.cos(wd * t) + damping * omega / wd * Math.sin(wd * t));
  const end = sample(duration / 1000);
  const values = Array.from({ length: 25 }, (_, i) =>
    (sample(i * duration / 24_000) / end).toFixed(4));
  const easing = `linear(${values.join(", ")})`;
  return typeof CSS !== "undefined" && CSS.supports("animation-timing-function", easing)
    ? easing : "cubic-bezier(.22,1,.36,1)";
}

export const EDGE_EASE = "cubic-bezier(.22,1,.36,1)";
