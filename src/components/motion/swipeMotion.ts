/** Resume from the painted position when a second drag interrupts a transition. */
export function readTranslateX(el: HTMLElement, fallbackWidth: number): number {
  const raw = (typeof getComputedStyle === "function" ? getComputedStyle(el).transform : "") || el.style.transform;
  if (!raw || raw === "none") return 0;
  const matrix = raw.match(/^matrix\(([^)]+)\)$/);
  if (matrix) {
    const values = matrix[1].split(",").map((part) => Number.parseFloat(part.trim()));
    return Number.isFinite(values[4]) ? values[4] : 0;
  }
  const matrix3d = raw.match(/^matrix3d\(([^)]+)\)$/);
  if (matrix3d) {
    const values = matrix3d[1].split(",").map((part) => Number.parseFloat(part.trim()));
    return Number.isFinite(values[12]) ? values[12] : 0;
  }
  const translate = raw.match(/^translate(?:3d|X)\(\s*(-?\d*\.?\d+)(px|%)/);
  if (!translate) return 0;
  const value = Number.parseFloat(translate[1]);
  if (!Number.isFinite(value)) return 0;
  return translate[2] === "%" ? (value / 100) * fallbackWidth : value;
}

export function swipeDurationMs(movedPx: number, widthPx: number, velocityPxPerMs: number): number {
  const remaining = Math.max(0, 1 - Math.min(1, Math.abs(movedPx) / Math.max(1, widthPx)));
  const speedFactor = Math.max(0.55, 1 - Math.min(0.45, Math.abs(velocityPxPerMs) * 0.35));
  return Math.round(Math.max(150, Math.min(280, (160 + remaining * 130) * speedFactor)));
}
