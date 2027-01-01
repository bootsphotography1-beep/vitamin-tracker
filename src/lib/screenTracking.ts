/**
 * Screen and session analytics for Mike: which screens people use, how long
 * they stay on each, when in the day they open the app, and which screen they
 * were on when they left.
 *
 * Privacy (matches the policy's product-analytics section): only screen names,
 * durations and coarse local time are sent. No food names, diary contents,
 * typed text or health values, and no autocapture, replay or heatmaps.
 *
 * Events
 *  - `$pageview`        each screen change. `$pathname` is `/app/<screen>`, so
 *                       PostHog Paths, Web analytics and funnels work on it.
 *  - `tab_viewed`       each primary tab switch with stable tab name (`today`,
 *                       `trends`, `train`, `mike`, `settings`).
 *  - `screen_exited`    the screen just left, with `seconds` on it and
 *                       `next_screen` ("background" when the app was closed).
 *  - `app_opened`       cold start or return from the background.
 *  - `app_foregrounded` foreground session start (cold start or resume from
 *                       background) with `away_seconds` on resume.
 *  - `app_backgrounded` the app left the foreground: `last_screen`,
 *                       `foreground_seconds`, `duration_seconds` (active
 *                       in-app time only, excluding backgrounded time), and
 *                       `screens_viewed` this visit.
 */
import { sessionBuckets } from "./retention";
import {
  analyticsRelease, canPersistAnalyticsVisit, detectAnalyticsPlatform,
  getAnalyticsDistinctId, onAnalyticsIdentityChange, trackEvent,
} from "./analytics";
import { recordAppOpenHour } from "./dailyReminder";

const LAUNCH_KEY = "mike:analytics-launches:v1";
const VISITS_KEY = "mike:pending-visits:v1";
const CHECKPOINT_MS = 5_000;

/** Ignore sub-second flicker (a screen replaced within one render pass). */
const MIN_COUNTED_MS = 300;

let baseScreen: string | null = null;
/** The only extra screen property: how the app is laid out. Kept explicit so
 *  nothing health-related (such as which nutrient a detail page shows) can ride along. */
export interface ScreenProps {
  layout?: "phone" | "desktop";
}

let baseProps: ScreenProps = {};
const overlays: Array<{ id: number; screen: string; props: ScreenProps }> = [];
let overlaySeq = 0;

let current: string | null = null;
let currentProps: ScreenProps = {};
let activeTab: string | null = null;
let pendingTab: { tab: string; layout?: "phone" | "desktop" } | null = null;
let enteredAt = 0;
let foregroundAt = 0;
let screensThisVisit = 0;
let backgroundedAt: number | null = null;
let started = false;
let removeLifecycleListeners: (() => void) | null = null;
let checkpointTimer: ReturnType<typeof setInterval> | undefined;

interface Visit {
  owner: string;
  start: number;
  at: number;
  release: ReturnType<typeof analyticsRelease>;
  duration: number;
  views: number;
  screen: string | null;
  layout?: ScreenProps["layout"];
  screenSeconds: number;
}

// An iOS app has one webview. Browser tabs must never recover a sibling's
// still-running visit. Keep closed visits until the deferred SDK accepts them.
let pending: Visit[] = [];
function visitStorage() {
  return detectAnalyticsPlatform() === "web" ? sessionStorage : localStorage;
}

function persistVisits() {
  try {
    if (pending.length) visitStorage().setItem(VISITS_KEY, JSON.stringify(pending));
    else visitStorage().removeItem(VISITS_KEY);
  } catch { /* Storage can be unavailable. */ }
}

function checkpoint(): Visit | undefined {
  if (!foregroundAt || backgroundedAt !== null) return;
  const at = now();
  const persist = canPersistAnalyticsVisit();
  const visit: Visit = {
    owner: persist ? getAnalyticsDistinctId() : "", start: foregroundAt, at, release: analyticsRelease(),
    duration: seconds(Math.max(0, at - foregroundAt)), views: screensThisVisit,
    screen: current, layout: currentProps.layout,
    screenSeconds: current ? seconds(Math.max(0, at - enteredAt)) : 0,
  };
  if (persist) {
    pending = [...pending.filter(v => v.start !== foregroundAt), visit].slice(-32);
  } else {
    pending = [];
  }
  persistVisits();
  return visit;
}

function finishVisit(visit: Visit, recovered: boolean) {
  const { at, release, screen, layout, duration, views, screenSeconds } = visit;
  if (screen && screenSeconds >= MIN_COUNTED_MS / 1000) {
    trackEvent("screen_exited", {
      screen, layout, seconds: screenSeconds, next_screen: "background", recovered: recovered || undefined,
    }, { at, release });
  }
  trackEvent("app_backgrounded", {
    last_screen: screen, layout, foreground_seconds: duration,
    duration_seconds: duration, screens_viewed: views, recovered: recovered || undefined,
  }, {
    at, release, onCaptured: () => {
      pending = pending.filter(v => v !== visit);
      persistVisits();
    },
  });
}

