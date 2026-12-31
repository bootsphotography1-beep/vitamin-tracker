import { MOTION_S_CURVE } from "../motion/motionTokens";

// Deliberately session-only. No photos in diary payloads, sync, analytics or local storage.
const photos = new Map<string, string>();
let reset: number | undefined;
let count: { date: string; from: number; until: number } | undefined;

export function prepareScanLanding(firstId: string, date: string, from: number, photo?: string) {
  if (photo) {
    if (photos.size >= 20) photos.delete(photos.keys().next().value!);
    photos.set(firstId, photo);
  }
  // saveEntries bypasses the single-entry spring storyboard. Only Today's calorie
  // digits get the scan timing, even when the batch contains just one food.
  document.documentElement.dataset.scanLanding = "true";
  count = { date, from, until: performance.now() + 1600 };
  window.clearTimeout(reset);
  reset = window.setTimeout(() => { delete document.documentElement.dataset.scanLanding; }, 1800);
}

export function scanCountStart(date: string) {
  return count?.date === date && performance.now() < count.until ? count.from : undefined;
}

// Use the browser's actual timing function for interpolation. The accessible number
// is the final value throughout, and a new log or unmount cancels the previous run.
export function animateCalories(el: HTMLElement, from: number, to: number, format: (n: number) => string) {
  const clock = el.animate([{}, {}], { delay: 320, duration: 680, easing: MOTION_S_CURVE, fill: "both" });
  let frame = 0;
  function tick() {
    const progress = clock.effect?.getComputedTiming().progress ?? 1;
    el.textContent = format(from + (to - from) * progress);
    if (progress < 1) frame = requestAnimationFrame(tick);
  }
  tick();
  return () => { cancelAnimationFrame(frame); clock.cancel(); };
}

export function scanPhoto(entryId: string) {
  return photos.get(entryId);
}
