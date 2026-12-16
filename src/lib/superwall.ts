/**
 * Mike — Superwall Capacitor bridge (native iOS `MikeSuperwall` plugin).
 *
 * Follows this repo's `window.Capacitor` pattern (`nativeAuth.ts`,
 * `nativeSpeech.ts`) with no root `@capacitor/core` dependency, so web builds
 * stay clean: every call is a typed, safe no-op / fallback outside the native
 * iOS shell.
 *
 * Privacy rules:
 *  - `identify` only ever receives a UUID (never emails or local `acct-…` ids).
 *  - User attributes are a strict allowlist (`foundingMember`, `signedIn`,
 *    `diet`, `onboardingFinished`) — no email, no name, no health data.
 *  - Superwall analytics event params are filtered to a primitive, non-health
 *    allowlist before they reach PostHog.
 */

import { SUPERWALL_EVENT_PARAM_ALLOWLIST, trackEvent, type AnalyticsEventName } from "./analytics";
import { isNativeIOS } from "./nativeAuth";
import { isUuid } from "./sync/types";

export const MIKE_SUPERWALL_PLUGIN_NAME = "MikeSuperwall";

export type SuperwallPlacement = "ask_mike" | "ai_food_scan";
export type SuperwallRegisterOutcome = "unlocked" | "paywall_declined" | "skipped" | "error";

export interface SuperwallRegisterResult {
  result: SuperwallRegisterOutcome;
  reason?: string;
  message?: string;
}

export interface SuperwallSubscriptionStatus {
  active: boolean;
  entitlements: string[];
}

export interface SuperwallRestoreResult {
  status: "restored" | "failed" | "unavailable";
  active: boolean;
  entitlements: string[];
  message?: string;
}

export const SUPERWALL_ANALYTICS_EVENTS = [
  "paywall_open",
  "paywall_close",
  "transaction_start",
  "transaction_complete",
  "transaction_abandon",
  "subscription_start",
  "free_trial_start",
  "restore_complete",
] as const;

export type SuperwallAnalyticsEventName = (typeof SUPERWALL_ANALYTICS_EVENTS)[number];

export interface SuperwallUserAttributes {
  foundingMember: boolean;
  signedIn: boolean;
  diet: string;
  onboardingFinished: boolean;
}

export interface SuperwallPluginListenerHandle {
  remove: () => Promise<void> | void;
}

export interface MikeSuperwallPlugin {
  identify(options: { userId: string }): Promise<void>;
  reset(): Promise<void>;
  register(options: { placement: string; params?: Record<string, unknown> }): Promise<SuperwallRegisterResult>;
  getSubscriptionStatus(): Promise<SuperwallSubscriptionStatus>;
  setUserAttributes(options: { attributes: Record<string, string | number | boolean | null> }): Promise<void>;
  restorePurchases(): Promise<{ status: "restored" | "failed"; active: boolean; entitlements: string[]; message?: string }>;
  addListener?(
    eventName: "subscriptionStatusChange",
    listenerFunc: (data: SuperwallSubscriptionStatus) => void,
  ): Promise<SuperwallPluginListenerHandle> | SuperwallPluginListenerHandle;
  addListener?(
    eventName: "superwallEvent",
    listenerFunc: (data: { name: string; params?: Record<string, unknown> }) => void,
  ): Promise<SuperwallPluginListenerHandle> | SuperwallPluginListenerHandle;
}

interface CapacitorGlobal {
  getPlatform?: () => string;
  isNativePlatform?: () => boolean;
  Plugins?: Record<string, unknown>;
  registerPlugin?: <T>(name: string) => T;
}

function capacitorGlobal(): CapacitorGlobal | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor ?? null;
}

/** True inside the native Capacitor shell (platform "ios" or Capacitor's own
 *  native-platform flag). Always false on the web. */
function isNativeRuntime(): boolean {
  if (typeof window === "undefined") return false;
  if (isNativeIOS()) return true;
  try {
    return capacitorGlobal()?.isNativePlatform?.() === true;
  } catch {
    return false;
  }
}

/** Persisted last identified Superwall user UUID so repeated launches,
 *  StrictMode double-mounts and token refreshes do not re-identify the same user. */
export const SUPERWALL_IDENTIFIED_ID_KEY = "mike:superwall-identified-id:v1";

/** The `MikeSuperwall` plugin registered on demand (when `Plugins` injection
 *  is absent); cleared by `resetSuperwallForTests()`. */
