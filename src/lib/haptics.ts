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
  getPlatform?: () => string;
  Plugins?: Record<string, unknown>;
}

function hapticsPlugin(): HapticsPlugin | null {
  if (typeof window === 'undefined') return null;
  try {
    const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
    if (cap?.getPlatform?.() === 'web') return null;
    const candidate = cap?.Plugins?.Haptics;
    return candidate && typeof candidate === 'object' ? (candidate as HapticsPlugin) : null;
  } catch {
    return null;
  }
}

export function hasNativeHaptics(): boolean {
  return hapticsPlugin() !== null;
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
  if (Date.now() < pressFeedbackUntil) return;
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
 * firing one. Call it synchronously before scheduling a sound cue's transient.
 * False means the press already buzzed, so skip the scheduled feedback.
 */
export function markHapticFired(): boolean {
  if (Date.now() < pressFeedbackUntil) return false;
  lastFiredAt = Date.now();
  return true;
}

/** The global buzz for a tap (light, or selection for a choice). Unlike `haptic()`
 *  it leaves `lastFiredAt` alone, so it never makes the next tap look already buzzed. */
function tapBuzz(kind: HapticKind = 'light'): boolean {
  if (prefersReducedMotion()) return false;
  const plugin = hapticsPlugin();
  if (!plugin) return false;
  playNative(plugin, kind);
  return true;
}

/** Taps that get the global light buzz. */
export const TAP_HAPTIC_SELECTOR = 'button, [role="button"], a[href], [role="tab"], [role="menuitem"], input[type="button"], input[type="submit"], input[type="reset"]';
/** Choices that get the global selection tick instead of the light buzz: dropdown
 *  options (MikeSelect and MikeMultiSelect, even when they are buttons), menu and
 *  segmented radios, switches, and native checkbox and radio inputs. A label tap
 *  reaches its input as a second click, which the same check covers. */
export const CHOICE_HAPTIC_SELECTOR =
  '[role="option"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="radio"], [role="checkbox"], [role="switch"], input[type="checkbox"], input[type="radio"]';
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

const PRESS_GUARD_MS = 48;
const BLOCKED = TAP_HAPTIC_OPT_OUT_SELECTOR + ', :disabled, [disabled], [aria-disabled="true"], [inert]';
let pressFeedbackUntil = -Infinity;
let activeUninstall: (() => void) | null = null;

function controlFor(target: EventTarget | null): Element | null {
  if (!(target instanceof Element) || target.closest(BLOCKED)) return null;
  if (target.closest('textarea, select, [contenteditable="true"]')) return null;
  const control = target.closest(TAP_HAPTIC_SELECTOR + ', ' + CHOICE_HAPTIC_SELECTOR);
  return target.closest('input') && control !== target ? null : control;
}

// A stationary finger over a scrollable list may still start a pan. In those
// areas wait for release; on fixed controls the press can fire while held.
function canDrag(control: Element): boolean {
  if (control.closest('[data-haptic="release"], [draggable="true"], [aria-grabbed], [role="slider"]')) return true;
  for (let el = control.parentElement; el; el = el.parentElement) {
    if (el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth) continue;
    const style = getComputedStyle(el);
    if (el === document.scrollingElement || /auto|scroll/.test(style.overflowX + style.overflowY)) return true;
  }
  return false;
}

interface Press {
  control: Element;
  id: number;
  x: number;
  y: number;
  start: number;
  cancelled: boolean;
  buzzed: boolean;
  released: boolean;
}
let press: Press | undefined;
let guardTimer: number | undefined;

function buzzPress(p: Press): void {
  if (p.buzzed || p.cancelled || lastFiredAt >= p.start || !p.control.isConnected || p.control.closest(BLOCKED)) return;
  p.buzzed = tapBuzz(p.control.matches(CHOICE_HAPTIC_SELECTOR) ? 'selection' : 'light');
  if (p.buzzed && p.released) pressFeedbackUntil = Date.now() + TAP_SETTLE_MS;
}

function cancelPress(): void {
  window.clearTimeout(guardTimer);
  if (press) press.cancelled = true;
}

function onTapPointerDown(event: PointerEvent): void {
  cancelPress();
  pressFeedbackUntil = -Infinity;
  if (event.isPrimary === false || event.button > 0 || !hasNativeHaptics()) return;
  const control = controlFor(event.target);
  if (!control) { press = undefined; return; }
  const p: Press = { control, id: event.pointerId, x: event.clientX, y: event.clientY,
    start: Date.now(), cancelled: false, buzzed: false, released: false };
  press = p;
  guardTimer = window.setTimeout(() => {
    if (!canDrag(control)) buzzPress(p);
  }, PRESS_GUARD_MS);
}

function onPointerMove(event: PointerEvent): void {
  if (!press || press.cancelled || press.released || event.pointerId !== press.id) return;
  if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) cancelPress();
}

