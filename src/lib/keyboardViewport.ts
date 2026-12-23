/**
 * Keyboard / visual-viewport geometry.
 *
 * On iOS the on-screen keyboard shrinks the VISUAL viewport. WebKit may also
 * PAN that viewport (visualViewport.offsetTop > 0) so the focused field can
 * sit above the keyboard. The pan moves the whole layout viewport up inside
 * the visible area, so a shell anchored at layout y = 0 ends up underneath
 * the status bar / Dynamic Island — the wordmark and the screen title
 * disappear behind it.
 *
 * Layout of the layout viewport (L = 100dvh = the full device height; WebKit
 * reports window.innerHeight as L − T):
 *
 *   0 ........ T ........ T + V ........ L
 *   |  panned  |  visible |  keyboard  |
 *   |   away   |   band   |  covered   |
 *
 *   T = visualViewport.offsetTop  (the pan)
 *   V = visualViewport.height     (the visible band)
 *
 * The shell must occupy exactly the visible band: its top at T and its
 * height V. Everything the shell paints below T+V is hidden behind the
 * keyboard, and everything above T is above the top of the screen.
 *
 * WebKit reports `window.innerHeight` as the layout viewport height MINUS the
 * pan (innerHeight = L − T), so the band the keyboard covers is
 * `innerHeight − visibleHeight`. Subtracting the pan a second time (as an
 * earlier revision of this module did) reported that band short by exactly
 * the pan.
 */

/** The CSS custom property the shell's top offset is published through. */
export const VV_PAN = "--vv-pan";
/** The CSS custom property the visible band's height is published through. */
export const VV_VISIBLE = "--vv-visible";
/** The CSS custom property the keyboard band is published through. */
export const KB_INSET = "--kb-inset";

/** The three numbers the app shell needs to stay inside the visible band. */
export type KeyboardGeometry = {
  /** Space at the bottom of the layout viewport that the keyboard covers. */
  inset: number;
  /** How far the visual viewport is panned down inside the layout viewport. */
  pan: number;
  /** Height of the visible band: the layout viewport minus the pan and the
   *  keyboard. */
  visibleHeight: number;
};

/**
 * Pure geometry, so it can be unit-tested without a browser.
 *
 * - `innerHeight`  layout viewport height (window.innerHeight)
 * - `visualHeight` visual viewport height (visualViewport.height)
 * - `offsetTop`    visual viewport offset inside the layout viewport
 */
export function computeKeyboardGeometry(input: {
  innerHeight: number;
  visualHeight: number;
  offsetTop: number;
}): KeyboardGeometry {
  const pan = Math.max(0, input.offsetTop);
  const visibleHeight = Math.max(0, input.visualHeight);
  // innerHeight already excludes the pan (innerHeight = L − T), so the
  // keyboard band is innerHeight − visibleHeight. The pan must NOT be
  // subtracted again: that under-reported the band by exactly the pan and
  // left the shell one pan taller than the visible band.
  const inset = Math.max(0, input.innerHeight - visibleHeight);
  return { inset, pan, visibleHeight };
}

/**
 * The minimal scroll adjustment that brings a focused group (an input plus
 * its inline error) wholly inside the visible band above the native
 * keyboard / accessory bar.
 *
 * Every number is in the same unit — CSS pixels read from
 * `getBoundingClientRect()` at the moment of the change — so no conversion
 * from `visualViewport` units is needed. The sign follows the DOM convention:
 *
 *   positive → increase `scrollTop` (content moves UP the screen), used when
 *              the group's bottom is below the band's bottom;
 *   negative → decrease `scrollTop` (content moves DOWN the screen), used
 *              when the group's top is above the band's top.
 *
 * When the group is taller than the band, the bottom edge wins: the inline
 * error is the part that must never sit behind the accessory bar. Callers
 * keep focus/selection untouched — only the app's own scroller moves.
 */
export function revealScrollDelta(input: {
  groupTop: number;
  groupBottom: number;
  bandTop: number;
  bandBottom: number;
}): number {
  const { groupTop, groupBottom, bandTop, bandBottom } = input;
  const belowBy = groupBottom - bandBottom; // > 0 → group hangs below the band
  const aboveBy = bandTop - groupTop;       // > 0 → group sits above the band
  if (belowBy > 0) return belowBy;
  if (aboveBy > 0) return -aboveBy;
  return 0;
}