let registeredPlugin: MikeSuperwallPlugin | null = null;
let identifiedUserId: string | null = null;
let identifyingUserId: string | null = null;
let identifiedHydrated = false;
let persistedSuperwallInStorage = false;

function readStoredSuperwallId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SUPERWALL_IDENTIFIED_ID_KEY);
    return raw && isUuid(raw.trim()) ? raw.trim() : null;
  } catch {
    return null;
  }
}

function writeStoredSuperwallId(userId: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(SUPERWALL_IDENTIFIED_ID_KEY, userId);
    return true;
  } catch {
    return false;
  }
}

function removeStoredSuperwallId(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(SUPERWALL_IDENTIFIED_ID_KEY);
  } catch {
    // Restricted storage context.
  }
}

function hydrateSuperwallIdentityOnce(): void {
  if (identifiedHydrated) return;
  identifiedHydrated = true;
  const stored = readStoredSuperwallId();
  identifiedUserId = stored;
  persistedSuperwallInStorage = stored !== null;
}

/** Return the last Superwall user UUID identified on this device, if any. */
export function getIdentifiedSuperwallUserId(): string | null {
  hydrateSuperwallIdentityOnce();
  return identifiedUserId;
}

/** Typed `MikeSuperwall` plugin handle on native iOS, or null on web. */
export function getNativeSuperwallPlugin(): MikeSuperwallPlugin | null {
  if (typeof window === "undefined") return null;
  if (!isNativeRuntime()) return null;
  const cap = capacitorGlobal();
  if (!cap) return null;

  const existing = cap.Plugins?.[MIKE_SUPERWALL_PLUGIN_NAME];
  if (existing && typeof existing === "object") {
    return existing as MikeSuperwallPlugin;
  }

  if (!registeredPlugin && typeof cap.registerPlugin === "function") {
    try {
      const plugin = cap.registerPlugin<MikeSuperwallPlugin>(MIKE_SUPERWALL_PLUGIN_NAME);
      if (plugin && typeof plugin === "object") {
        registeredPlugin = plugin;
      }
    } catch {
      return null;
    }
  }
  return registeredPlugin;
}

/** True only when the native iOS Superwall plugin is reachable. */
export function hasNativeSuperwall(): boolean {
  return getNativeSuperwallPlugin() !== null;
}

/** Superwall user ids must be UUIDs: emails and local `acct-…` ids are never sent. */
export function isValidSuperwallUserId(userId: string): boolean {
  return isUuid(userId);
}

/** Alias the signed-in user's UUID with their Superwall profile once per user
 *  (deduped across launches, StrictMode double-mounts and token refreshes).
 *  Returns false (and sends nothing) for invalid ids, on web, or on a bridge error. */
export async function identifySuperwallUser(userId: string): Promise<boolean> {
  const cleanId = typeof userId === "string" ? userId.trim() : "";
  if (!isValidSuperwallUserId(cleanId)) return false;
  const plugin = getNativeSuperwallPlugin();
  if (!plugin) return false;

  hydrateSuperwallIdentityOnce();
  if (persistedSuperwallInStorage && readStoredSuperwallId() === null) {
    identifiedUserId = null;
    persistedSuperwallInStorage = false;
  }
  if (identifiedUserId === cleanId || identifyingUserId === cleanId) {
    return true;
  }

  identifyingUserId = cleanId;
  try {
    await plugin.identify({ userId: cleanId });
    identifiedUserId = cleanId;
    persistedSuperwallInStorage = writeStoredSuperwallId(cleanId);
    return true;
  } catch {
    return false;
  } finally {
    if (identifyingUserId === cleanId) identifyingUserId = null;
  }
}

/** Reset Superwall to an anonymous user on real sign-out; no-op on web. */
export async function resetSuperwall(): Promise<void> {
  identifiedUserId = null;
  identifyingUserId = null;
  persistedSuperwallInStorage = false;
  removeStoredSuperwallId();
  const plugin = getNativeSuperwallPlugin();
  if (!plugin) return;
  try {
    await plugin.reset();
  } catch {
    // Never break sign-out on a native bridge error.
  }
}

const VALID_REGISTER_OUTCOMES: readonly SuperwallRegisterOutcome[] = [
  "unlocked",
  "paywall_declined",
  "skipped",
  "error",
];

function isRegisterOutcome(value: unknown): value is SuperwallRegisterOutcome {
  return typeof value === "string" && (VALID_REGISTER_OUTCOMES as readonly string[]).includes(value);
}