function onPointerUp(event: PointerEvent): void {
  const p = press;
  if (!p || event.pointerId !== p.id) return;
  onPointerMove(event);
  p.released = true;
  window.clearTimeout(guardTimer);
  if (p.cancelled) return;
  if (p.buzzed) pressFeedbackUntil = Date.now() + TAP_SETTLE_MS;
  // Let synchronous release handlers claim the press, even without a click.
  else guardTimer = window.setTimeout(() => buzzPress(p), 0);
}

function onTapClick(event: Event): void {
  const control = controlFor(event.target);
  if (!control) return;
  const now = Date.now();
  const p = press?.control === control && now - press.start <= POINTER_TAP_MAX_MS ? press : undefined;
  if (p) {
    window.clearTimeout(guardTimer);
    press = undefined;
    if (p.cancelled) return;
    if (p.buzzed) {
      pressFeedbackUntil = now + TAP_SETTLE_MS;
      return;
    }
  }
  const start = p?.start ?? now - KEYBOARD_TAP_WINDOW_MS;
  const choice = control.matches(CHOICE_HAPTIC_SELECTOR);
  setTimeout(() => {
    if (lastFiredAt >= start) return;
    // A quick release can beat an async component confirmation by one frame.
    if (tapBuzz(choice ? 'selection' : 'light') && p?.released) pressFeedbackUntil = Date.now() + TAP_SETTLE_MS;
  }, p?.released ? 0 : TAP_SETTLE_MS);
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
  if (target.closest(BLOCKED)) return;

  setTimeout(() => {
    if (lastFiredAt >= changeAt) return;
    tapBuzz('selection');
  }, TAP_SETTLE_MS);
}

/**
 * Arm feedback on pointer-down. Scrollable and data-haptic="release" regions
 * wait for a stationary release. Keyboard and VoiceOver clicks work on their
 * own. Bespoke handlers and sound cues share the press's single impact.
 */
export function installGlobalTapHaptics(): () => void {
  if (typeof window === 'undefined') return () => undefined;
  if (activeUninstall) return activeUninstall;
  window.addEventListener('pointerdown', onTapPointerDown, true);
  window.addEventListener('pointermove', onPointerMove, true);
  window.addEventListener('pointerup', onPointerUp, true);
  window.addEventListener('pointercancel', cancelPress, true);
  window.addEventListener('scroll', cancelPress, true);
  window.addEventListener('blur', cancelPress);
  window.addEventListener('click', onTapClick, true);
  window.addEventListener('change', onNativeSelectChange, true);
  const uninstall = () => {
    window.removeEventListener('pointerdown', onTapPointerDown, true);
    window.removeEventListener('pointermove', onPointerMove, true);
    window.removeEventListener('pointerup', onPointerUp, true);
    window.removeEventListener('pointercancel', cancelPress, true);
    window.removeEventListener('scroll', cancelPress, true);
    window.removeEventListener('blur', cancelPress);
    window.removeEventListener('click', onTapClick, true);
    window.removeEventListener('change', onNativeSelectChange, true);
    cancelPress();
    press = undefined;
    pressFeedbackUntil = -Infinity;
    activeUninstall = null;
  };
  activeUninstall = uninstall;
  return uninstall;
}
