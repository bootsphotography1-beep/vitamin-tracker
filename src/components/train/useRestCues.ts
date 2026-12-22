import { useEffect, useRef } from "react";
import { setVisibleInterval } from "../../lib/visibleInterval";
import { restCue, type RestTimer } from "../../lib/train/rest";
import { playRestCue, preloadRestSounds } from "../../lib/train/restSound";

/**
 * Ticks at 3-2-1 and the chime at zero. Lives in the Train provider, not the
 * logger, so a rest that ends while the person logs food still rings.
 */
export function useRestCues(timer: RestTimer | undefined, sound: boolean): void {
  const last = useRef<{ id: string; endAt: number; left: number }>();
  useEffect(() => {
    const before = last.current;
    if (!timer) {
      last.current = undefined;
      // The logger clears a finished timer on its own clock, which can land just
      // before this one reads zero. A skipped rest still has time left: no chime.
      const left = before ? before.endAt - Date.now() : 1;
      if (before && left <= 0 && restCue(before.left, left)) playRestCue("bell", sound);
      return;
    }
    preloadRestSounds(sound);
    const read = () => {
      const previous = last.current;
      const left = timer.endAt - Date.now();
      last.current = { id: timer.id, endAt: timer.endAt, left };
      const cue = previous?.id === timer.id ? restCue(previous.left, left) : null;
      if (cue) playRestCue(cue, sound);
    };
    read();
    return setVisibleInterval(read, 200, { hiddenMs: 1000 });
  }, [timer, sound]);
}
