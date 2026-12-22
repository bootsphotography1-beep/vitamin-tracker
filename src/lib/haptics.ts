/**
 * Haptic feedback kinds, mapped from 05-flow-motion.png (Haptics panel):
 * - light:     primary CTA, toggles
 * - medium:    open food search (+), account created
 * - selection: option cards, mood faces, pace chips, ruler steps
 * - success:   food logged, check-in saved, Mike "Add"
 * - warning:   recoverable problem the user should notice
 * Every button, [role=button], link and [role=tab] tap also gets a light buzz
 * from `installGlobalTapHaptics`, unless a component already fired a haptic in
 * that same tap. Picking a dropdown option, segmented choice, radio, switch or
 * checkbox gets a selection tick instead (`CHOICE_HAPTIC_SELECTOR`), and a native
 * <select> change does too. Gestures that are not taps (a swipe crossing its
 * commit threshold, a drag reorder, a chart scrub) fire their own haptic where
 * the gesture is handled; `createHapticTicker` rate-limits the continuous ones.
 * Scrolling and "low" nutrients never buzz.
 */
export type HapticKind = 'light' | 'medium' | 'selection' | 'success' | 'warning';

/**
 * Subset of the `@capacitor/haptics` plugin surface we call. The plugin is
 * registered natively on iOS and exposed as `window.Capacitor.Plugins.Haptics`,
 * so no npm import is needed here (same bridge pattern as nativeNotifications.ts).
 */
interface HapticsPlugin {
  impact(options: { style: 'LIGHT' | 'MEDIUM' | 'HEAVY' }): Promise<void>;
  /** Creates and prepares the iOS UISelectionFeedbackGenerator. iOS ignores
   *  selectionChanged() until this has run, because its generator is nil. */
  selectionStart(): Promise<void>;
  selectionChanged(): Promise<void>;
  notification(options: { type: 'SUCCESS' | 'WARNING' | 'ERROR' }): Promise<void>;
}

interface CapacitorGlobal {
  Plugins?: Record<string, unknown>;
}

function hapticsPlugin(): HapticsPlugin | null {
  if (typeof window === 'undefined') return null;
  try {
    const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
    const candidate = cap?.Plugins?.Haptics;
    return candidate && typeof candidate === 'object' ? (candidate as HapticsPlugin) : null;
  } catch {
    return null;
  }
}

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** Opt-in options for a single haptic call. */
export interface HapticOptions {
  /** With no Capacitor Haptics plugin, buzz through `navigator.vibrate` where
   *  the browser has it. Off by default so existing taps stay silent on web. */
  webFallback?: boolean;
  /** A discrete confirmation may retain its haptic in a reduced-motion pose. */
  allowWithReducedMotion?: boolean;
}

/** A short tick, in milliseconds, for the browser fallback. */
const WEB_FALLBACK_MS = 10;

/** When the last component or sound-cue haptic actually went out (ms since
 *  epoch). The global tap haptic reads it to tell whether a haptic already
 *  buzzed this tap. The global buzz itself never sets it, so it cannot claim
 *  the next, quick, unrelated tap. */
let lastFiredAt = -Infinity;

function webVibrate(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      lastFiredAt = Date.now();
      navigator.vibrate(WEB_FALLBACK_MS);
    }
  } catch {
    // Vibration is decorative; a blocked call never matters.
  }
}

/**
 * Fire a haptic for the given kind. Safe to call anywhere: on web, when the
 * plugin is missing, when reduced motion is requested, or when the native call
 * rejects, it does nothing and never throws. Pass `{ webFallback: true }` to
 * use `navigator.vibrate` when the native plugin is absent.
 */
export function haptic(kind: HapticKind, options: HapticOptions = {}): void {
  if (!options.allowWithReducedMotion && prefersReducedMotion()) return;
  const plugin = hapticsPlugin();
  if (!plugin) {
    if (options.webFallback) webVibrate();
    return;
  }
  lastFiredAt = Date.now();
  playNative(plugin, kind);
}

