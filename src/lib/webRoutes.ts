import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { NUTRIENTS, type NutrientId } from "../data/nutrients";
import { isValidKey, todayKey } from "./dates";

/** URL routing for the web build (plan W-01), with no dependency.
 *
 *  The reducer keeps its flag-composed "route" (view, search, portion, ...).
 *  This module maps that state to a path and a path back to a state, and the
 *  `useWebRouteSync` hook keeps the browser history and the reducer in step in
 *  both directions.
 *
 *  Scope: the web build at or above 768 px. A phone-width window and the
 *  native iOS shell keep their own navigation and never touch the URL. */

/** The narrowest width that gets URL routing. Matches the tablet layout (W-03). */
export const WEB_ROUTING_MIN_WIDTH = 768;

/** The "You" sub-pages that have their own URL. `signin` and `signup` are the
 *  same screen in its two modes. */
export const YOU_SECTIONS = [
  "account",
  "signin",
  "signup",
  "rhythm",
  "reminders",
  "timing",
  "education",
  "help",
] as const;
export type YouSection = (typeof YOU_SECTIONS)[number];

export type WebRoute =
  | { kind: "today" }
  | { kind: "day"; date: string }
  | { kind: "add" }
  | { kind: "trends" }
  /** Trends with the all-micronutrients page already open (the Today ring's tap). */
  | { kind: "micros" }
  | { kind: "nutrient"; nutrient: NutrientId }
  | { kind: "mike" }
  | { kind: "idea"; key: string }
  | { kind: "you"; section: YouSection | null };

/** The slice of AppState that decides the URL. */
export interface RouteStateSlice {
  view: string;
  selectedDate: string;
  searchOpen: boolean;
  customOpen: boolean;
  quickLogOpen: boolean;
  /** A portion editor is open. `editing` is true for an existing diary row. */
  portion: { editing: boolean } | null;
  nutrientDetail: NutrientId | null;
  /** A Trends page pushed from outside Trends (`/trends/micros`). */
  trendsPage?: TrendsPage | null;
  mealIdeaKey: string | null;
  signinMode: "signup" | "signin";
}

/** Trends pages a route can open on arrival. */
export type TrendsPage = "micros";
/** The path segment of the all-micronutrients page. No nutrient slug can match it. */
export const MICROS_SEGMENT = "micros";

/* ---------- nutrient slugs ---------- */

/** `vitaminB6` -> `vitamin-b6`, `folateDfe` -> `folate-dfe`. */
export function nutrientSlug(id: NutrientId): string {
  return id.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();
}

const SLUG_TO_NUTRIENT: ReadonlyMap<string, NutrientId> = new Map(
  NUTRIENTS.flatMap((n) => [
    [nutrientSlug(n.id), n.id] as const,
    // The raw id (`vitaminC`) is accepted too and rewritten to the slug.
    [n.id.toLowerCase(), n.id] as const,
  ]),
);

export function nutrientFromSlug(slug: string): NutrientId | null {
  return SLUG_TO_NUTRIENT.get(slug.toLowerCase()) ?? null;
}

/* ---------- parse / format ---------- */

const MIN_DAY_YEAR = 2000;
const MAX_KEY_LENGTH = 200;

function validIdeaKey(key: string): boolean {
  if (key.length < 1 || key.length > MAX_KEY_LENGTH) return false;
  // eslint-disable-next-line no-control-regex
  return !/[\u0000-\u001f\u007f]/.test(key);
}