function recoverVisits() {
  pending = [];
  try {
    const saved: unknown = JSON.parse(visitStorage().getItem(VISITS_KEY) ?? "[]");
    if (canPersistAnalyticsVisit() && Array.isArray(saved)) {
      const owner = getAnalyticsDistinctId();
      pending = saved.slice(-32).filter((v: Visit) =>
        v?.owner === owner && Number.isFinite(v.start) && Number.isFinite(v.at) &&
        v.start > 0 && v.start <= v.at && v.at <= now() && v.duration === seconds(v.at - v.start) &&
        Number.isInteger(v.views) && v.views >= 0 && Number.isFinite(v.screenSeconds) &&
        v.screenSeconds >= 0 && v.screenSeconds <= v.duration &&
        (v.screen === null || (typeof v.screen === "string" && /^[a-z_][a-z0-9_-]{0,63}$/.test(v.screen))) &&
        (v.layout === undefined || v.layout === "phone" || v.layout === "desktop") &&
        typeof v.release?.$app_build === "string" && /^[\w.+-]{1,24}$/.test(v.release.$app_build) &&
        typeof v.release.app_version === "string" && /^[\w.+-]{1,24}$/.test(v.release.app_version)
      );
    }
  } catch { /* Ignore corrupt or unavailable storage. */ }
  persistVisits();
  for (const visit of pending) finishVisit(visit, true);
}

function now(): number {
  return Date.now();
}

function pathFor(screen: string): string {
  return `/app/${screen}`;
}

function urlFor(screen: string): string {
  const origin = typeof window !== "undefined" && window.location?.origin && window.location.origin !== "null"
    ? window.location.origin
    : "https://app.mike";
  return `${origin}${pathFor(screen)}`;
}

function effective(): { screen: string | null; props: ScreenProps } {
  const top = overlays[overlays.length - 1];
  if (top) return { screen: top.screen, props: top.props };
  return { screen: baseScreen, props: baseProps };
}

function seconds(ms: number): number {
  return Math.round(ms / 100) / 10;
}

function exitCurrent(next: string): void {
  if (!current) return;
  const spent = now() - enteredAt;
  if (spent >= MIN_COUNTED_MS) {
    trackEvent("screen_exited", {
      screen: current,
      layout: currentProps.layout,
      seconds: seconds(spent),
      next_screen: next,
    });
  }
}

function enter(screen: string, props: ScreenProps, previous: string | null): void {
  current = screen;
  currentProps = props;
  enteredAt = now();
  screensThisVisit += 1;
  checkpoint();
  trackEvent("$pageview", {
    $current_url: urlFor(screen),
    $pathname: pathFor(screen),
    $screen_name: screen,
    title: screen,
    screen,
    layout: props.layout,
    previous_screen: previous,
  });
}

function sync(): void {
  if (backgroundedAt != null) return; // resumes on foreground
  const next = effective();
  if (!next.screen || next.screen === current) {
    if (next.screen) currentProps = next.props;
    return;
  }
  const previous = current;
  exitCurrent(next.screen);
  enter(next.screen, next.props, previous);
}

/** The screen on top right now (an overlay, else the base screen), for crash reports. Screen names
 *  are stable route names only (`today`, `settings`): never a food, nutrient or other user value. */
export function getCurrentScreen(): string | null {
  return effective().screen ?? current;
}

/** The screen the app shell shows (tab, settings page, onboarding step…). */
export function setBaseScreen(screen: string | null, props: ScreenProps = {}): void {
  baseScreen = screen;
  baseProps = props;
  sync();
}

/** Report the active primary tab with a stable name (`today`, `trends`,
 *  `train`, `mike`, `settings`). Deduplicated so re-renders, StrictMode and
 *  opening/closing modals on the same tab never double-count. */
export function setActiveTab(tab: string | null, layout?: "phone" | "desktop"): void {
  if (!tab) return;
  if (backgroundedAt != null) {
    pendingTab = { tab, layout };
    return;
  }
  pendingTab = null;
  if (tab === activeTab) return;
  const previousTab = activeTab;
  activeTab = tab;
  trackEvent("tab_viewed", {
    tab,
    previous_tab: previousTab,
    layout,
  });
}

/** A pushed page or sheet on top of the base screen. Returns its remover. */
export function pushOverlayScreen(screen: string, props: ScreenProps = {}): () => void {
  const id = ++overlaySeq;
  overlays.push({ id, screen, props });
  sync();
  return () => {
    const index = overlays.findIndex((entry) => entry.id === id);
    if (index >= 0) overlays.splice(index, 1);
    sync();
  };
}

/** One app open: a cold start, or a return from the background after `awayMs`. */
export interface AppOpenInfo {
  cold: boolean;
  awayMs: number | null;
}

