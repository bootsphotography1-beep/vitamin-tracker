/* Work nobody is waiting for must not take a frame from somebody who is touching the app. */

const INPUT = ["pointerdown", "pointermove", "touchstart", "touchmove", "wheel", "keydown", "scroll"] as const;
const RELEASE = ["pointerup", "touchend", "touchcancel"] as const;

// Safari has no idle callback; the quiet time has to be enough there.
const canIdle = () => typeof requestIdleCallback === "function";

/** Runs once, when nothing has been touched, typed or scrolled for `quietMs` and the browser is idle. */
export function whenQuiet(run: () => void, quietMs: number): () => void {
  let timer = 0;
  let idle = 0;
  let held = false;
  const wait = () => {
    window.clearTimeout(timer);
    if (idle) cancelIdleCallback(idle);
    idle = 0;
    // A finger that rests on the screen is still busy.
    if (held) return;
    timer = window.setTimeout(() => {
      if (canIdle()) idle = requestIdleCallback(finish);
      else finish();
    }, quietMs);
  };
  const finish = () => {
    stop();
    run();
  };
  const onInput = (event: Event) => {
    if (event.type === "pointerdown" || event.type === "touchstart") held = true;
    wait();
  };
  const onRelease = () => {
    held = false;
    wait();
  };
  const options = { capture: true, passive: true } as const;
  const stop = () => {
    window.clearTimeout(timer);
    if (idle) cancelIdleCallback(idle);
    for (const type of INPUT) window.removeEventListener(type, onInput, options);
    for (const type of RELEASE) window.removeEventListener(type, onRelease, options);
  };
  for (const type of INPUT) window.addEventListener(type, onInput, options);
  for (const type of RELEASE) window.addEventListener(type, onRelease, options);
  wait();
  return stop;
}
