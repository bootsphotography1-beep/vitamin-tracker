/**
 * Haptic feedback kinds, mapped from 05-flow-motion.png (Haptics panel):
 * - light:     primary CTA, toggles
 * - medium:    open Log sheet (+), account created
 * - selection: option cards, mood faces, pace chips, ruler steps
 * - success:   food logged, check-in saved, Mike "Add"
 * - warning:   recoverable problem the user should notice
 * Scrolling, tab switches, back, card taps and "low" nutrients never buzz.
 */
export type HapticKind = 'light' | 'medium' | 'selection' | 'success' | 'warning';

/**
 * Subset of the `@capacitor/haptics` plugin surface we call. The plugin is
 * registered natively on iOS and exposed as `window.Capacitor.Plugins.Haptics`,
 * so no npm import is needed here (same bridge pattern as nativeNotifications.ts).
 */
interface HapticsPlugin {
  impact(options: { style: 'LIGHT' | 'MEDIUM' | 'HEAVY' }): Promise<void>;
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
}

/** A short tick, in milliseconds, for the browser fallback. */
const WEB_FALLBACK_MS = 10;

function webVibrate(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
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
  if (prefersReducedMotion()) return;
  const plugin = hapticsPlugin();
  if (!plugin) {
    if (options.webFallback) webVibrate();
    return;
  }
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
