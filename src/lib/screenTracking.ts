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
 *  - `screen_exited`    the screen just left, with `seconds` on it and
 *                       `next_screen` ("background" when the app was closed).
 *  - `app_opened`       cold start or return from the background.
 *  - `app_backgrounded` the app left the foreground: `last_screen`,
 *                       `foreground_seconds` and `screens_viewed` this visit.
 */
import { trackEvent } from "./analytics";
import { recordAppOpenHour } from "./dailyReminder";

const LAUNCH_KEY = "mike:analytics-launches:v1";

/** Ignore sub-second flicker (a screen replaced within one render pass). */
const MIN_COUNTED_MS = 300;

let baseScreen: string | null = null;
/** The only extra screen properties: how the app is laid out and which
 *  nutrient a detail page shows. Kept explicit so nothing else can ride along. */
export interface ScreenProps {
  layout?: "phone" | "desktop";
  nutrient?: string;
}

let baseProps: ScreenProps = {};
const overlays: Array<{ id: number; screen: string; props: ScreenProps }> = [];
let overlaySeq = 0;

let current: string | null = null;
let currentProps: ScreenProps = {};
let enteredAt = 0;
let foregroundAt = 0;
let screensThisVisit = 0;
let backgroundedAt: number | null = null;
let started = false;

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
      nutrient: currentProps.nutrient,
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
  trackEvent("$pageview", {
    $current_url: urlFor(screen),
    $pathname: pathFor(screen),
    $screen_name: screen,
    title: screen,
    screen,
    layout: props.layout,
    nutrient: props.nutrient,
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

/** The screen the app shell shows (tab, settings page, onboarding step…). */
export function setBaseScreen(screen: string | null, props: ScreenProps = {}): void {
  baseScreen = screen;
  baseProps = props;
  sync();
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
  trackEvent("app_opened", {
    cold_start: cold,
    open_count: next.count,
    days_since_first_open: Math.floor((now() - next.firstAt) / 86_400_000),
    ...(awayMs != null ? { away_minutes: Math.round(awayMs / 60_000) } : {}),
  });
}

function onHidden(): void {
  if (backgroundedAt != null) return;
  exitCurrent("background");
  trackEvent("app_backgrounded", {
    last_screen: current,
    layout: currentProps.layout,
    foreground_seconds: seconds(now() - foregroundAt),
    screens_viewed: screensThisVisit,
  });
  backgroundedAt = now();
  current = null;
}

function onVisible(): void {
  if (backgroundedAt == null) return;
  const away = now() - backgroundedAt;
  backgroundedAt = null;
  recordOpen(false, away);
  sync();
}

/** Start lifecycle tracking once, at boot. Safe to call more than once. */
export function startScreenTracking(): void {
  if (started || typeof document === "undefined") return;
  started = true;
  recordOpen(true, null);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") onHidden();
    else onVisible();
  });
  // Safari/WKWebView may skip visibilitychange when the page is torn down.
  window.addEventListener("pagehide", onHidden);
  window.addEventListener("pageshow", () => {
    if (document.visibilityState !== "hidden") onVisible();
  });
}

/** Test-only reset of module state. */
export function resetScreenTrackingForTests(): void {
  baseScreen = null;
  baseProps = {};
  overlays.length = 0;
  overlaySeq = 0;
  current = null;
  currentProps = {};
  enteredAt = 0;
  foregroundAt = 0;
  screensThisVisit = 0;
  backgroundedAt = null;
  started = false;
}