/** Sends one haptic to the native plugin. Callers check reduced motion first. */
function playNative(plugin: HapticsPlugin, kind: HapticKind): void {
  try {
    let pending: Promise<void> | undefined;
    switch (kind) {
      case 'light':
        pending = plugin.impact({ style: 'LIGHT' });
        break;
      case 'medium':
        pending = plugin.impact({ style: 'MEDIUM' });
        break;
      case 'selection':
        // iOS: selectionChanged() is a no-op until selectionStart() has created
        // and prepared the generator. Start it first, then tick. Each call is
        // independent so a bridge failure on one cannot swallow the other.
        try {
          plugin.selectionStart()?.catch?.(() => undefined);
        } catch {
          // Decorative; still attempt the tick below.
        }
        pending = plugin.selectionChanged();
        break;
      case 'success':
        pending = plugin.notification({ type: 'SUCCESS' });
        break;
      case 'warning':
        pending = plugin.notification({ type: 'WARNING' });
        break;
    }
    pending?.catch?.(() => undefined);
  } catch {
    // Haptics are decorative; swallow native bridge errors.
  }
}

/**
 * Record that a haptic is going out for the tap in progress, now, without
 * firing one. Call it synchronously when a haptic is scheduled for later (a
 * sound cue's transient), so the global tap buzz stays silent even though the
 * scheduled haptic lands after the global check.
 */
export function markHapticFired(): void {
  lastFiredAt = Date.now();
}

/** The global buzz for a tap (light, or selection for a choice). Unlike `haptic()`
 *  it leaves `lastFiredAt` alone, so it never makes the next tap look already buzzed. */
function tapBuzz(kind: HapticKind = 'light'): void {
  if (prefersReducedMotion()) return;
  const plugin = hapticsPlugin();
  if (plugin) playNative(plugin, kind);
}

/** Taps that get the global light buzz. */
export const TAP_HAPTIC_SELECTOR = 'button, [role="button"], a, [role="tab"], [role="menuitem"], summary, input[type="button"], input[type="submit"], input[type="reset"], input[type="image"], [data-tap-haptic]';
/** Choices that get the global selection tick instead of the light buzz: dropdown
 *  options (MikeSelect and MikeMultiSelect, even when they are buttons), menu and
 *  segmented radios, switches, and native checkbox and radio inputs. A label tap
 *  reaches its input as a second click, which the same check covers. */
export const CHOICE_HAPTIC_SELECTOR =
  '[role="option"], [role="checkbox"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="radio"], [role="switch"], input[type="checkbox"], input[type="radio"]';
/** Put this attribute on a tap target, or on any ancestor, to keep its taps silent. */
export const TAP_HAPTIC_OPT_OUT_SELECTOR = '[data-haptic="off"]';

/* ---- rate-limited ticks for continuous gestures ---- */

/** The default smallest gap between two ticks of one gesture, in ms. A finger
 *  drags faster than this, so without the gap a scrub or a wheel would buzz
 *  every frame; 40 ms keeps the ticks feeling like steps, not noise. */
export const HAPTIC_TICK_MIN_GAP_MS = 40;

export interface HapticTicker {
  /** Fire one tick now when at least the gap has passed since the last one.
   *  Returns true when a haptic went out. Honours reduced motion (and then
   *  fires nothing, without consuming the gap). */
  tick(kind?: HapticKind): boolean;
  /** Forget the last tick: a new gesture starts with a clean gap. */
  reset(): void;
}

/**
 * A rate-limited tick for a gesture that reports many small moves (a chart
 * scrub, a dragged sheet crossing its threshold). One ticker per gesture:
 * create it when the gesture starts (or lazily on first move) and `reset()` it
 * when the gesture ends, so the next gesture's first move always ticks.
 * Reduced motion and a missing plugin keep working: `tick` simply fires
 * nothing, exactly like `haptic()`.
 */
export function createHapticTicker(minGapMs: number = HAPTIC_TICK_MIN_GAP_MS): HapticTicker {
  let lastAt = -Infinity;
  return {
    tick(kind: HapticKind = "selection"): boolean {
      if (prefersReducedMotion()) return false;
      const now = Date.now();
      if (now - lastAt < minGapMs) return false;
      lastAt = now;
      haptic(kind);
      return true;
    },
    reset(): void {
      lastAt = -Infinity;
    },
  };
}