/* ------------------------------------------------------------------ */
/* Round 8 · focused search / keypad support                            */
/* ------------------------------------------------------------------ */

/**
 * The far edge of the native obstruction in layout-viewport coordinates.
 *
 * This is the only bound that matters for "is it above the accessory bar".
 * Reading it from the pan plus the CURRENT visible height (rather than from
 * 100dvh or a model-specific keyboard height) is invariant to whether WebKit
 * delivered the pan (`visualViewport` scroll) before or after the keyboard
 * `resize`: both feed the same two live numbers.
 */
export function visibleBandEdge(input: { pan: number; visibleHeight: number }): number {
  return Math.max(0, input.pan) + Math.max(0, input.visibleHeight);
}

/** One measurement of the visual viewport. `sequence` comes from the event's
 *  own timeStamp, so a stale event delivered late cannot outrank a newer one.
 */
export type ViewportReading = {
  sequence: number;
  innerHeight: number;
  visualHeight: number;
  offsetTop: number;
};

/**
 * Keep the newest measurement even when WebKit emits a stale resize after a
 * newer pan (or the other way round). Ties go to the incoming reading so a
 * hand-built event with the same timestamp still wins over the initial state.
 */
export function newerViewportReading(
  current: ViewportReading | null,
  incoming: ViewportReading,
): ViewportReading {
  if (!current || incoming.sequence >= current.sequence) return incoming;
  return current;
}

/* ------------------------------------------------------------------ */
/* Round 9 · software-keyboard visibility                               */
/* ------------------------------------------------------------------ */

/** A visible band shorter than the resting one by at least this much is a
 *  software keyboard. Only used by the browser fallback — the native bridge
 *  publishes the real keyboard lifecycle. */
export const KEYBOARD_MIN_HEIGHT = 80;

/**
 * The single keyboard-open predicate.
 *
 * `innerHeight - visualViewport.height` is NOT reliable on the iPhone 18 Pro:
 * once WebKit has both shortened AND panned the viewport, `innerHeight` can
 * converge with `visualViewport.height`, collapsing the old delta to zero
 * while the keyboard plainly covers the lower band. That false "closed" also
 * disabled the late-inline-error watcher, so the error stayed clipped.
 *
 * When the Capacitor bridge is present its software-keyboard lifecycle is
 * authoritative (a hardware keyboard raises no local on-screen frame, so it
 * can never hide the footer). In a plain browser the fallback compares the
 * CURRENT visual height against the tallest band seen while idle, which is
 * stable across WebKit's pan and does not depend on `innerHeight`.
 */
export function keyboardIsVisible(input: {
  /** Native signal, or `null` when no bridge is available (web tests). */
  native: boolean | null;
  /** Tallest visual band observed while no field held focus. */
  restingHeight: number;
  /** Current visual viewport height. */
  visualHeight: number;
  /** Whether an editable field currently holds focus. */
  editing: boolean;
  /** Whether the keyboard was already open. A focused field can hand focus to
   *  a non-editable control (Clear search, Done) while the keyboard stays up;
   *  only a real restoration of the resting band may close it then. */
  wasOpen?: boolean;
}): boolean {
  if (input.native !== null) return input.native;
  if (input.restingHeight - input.visualHeight <= KEYBOARD_MIN_HEIGHT) return false;
  return input.editing || input.wasOpen === true;
}

/**
 * Whether a field inside a rising sheet is focused after the rise instead of in
 * the tap. In the native shell Capacitor lets script raise the keyboard, and
 * waiting keeps the keyboard from shoving a sheet that is still moving. A
 * browser only raises it for a focus made inside the tap.
 */
export function focusWaitsForSheet(): boolean {
  const capacitor = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return capacitor?.isNativePlatform?.() === true;
}

/** A touch that moves further than this is a scroll, not a choice. Shared by
 *  the search rows and the unit tests that guard drag suppression. */
export const TAP_SLOP_PX = 12;

/** The row identity captured at the instant a touch begins. */
export type RowTapIntent = {
  pointerId: number;
  rowId: string;
  x: number;
  y: number;
  /** Monotonic gesture id so a late synthesized click cannot re-commit an
   *  earlier gesture. */
  gesture: number;
};

/** State of the single-active-gesture selection latch. */
export type RowTapState = {
  intent: RowTapIntent | null;
  /** Gesture id already opened; a second activation for it is ignored. */
  committed: number;
  /** The one synthesized click that follows a committed touch is swallowed. */
  swallowClick: boolean;
  /** Counter used to number the next touch gesture. */
  nextGesture: number;
};

