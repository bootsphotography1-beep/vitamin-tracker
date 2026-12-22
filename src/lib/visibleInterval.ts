/** An interval that rests while the page is hidden.
 *
 *  A workout with a Bluetooth wearable keeps Mike running behind the lock
 *  screen, so a plain setInterval keeps waking the CPU for a screen nobody can
 *  see. This one stops when the page hides, then runs once as it comes back so
 *  the clock on screen is right straight away.
 *
 *  Pass `hiddenMs` for work that still matters while hidden (a rest timer's
 *  bell in a background browser tab): it slows to that pace instead. */
export function setVisibleInterval(fn: () => void, ms: number, options: { hiddenMs?: number } = {}): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  const arm = () => {
    clearInterval(timer);
    const pace = document.hidden ? options.hiddenMs : ms;
    timer = pace === undefined ? undefined : setInterval(fn, pace);
  };
  const onVisibility = () => {
    arm();
    if (!document.hidden) fn();
  };
  arm();
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