function decodeSegment(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

export interface ParsedPath {
  /** The route to show. For an invalid path this is the nearest safe page. */
  route: WebRoute;
  /** False when the path was unknown or its identifier did not validate. */
  valid: boolean;
}

const TODAY: WebRoute = { kind: "today" };

/** Parse a location pathname. Never throws. Unknown paths fall back to Today;
 *  an unknown identifier under a known section falls back to that section's
 *  list page (`/trends/bogus` -> `/trends`). A date in the future or one that
 *  is not a real calendar day is invalid. */
export function parseWebPath(pathname: string, today: string = todayKey()): ParsedPath {
  const segments = (pathname || "/").split("/").filter((part) => part !== "");
  if (segments.length === 0) return { route: TODAY, valid: true };
  const head = (decodeSegment(segments[0]) ?? "").toLowerCase();
  const extra = (count: number) => segments.length > count;

  switch (head) {
    case "index.html":
      return { route: TODAY, valid: segments.length === 1 };
    case "day": {
      const date = segments[1] === undefined ? null : decodeSegment(segments[1]);
      if (date === null || extra(2) || !isValidKey(date) || Number(date.slice(0, 4)) < MIN_DAY_YEAR || date > today) {
        return { route: TODAY, valid: false };
      }
      return { route: date === today ? TODAY : { kind: "day", date }, valid: true };
    }
    case "add":
      return { route: { kind: "add" }, valid: !extra(1) };
    case "trends": {
      if (segments.length === 1) return { route: { kind: "trends" }, valid: true };
      const raw = decodeSegment(segments[1]);
      if (raw !== null && raw.toLowerCase() === MICROS_SEGMENT) {
        return extra(2) ? { route: { kind: "trends" }, valid: false } : { route: { kind: "micros" }, valid: true };
      }
      const nutrient = raw === null ? null : nutrientFromSlug(raw);
      if (!nutrient || extra(2)) return { route: { kind: "trends" }, valid: false };
      return { route: { kind: "nutrient", nutrient }, valid: true };
    }
    case "mike": {
      if (segments.length === 1) return { route: { kind: "mike" }, valid: true };
      const sub = (decodeSegment(segments[1]) ?? "").toLowerCase();
      const key = segments[2] === undefined ? null : decodeSegment(segments[2]);
      if (sub !== "idea" || key === null || extra(3) || !validIdeaKey(key)) {
        return { route: { kind: "mike" }, valid: false };
      }
      return { route: { kind: "idea", key }, valid: true };
    }
    case "you": {
      if (segments.length === 1) return { route: { kind: "you", section: null }, valid: true };
      const section = (decodeSegment(segments[1]) ?? "").toLowerCase();
      if (!(YOU_SECTIONS as readonly string[]).includes(section) || extra(2)) {
        return { route: { kind: "you", section: null }, valid: false };
      }
      return { route: { kind: "you", section: section as YouSection }, valid: true };
    }
    default:
      return { route: TODAY, valid: false };
  }
}

/** The canonical path of a route. */
export function formatWebRoute(route: WebRoute): string {
  switch (route.kind) {
    case "today":
      return "/";
    case "day":
      return `/day/${route.date}`;
    case "add":
      return "/add";
    case "trends":
      return "/trends";
    case "micros":
      return `/trends/${MICROS_SEGMENT}`;
    case "nutrient":
      return `/trends/${nutrientSlug(route.nutrient)}`;
    case "mike":
      return "/mike";
    case "idea":
      return `/mike/idea/${encodeURIComponent(route.key)}`;
    case "you":
      return route.section ? `/you/${route.section}` : "/you";
  }
}

/** The route the reducer state stands for. Transient overlays (the portion
 *  editor on a diary row, the Mike chat, query text, day-reward UI) have no
 *  URL of their own: they are described by the page underneath. Everything
 *  that adds food shares `/add`. */
export function routeForState(slice: RouteStateSlice, today: string = todayKey()): WebRoute {
  if (slice.searchOpen || slice.customOpen || slice.quickLogOpen || (slice.portion && !slice.portion.editing)) {
    return { kind: "add" };
  }
  if (slice.nutrientDetail && slice.view === "nutrients") {
    return { kind: "nutrient", nutrient: slice.nutrientDetail };
  }
  switch (slice.view) {
    case "nutrients":
      return slice.trendsPage === "micros" ? { kind: "micros" } : { kind: "trends" };
    case "recommendations":
    // `dailyPlan` has no screen of its own yet (see the W-01 report): its URL
    // is the Mike page it is entered from.
    case "dailyPlan":
      return { kind: "mike" };
    case "mealIdea":
      return slice.mealIdeaKey && validIdeaKey(slice.mealIdeaKey) ? { kind: "idea", key: slice.mealIdeaKey } : { kind: "mike" };
    case "preferences":
      return { kind: "you", section: null };
    case "signin":
      return { kind: "you", section: slice.signinMode === "signin" ? "signin" : "signup" };
    case "account":
    case "rhythm":
    case "reminders":
    case "timing":
    case "education":
    case "help":
      return { kind: "you", section: slice.view };
    default: {
      // Diary. "Today" is either day notion the app uses: the logical day
      // (after the day-cutoff hour) or the calendar day the reducer starts on.
      const calendarToday = localCalendarToday();
      if (slice.selectedDate === today || slice.selectedDate === calendarToday || !isValidKey(slice.selectedDate)) return TODAY;
      return { kind: "day", date: slice.selectedDate };
    }
  }
}

function localCalendarToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Two-level pages close back to the page they were opened from. */
function isDeepRoute(route: WebRoute): boolean {
  return route.kind === "add" || route.kind === "nutrient" || route.kind === "idea" || (route.kind === "you" && route.section !== null);
}

/** The canonical path for whatever a location holds (invalid -> its fallback). */
export function canonicalPath(pathname: string, today: string = todayKey()): string {
  return formatWebRoute(parseWebPath(pathname, today).route);
}

/* ---------- environment ---------- */

interface CapacitorLike {
  getPlatform?: () => string;
  isNativePlatform?: () => boolean;
}

/** True inside the native iOS (or any Capacitor) shell. Its URL is not a web
 *  address, so routing never runs there. */
export function isNativeShell(): boolean {
  if (typeof window === "undefined") return false;
  const cap = (window as unknown as { Capacitor?: CapacitorLike }).Capacitor;
  if (!cap) return false;
  try {
    if (typeof cap.isNativePlatform === "function" && cap.isNativePlatform()) return true;
    if (typeof cap.getPlatform === "function" && cap.getPlatform() !== "web") return true;
  } catch {
    return true;
  }
  return false;
}

function coarsePointer(): boolean {
  try {
    return typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  } catch {
    return false;
  }
}

function viewportIsWide(): boolean {
  // A phone turned sideways (short, touch) is not a wide desktop viewport.
  if (typeof window.innerHeight === "number" && window.innerHeight > 0 && window.innerHeight < 550 && coarsePointer()) {
    return false;
  }
  if (typeof window.matchMedia === "function") {
    try {
      return window.matchMedia(`(min-width: ${WEB_ROUTING_MIN_WIDTH}px)`).matches;
    } catch {
      // fall through to the plain width
    }
  }
  return typeof window.innerWidth === "number" && window.innerWidth >= WEB_ROUTING_MIN_WIDTH;
}

/** URL routing applies to a browser at tablet width or wider, never in the
 *  native shell. */
export function webRoutingAvailable(): boolean {
  if (typeof window === "undefined" || !window.location || !window.history) return false;
  return !isNativeShell() && viewportIsWide();
}

/* ---------- history writes ---------- */

interface RouteHistoryState {
  mike: 1;
  /** The canonical path this entry was pushed from, so closing a deep page
   *  can go Back instead of stacking a duplicate. */
  from?: string;
}

function readHistoryState(): Partial<RouteHistoryState> {
  const st = window.history.state as unknown;
  return typeof st === "object" && st !== null ? (st as Partial<RouteHistoryState>) : {};
}

/** Auth redirects land with tokens in the hash; never drop them. */
function hashIsAuthCallback(hash: string): boolean {
  return /(^#|&)(access_token|refresh_token|error_description|error_code)=/.test(hash);
}

function urlFor(target: string): string {
  const { pathname, search, hash } = window.location;
  const keepHash = pathname === target || hashIsAuthCallback(hash);
  return `${target}${search}${keepHash ? hash : ""}`;
}

function replaceUrl(target: string): void {
  try {
    window.history.replaceState({ ...readHistoryState(), mike: 1 }, "", urlFor(target));
  } catch {
    // Embedded web views can forbid history changes.
  }
}

function pushUrl(target: string, from: string): void {
  try {
    const st: RouteHistoryState = { mike: 1, from };
    window.history.pushState(st, "", urlFor(target));
  } catch {
    // ditto
  }
}

/* ---------- the hook ---------- */

export interface WebRouteSyncOptions {
  slice: RouteStateSlice;
  /** True while something owns the screen and the URL must stay untouched
   *  (first-run onboarding). */
  paused: boolean;
  /** Put the reducer on this route. Called for Back/Forward only. */
  apply: (route: WebRoute) => void;
}

/** Keep `history` and the reducer in step.
 *
 *  - state -> URL: when the route the state stands for changes, push an entry.
 *    Closing a deep page (`/add`, a nutrient, an idea, a You page) goes Back
 *    when the previous entry is where it was opened from, so Add / close does
 *    not grow the stack. The first sync after load, or after the routing
 *    turns on, replaces instead of pushing.
 *  - URL -> state: on `popstate` the path is parsed and applied. Unknown
 *    paths are rewritten to their safe fallback. */
export function useWebRouteSync({ slice, paused, apply }: WebRouteSyncOptions): void {
  const [available, setAvailable] = useState(webRoutingAvailable);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const update = () => setAvailable(webRoutingAvailable());
    let mql: MediaQueryList | null = null;
    if (typeof window.matchMedia === "function") {
      try {
        mql = window.matchMedia(`(min-width: ${WEB_ROUTING_MIN_WIDTH}px)`);
      } catch {
        mql = null;
      }
    }
    if (mql && typeof mql.addEventListener === "function") mql.addEventListener("change", update);
    window.addEventListener("resize", update);
    update();
    return () => {
      if (mql && typeof mql.removeEventListener === "function") mql.removeEventListener("change", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  const active = available && !paused;
  const today = todayKey();
  const route = routeForState(slice, today);
  const target = active ? formatWebRoute(route) : null;

  const latest = useRef({ target, route, apply, today });
  useLayoutEffect(() => {
    latest.current = { target, route, apply, today };
  });
  const synced = useRef(false);
  const backPending = useRef<number | null>(null);

  const reconcile = (first: boolean, allowBack = true): void => {
    const wanted = latest.current.target;
    if (wanted == null) return;
    const here = canonicalPath(window.location.pathname, latest.current.today);
    if (first || here === wanted) {
      if (window.location.pathname !== wanted) replaceUrl(wanted);
      return;
    }
    const st = readHistoryState();
    if (allowBack && st.mike === 1 && st.from === wanted && window.history.length > 1 &&
        isDeepRoute(parseWebPath(here, latest.current.today).route) &&
        !isDeepRoute(parseWebPath(wanted, latest.current.today).route)) {
      // Closing a deep page: step Back to the entry it was opened from.
      backPending.current = window.setTimeout(() => {
        // Safety net: if no popstate arrives, fall back to a plain push.
        backPending.current = null;
        reconcile(false, false);
      }, 600);
      try {
        window.history.back();
        return;
      } catch {
        window.clearTimeout(backPending.current);
        backPending.current = null;
      }
    }
    pushUrl(wanted, here);
  };

  useEffect(() => {
    if (!active || target == null) {
      synced.current = false;
      return;
    }
    if (backPending.current != null) return; // the pending popstate will reconcile
    reconcile(!synced.current);
    synced.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, target]);

  // The Back safety-net timer must not outlive the hook: drop it on unmount.
  // It is deliberately kept across `active` changes, since it is what
  // reconciles the URL if routing switches back on mid-Back.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const cancelBackPending = () => {
    if (backPending.current == null) return;
    window.clearTimeout(backPending.current);
    backPending.current = null;
  };
  useEffect(() => cancelBackPending, []);

  useEffect(() => {
    if (!active) return;
    const onPop = () => {
      if (backPending.current != null) {
        // Our own Back finished; the state may have moved on meanwhile.
        window.clearTimeout(backPending.current);
        backPending.current = null;
        reconcile(false);
        return;
      }
      const { today: now, target: current, apply: applyRoute } = latest.current;
      const parsed = parseWebPath(window.location.pathname, now);
      const wanted = formatWebRoute(parsed.route);
      if (wanted !== current) applyRoute(parsed.route);
      if (window.location.pathname !== wanted) replaceUrl(wanted);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
}