const SUPERWALL_PLACEMENT_PARAM_ALLOWLIST: readonly string[] = ["feature", "daily_limit"];

function sanitizePlacementParams(params: unknown): Record<string, string | number | boolean> | undefined {
  if (!params || typeof params !== "object" || Array.isArray(params)) return undefined;
  const source = params as Record<string, unknown>;
  const safe: Record<string, string | number | boolean> = {};
  for (const key of SUPERWALL_PLACEMENT_PARAM_ALLOWLIST) {
    const value = source[key];
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      safe[key] = value;
    }
  }
  return Object.keys(safe).length > 0 ? safe : undefined;
}

/** Register a Superwall placement (may present a paywall). On web there is no
 *  paywall surface: `{ result: "skipped", reason: "web_unavailable" }`. */
export async function registerSuperwallPlacement(
  placement: string,
  params?: Record<string, unknown>,
): Promise<SuperwallRegisterResult> {
  const plugin = getNativeSuperwallPlugin();
  if (!plugin) return { result: "skipped", reason: "web_unavailable" };
  try {
    const safeParams = sanitizePlacementParams(params);
    const raw = await plugin.register(safeParams ? { placement, params: safeParams } : { placement });
    if (!raw || typeof raw !== "object" || !isRegisterOutcome(raw.result)) {
      return { result: "error", message: "Unexpected MikeSuperwall register result." };
    }
    // The native plugin reports why a placement was skipped as `skipReason`.
    const rawReason = (raw as { skipReason?: unknown }).skipReason ?? raw.reason;
    const reason = typeof rawReason === "string" ? rawReason : undefined;
    const message = typeof raw.message === "string" ? raw.message : undefined;
    return {
      result: raw.result,
      ...(reason ? { reason } : {}),
      ...(message ? { message } : {}),
    };
  } catch (error) {
    return {
      result: "error",
      message: error instanceof Error && error.message ? error.message : "Superwall register failed.",
    };
  }
}

function normalizeSubscriptionStatus(raw: unknown): SuperwallSubscriptionStatus {
  if (!raw || typeof raw !== "object") return { active: false, entitlements: [] };
  const obj = raw as { active?: unknown; entitlements?: unknown };
  const entitlements = Array.isArray(obj.entitlements)
    ? obj.entitlements.filter((entry): entry is string => typeof entry === "string")
    : [];
  return { active: Boolean(obj.active), entitlements };
}

/** Current Superwall subscription status; inactive on web or error. */
export async function getSuperwallSubscriptionStatus(): Promise<SuperwallSubscriptionStatus> {
  const plugin = getNativeSuperwallPlugin();
  if (!plugin) return { active: false, entitlements: [] };
  try {
    return normalizeSubscriptionStatus(await plugin.getSubscriptionStatus());
  } catch {
    return { active: false, entitlements: [] };
  }
}

/** Push a STRICT allowlist of audience attributes — never email, name or any
 *  health data. No-op on web. */
export async function setSuperwallUserAttributes(attributes: Partial<SuperwallUserAttributes>): Promise<void> {
  const plugin = getNativeSuperwallPlugin();
  if (!plugin) return;
  const safe: Record<string, string | number | boolean | null> = {};
  if (typeof attributes.foundingMember === "boolean") safe.foundingMember = attributes.foundingMember;
  if (typeof attributes.signedIn === "boolean") safe.signedIn = attributes.signedIn;
  if (typeof attributes.diet === "string") safe.diet = attributes.diet;
  if (typeof attributes.onboardingFinished === "boolean") {
    safe.onboardingFinished = attributes.onboardingFinished;
  }
  if (Object.keys(safe).length === 0) return;
  try {
    await plugin.setUserAttributes({ attributes: safe });
  } catch {
    // Attributes are optional targeting data; never surface an error.
  }
}