const appOpenListeners = new Set<(info: AppOpenInfo) => void>();

/** Hear about every app open (sessionPaywall.ts counts signed-in sessions with it). */
export function onAppOpen(listener: (info: AppOpenInfo) => void): () => void {
  appOpenListeners.add(listener);
  return () => {
    appOpenListeners.delete(listener);
  };
}

function readLaunches(): { count: number; firstAt: number } {
  try {
    const raw = JSON.parse(localStorage.getItem(LAUNCH_KEY) ?? "null") as { count?: unknown; firstAt?: unknown } | null;
    const count = typeof raw?.count === "number" && raw.count >= 0 ? raw.count : 0;
    const firstAt = typeof raw?.firstAt === "number" && raw.firstAt > 0 ? raw.firstAt : now();
    return { count, firstAt };
  } catch {
    return { count: 0, firstAt: now() };
  }
}

function recordOpen(cold: boolean, awayMs: number | null): void {
  const launches = readLaunches();
  const next = { count: launches.count + 1, firstAt: launches.firstAt };
  try {
    localStorage.setItem(LAUNCH_KEY, JSON.stringify(next));
  } catch {
    // Storage can be unavailable; the event still goes out.
  }
  recordAppOpenHour(new Date(now()));
  foregroundAt = now();
  screensThisVisit = 0;
  checkpoint();
  if (canPersistAnalyticsVisit()) checkpointTimer = setInterval(checkpoint, CHECKPOINT_MS);
  if (cold || (awayMs ?? 0) >= 30 * 60_000) {
    trackEvent("session_started", sessionBuckets(now(), next.firstAt));
  }
  trackEvent("app_opened", {
    cold_start: cold,
    open_count: next.count,
    days_since_first_open: Math.floor((now() - next.firstAt) / 86_400_000),
    ...(awayMs != null ? { away_minutes: Math.round(awayMs / 60_000) } : {}),
  });
  trackEvent("app_foregrounded", {
    cold_start: cold,
    open_count: next.count,
    ...(awayMs != null ? { away_seconds: seconds(Math.max(0, awayMs)) } : {}),
  });
  for (const listener of [...appOpenListeners]) {
    try {
      listener({ cold, awayMs });
    } catch {
      // A listener must never break lifecycle tracking.
    }
  }
}

function onHidden(): void {
  if (backgroundedAt != null) return;
  const hiddenAt = now();
  clearInterval(checkpointTimer);
  const visit = checkpoint();
  backgroundedAt = hiddenAt;
  foregroundAt = 0;
  current = null;
  if (visit) finishVisit(visit, false);
}

function onVisible(): void {
  if (backgroundedAt == null) return;
  const away = Math.max(0, now() - backgroundedAt);
  backgroundedAt = null;
  recordOpen(false, away);
  sync();
  if (pendingTab) {
    const next = pendingTab;
    pendingTab = null;
    setActiveTab(next.tab, next.layout);
  }
}

/** Start lifecycle tracking once, at boot. Safe to call more than once. */
export function startScreenTracking(): void {
  if (started || typeof document === "undefined") return;
  started = true;
  recoverVisits();
  const offIdentity = onAnalyticsIdentityChange(checkpoint);
  if (document.visibilityState === "hidden") {
    // Launched while hidden: don't accrue foreground time until visible.
    backgroundedAt = now();
  } else {
    recordOpen(true, null);
  }
  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") onHidden();
    else onVisible();
  };
  const onPageShow = () => {
    if (document.visibilityState !== "hidden") onVisible();
  };
  const onNativeLifecycle = (event: Event) => {
    const state = (event as CustomEvent<{ state?: unknown }>).detail?.state;
    if (state === "background") onHidden();
    else if (state === "foreground") onVisible();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  // Safari/WKWebView may skip visibilitychange when the page is torn down.
  window.addEventListener("pagehide", onHidden);
  window.addEventListener("pageshow", onPageShow);
  // Native iOS SceneDelegate lifecycle bridge (deduped via backgroundedAt guard).
  window.addEventListener("mike:app-lifecycle", onNativeLifecycle);
  removeLifecycleListeners = () => {
    clearInterval(checkpointTimer);
    offIdentity();
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("pagehide", onHidden);
    window.removeEventListener("pageshow", onPageShow);
    window.removeEventListener("mike:app-lifecycle", onNativeLifecycle);
  };
}

/** Test-only reset of module state. */
export function resetScreenTrackingForTests(): void {
  removeLifecycleListeners?.();
  removeLifecycleListeners = null;
  baseScreen = null;
  baseProps = {};
  overlays.length = 0;
  overlaySeq = 0;
  current = null;
  currentProps = {};
  activeTab = null;
  pendingTab = null;
  enteredAt = 0;
  foregroundAt = 0;
  screensThisVisit = 0;
  backgroundedAt = null;
  started = false;
  pending = [];
}