export const initialRowTapState = (): RowTapState => ({
  intent: null,
  committed: -1,
  swallowClick: false,
  nextGesture: 1,
});

export type RowPointerSample = {
  pointerId: number;
  x: number;
  y: number;
  pointerType: string;
};

/**
 * A touch begins: capture the identity of the row the finger actually touched.
 * A mouse / pen / assistive pointer leaves `intent` empty — those surfaces are
 * resolved from the click instead, after the hit test is stable.
 *
 * A fresh physical gesture also clears any single-click suppression left over
 * from the previous gesture (WebKit may never deliver the swallowed click).
 */
export function rowPointerDown(
  state: RowTapState,
  sample: RowPointerSample & { rowId: string },
): RowTapState {
  if (sample.pointerType !== "touch" || !sample.rowId) {
    return { ...state, intent: null, swallowClick: false };
  }
  return {
    ...state,
    swallowClick: false,
    intent: {
      pointerId: sample.pointerId,
      rowId: sample.rowId,
      x: sample.x,
      y: sample.y,
      gesture: state.nextGesture,
    },
    nextGesture: state.nextGesture + 1,
  };
}

/**
 * A touch ends. The captured row is committed at most once and only for a
 * stationary touch; a drag or a cancelled gesture selects nothing. Marking
 * `swallowClick` prevents WebKit's synthesized click — which may be retargeted
 * to an adjacent row when the keyboard dismissal reflows the list — from
 * opening a second food or the next editor.
 */
export function rowPointerUp(
  state: RowTapState,
  sample: RowPointerSample,
  slop: number,
): { state: RowTapState; rowId: string | null } {
  const intent = state.intent;
  if (!intent || intent.pointerId !== sample.pointerId) return { state, rowId: null };
  const moved = Math.hypot(sample.x - intent.x, sample.y - intent.y);
  if (moved > slop) return { state: { ...state, intent: null }, rowId: null };
  if (intent.gesture === state.committed) return { state: { ...state, intent: null }, rowId: null };
  return {
    state: { ...state, intent: null, committed: intent.gesture, swallowClick: true },
    rowId: intent.rowId,
  };
}

/**
 * Resolve a click on ANY row (or elsewhere in the document).
 *
 * - The single click synthesized after a committed touch is swallowed, so a
 *   reflow that puts a neighbouring row under the finger cannot select it and
 *   a click retargeted at the next editor cannot raise its keyboard.
 * - If the touch's pointerup was swallowed, commit the row captured at
 *   pointerdown — never the row the click happens to land on.
 * - Mouse, hardware-keyboard and assistive activation use the clicked row.
 */
export function rowClick(
  state: RowTapState,
  sample: { rowId: string | null },
): { state: RowTapState; rowId: string | null } {
  if (state.swallowClick) {
    // Suppression lasts until a fresh physical gesture (pointerdown) or the
    // safety timeout releases it — a touch can synthesize more than one click
    // while WebKit settles the keyboard, and none of them may select again.
    return { state: { ...state, swallowClick: true, intent: null }, rowId: null };
  }
  if (state.intent) {
    const intent = state.intent;
    if (intent.gesture === state.committed) return { state: { ...state, intent: null }, rowId: null };
    return {
      state: { ...state, intent: null, committed: intent.gesture, swallowClick: true },
      rowId: intent.rowId,
    };
  }
  return { state, rowId: sample.rowId };
}

/** A cancelled touch (pointercancel, scroll takeover) selects nothing. */
export function rowPointerCancel(state: RowTapState): RowTapState {
  return { ...state, intent: null };
}

/** Give up single-click suppression when no synthesized click ever arrived. */
export function releaseClickSuppression(state: RowTapState): RowTapState {
  return state.swallowClick ? { ...state, swallowClick: false } : state;
}

/**
 * The compact focused-results layout is only useful when the query and one
 * complete result both fit above the accessory bar. When they do not, the
 * editor itself must win — never trade the query/caret for a result row.
 */
export function focusedResultsFit(input: {
  queryTop: number;
  firstResultBottom: number;
  bandTop: number;
  bandBottom: number;
}): boolean {
  return input.queryTop >= input.bandTop &&
    input.firstResultBottom <= input.bandBottom &&
    input.firstResultBottom > input.queryTop;
}
