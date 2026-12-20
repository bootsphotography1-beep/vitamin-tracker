/**
 * The web barcode scanner's Flashlight switch, the same contract as MikeTorch in MikeBarcodePlugin.swift:
 *
 *   - The button answers at once with the state the person asked for.
 *   - At most one hardware call runs at a time. Taps while one is running collapse into the newest request,
 *     which is sent once the running call ends, and only if the hardware isn't already there.
 *   - A refused or failed switch puts the button back to what the hardware has.
 *   - `reset()` (the preview closed) forgets the state; a call that lands afterwards changes nothing.
 */
export interface TorchToggle {
  /** What the button shows: the newest request, corrected by what the hardware reached. */
  readonly on: boolean;
  toggle(): void;
  reset(): void;
}

export function createTorchToggle(
  apply: (on: boolean) => Promise<boolean>,
  onChange: (on: boolean) => void,
): TorchToggle {
  let wanted = false;
  let actual = false;
  let running = false;
  let generation = 0;

  const show = (on: boolean) => {
    if (wanted === on) return;
    wanted = on;
    onChange(on);
  };

  const run = async () => {
    running = true;
    const mine = generation;
    const target = wanted;
    let ok = false;
    try {
      ok = await apply(target);
    } catch {
      ok = false;
    }
    if (mine !== generation) return; // reset() already released this toggle
    running = false;
    if (ok) actual = target;
    else if (wanted === target) show(actual); // refused, and nobody asked for anything newer: put it back
    if (wanted !== actual) void run();
  };

  return {
    get on() {
      return wanted;
    },
    toggle() {
      show(!wanted);
      if (!running) void run();
    },
    reset() {
      generation += 1;
      running = false;
      actual = false;
      show(false);
    },
  };
}