/** Restore App Store purchases through Superwall. `unavailable` on web. */
export async function restoreSuperwallPurchases(): Promise<SuperwallRestoreResult> {
  const plugin = getNativeSuperwallPlugin();
  if (!plugin) return { status: "unavailable", active: false, entitlements: [] };
  try {
    const raw = await plugin.restorePurchases();
    if (!raw || typeof raw !== "object") {
      return { status: "failed", active: false, entitlements: [], message: "Unexpected restore result." };
    }
    const obj = raw as { status?: unknown; active?: unknown; entitlements?: unknown; message?: unknown };
    const entitlements = Array.isArray(obj.entitlements)
      ? obj.entitlements.filter((entry): entry is string => typeof entry === "string")
      : [];
    const message = typeof obj.message === "string" && obj.message ? obj.message : undefined;
    return {
      status: obj.status === "restored" ? "restored" : "failed",
      active: Boolean(obj.active),
      entitlements,
      ...(message ? { message } : {}),
    };
  } catch (error) {
    return {
      status: "failed",
      active: false,
      entitlements: [],
      message: error instanceof Error && error.message ? error.message : "Restore failed.",
    };
  }
}

interface ListenerCleanup {
  track: (handle: unknown) => void;
  dispose: () => void;
}

/** Safe bookkeeping for Capacitor listener handles, which may be returned
 *  synchronously or via a Promise; a handle arriving after `dispose()` is
 *  removed immediately so no native listener ever leaks. */
function createListenerCleanup(): ListenerCleanup {
  let handle: SuperwallPluginListenerHandle | null = null;
  let disposed = false;
  const removeHandle = (h: SuperwallPluginListenerHandle) => {
    try {
      void Promise.resolve(h.remove()).catch(() => {});
    } catch {
      // Ignore listener-removal errors.
    }
  };
  return {
    track(candidate) {
      if (!candidate || typeof candidate !== "object") return;
      const h = candidate as SuperwallPluginListenerHandle;
      if (disposed) {
        removeHandle(h);
        return;
      }
      handle = h;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      const h = handle;
      handle = null;
      if (h) removeHandle(h);
    },
  };
}

/** Follow Superwall's live subscription status on native iOS; no-op on web. */
export function subscribeSuperwallSubscriptionStatus(
  listener: (status: SuperwallSubscriptionStatus) => void,
): () => void {
  const plugin = getNativeSuperwallPlugin();
  if (!plugin?.addListener) return () => {};
  const cleanup = createListenerCleanup();
  try {
    const added = plugin.addListener("subscriptionStatusChange", (data) => {
      listener(normalizeSubscriptionStatus(data));
    });
    void Promise.resolve(added)
      .then((handle) => cleanup.track(handle))
      .catch(() => {});
  } catch {
    return () => {};
  }
  return () => cleanup.dispose();
}

function isSuperwallAnalyticsEventName(name: string): name is SuperwallAnalyticsEventName {
  return (SUPERWALL_ANALYTICS_EVENTS as readonly string[]).includes(name);
}

/** Keeps ONLY primitive, non-health Superwall paywall params; everything else
 *  (and any health/diary/email data) is dropped before PostHog sees it. */
function sanitizeSuperwallEventParams(params: unknown): Record<string, unknown> {
  if (!params || typeof params !== "object" || Array.isArray(params)) return {};
  const source = params as Record<string, unknown>;
  const safe: Record<string, unknown> = {};
  for (const key of SUPERWALL_EVENT_PARAM_ALLOWLIST) {
    const value = source[key];
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      safe[key] = value;
    }
  }
  return safe;
}

/** Forward native Superwall paywall events to PostHog as `superwall_*` events
 *  with sanitized params; no-op on web. */
export function subscribeSuperwallAnalyticsEvents(): () => void {
  const plugin = getNativeSuperwallPlugin();
  if (!plugin?.addListener) return () => {};
  const cleanup = createListenerCleanup();
  try {
    const added = plugin.addListener("superwallEvent", (data) => {
      if (!data || typeof data.name !== "string") return;
      if (!isSuperwallAnalyticsEventName(data.name)) return;
      trackEvent(`superwall_${data.name}` as AnalyticsEventName, sanitizeSuperwallEventParams(data.params));
    });
    void Promise.resolve(added)
      .then((handle) => cleanup.track(handle))
      .catch(() => {});
  } catch {
    return () => {};
  }
  return () => cleanup.dispose();
}

/** Reset ONLY in-memory Superwall state (keeping localStorage intact) to
 *  simulate a fresh app launch in tests. */
export function resetSuperwallRuntimeForTests(): void {
  registeredPlugin = null;
  identifiedUserId = null;
  identifyingUserId = null;
  identifiedHydrated = false;
  persistedSuperwallInStorage = false;
}

/** Clear the cached registered plugin reference and persisted identity for deterministic Vitest runs. */
export function resetSuperwallForTests(): void {
  resetSuperwallRuntimeForTests();
  removeStoredSuperwallId();
}