/** A keyboard click has no pointer-down, so a haptic this recent counts as the same tap. */
const KEYBOARD_TAP_WINDOW_MS = 80;
/** A pointer-down older than this had no click (it was a scroll), so it no longer frames a tap. */
const POINTER_TAP_MAX_MS = 1500;
/** A click waits this long before deciding, so a sound cue's haptic that lands
 *  just after the click (its transient) still counts as this tap's. */
const TAP_SETTLE_MS = 40;

let tapStartedAt: number | null = null;
let activeUninstall: (() => void) | null = null;

function onTapPointerDown(): void {
  tapStartedAt = Date.now();
}

function onTapClick(event: Event): void {
  const clickAt = Date.now();
  const pointerDownAt = tapStartedAt;
  tapStartedAt = null;
  const tapStart =
    pointerDownAt !== null && clickAt - pointerDownAt <= POINTER_TAP_MAX_MS
      ? pointerDownAt
      : clickAt - KEYBOARD_TAP_WINDOW_MS;

  const target = event.target as Element | null;
  if (!target || typeof target.closest !== 'function') return;
  // The target's closest opt-out covers the control's own ancestors too, and
  // also an opt-out between the tapped element and the control.
  if (target.closest(TAP_HAPTIC_OPT_OUT_SELECTOR) || target.closest(':disabled, [aria-disabled="true"], [inert]')) return;
  // A choice wins over a plain control, so a choice that is also a button
  // (a MikeSelect option) gets one selection tick, not a light buzz too.
  const choice = target.closest(CHOICE_HAPTIC_SELECTOR) !== null;
  if (!choice && !target.closest(TAP_HAPTIC_SELECTOR)) return;

  setTimeout(() => {
    // A haptic already went out during this tap (a component's own, or one a
    // sound cue placed just after the click): one haptic per tap.
    if (lastFiredAt >= tapStart) return;
    tapBuzz(choice ? 'selection' : 'light');
  }, TAP_SETTLE_MS);
}

/**
 * A native <select> change is a choice. Its change fires after the picker closes
 * (or on a keyboard arrow), not on the click, so it is checked on its own, with
 * the same settle-and-skip rule: a component that already fired in its change
 * handler keeps its haptic and this one stays silent.
 */
function onNativeSelectChange(event: Event): void {
  const changeAt = Date.now();
  const target = event.target as Element | null;
  if (!target || target.tagName !== 'SELECT') return;
  if (typeof target.closest === 'function' && target.closest(TAP_HAPTIC_OPT_OUT_SELECTOR)) return;

  setTimeout(() => {
    if (lastFiredAt >= changeAt) return;
    tapBuzz('selection');
  }, TAP_SETTLE_MS);
}

/**
 * Give every button, [role=button], link and [role=tab] a light haptic on tap.
 * Capture-phase listeners on the window, so they run before any component
 * handler and see the pointer-down that opens each tap. Components that already
 * fire a haptic in the same tap keep theirs and the global one stays silent.
 * Choices (`CHOICE_HAPTIC_SELECTOR`) get a selection tick on the same rule, and a
 * native <select> change does too.
 * Reduced motion and `data-haptic="off"` are honoured. Idempotent; returns the
 * uninstall function.
 */
export function installGlobalTapHaptics(): () => void {
  if (typeof window === 'undefined') return () => undefined;
  if (activeUninstall) return activeUninstall;
  window.addEventListener('pointerdown', onTapPointerDown, true);
  window.addEventListener('click', onTapClick, true);
  window.addEventListener('change', onNativeSelectChange, true);
  const uninstall = () => {
    window.removeEventListener('pointerdown', onTapPointerDown, true);
    window.removeEventListener('click', onTapClick, true);
    window.removeEventListener('change', onNativeSelectChange, true);
    tapStartedAt = null;
    activeUninstall = null;
  };
  activeUninstall = uninstall;
  return uninstall;
}
