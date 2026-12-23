import { isEligible } from "../../../supabase/functions/_shared/food-verify/eligibility.ts";
import type { CustomFood } from "../storage";
import { labelServingOf } from "../cookedWeight";
import {
  getAccessCredentials,
  readSupabaseConfig,
  type AuthSession,
  type SupabaseConfig,
} from "../supabaseAuth";
import {
  FOOD_VERIFY_CHANGED_EVENT,
  FOOD_VERIFY_STORAGE_KEY,
  readBarcodeFoodsRequireConsent,
  readFoodVerifyEnabled,
} from "./config";

export type VerificationStatus =
  | "not_eligible"
  | "pending"
  | "verified"
  | "already_in_catalog"
  | "local_only"
  | "error_retry";

export interface VerificationPayload {
  clientEntryId: string;
  shareOptOut?: boolean;
  submitted: {
    name: string;
    brand?: string;
    gtinUpc?: string;
    servingGrams: number;
    servingLabel: string;
    perServing: Record<string, number | null | undefined>;
  };
}

export interface VerificationStatusRecord {
  status: VerificationStatus;
  reason?: string;
  updatedAt: number;
  /** Canonical JSON of the payload this status belongs to, so unchanged re-reads/syncs never re-queue it. */
  payloadKey?: string;
}

export const MAX_VERIFICATION_ATTEMPTS = 5;
export const MAX_PENDING_AGE_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15_000;

interface OutboxItem {
  payload: VerificationPayload;
  attempts: number;
  nextAttemptAt: number;
  enqueuedAt: number;
}

interface OutboxStore {
  items: Record<string, OutboxItem>;
  statuses: Record<string, VerificationStatusRecord>;
}

export interface FlushOptions {
  storage?: Storage | null;
  fetchImpl?: typeof fetch;
  readSession?: () => AuthSession | null;
  readConfig?: () => SupabaseConfig;
  now?: () => number;
}

export interface EnqueueOptions {
  barcodeFoodsRequireConsent?: boolean;
  storage?: Storage | null;
  autoFlush?: boolean;
  flushOptions?: FlushOptions;
  now?: () => number;
}

const FINAL_STATUSES = new Set<VerificationStatus>([
  "verified",
  "already_in_catalog",
  "local_only",
  "not_eligible",
]);

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function readStore(storage: Storage | null): OutboxStore {
  if (!storage) return { items: {}, statuses: {} };
  try {
    const raw = storage.getItem(FOOD_VERIFY_STORAGE_KEY);
    if (!raw) return { items: {}, statuses: {} };
    const parsed = JSON.parse(raw) as Partial<OutboxStore>;
    return {
      items: parsed.items && typeof parsed.items === "object" ? parsed.items : {},
      statuses: parsed.statuses && typeof parsed.statuses === "object" ? parsed.statuses : {},
    };
  } catch {
    return { items: {}, statuses: {} };
  }
}

function writeStore(storage: Storage | null, store: OutboxStore): void {
  if (!storage) return;
  try {
    storage.setItem(FOOD_VERIFY_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Never throw on storage errors during custom food save.
  }
  // Lets the status chip re-read; carries no data.
  try {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(FOOD_VERIFY_CHANGED_EVENT));
  } catch {
    // Not a browser.
  }
}

export function buildVerificationPayload(food: CustomFood): VerificationPayload {
  const perServing: Record<string, number | null | undefined> = {};
  for (const key of Object.keys(food.perServing ?? {}).sort()) {
    const value = (food.perServing as Record<string, number | null | undefined>)[key];
    if (value === null || typeof value === "number") {
      perServing[key] = value;
    }
  }
  return {
    clientEntryId: food.id,
    ...(food.shareOptOut === true ? { shareOptOut: true } : {}),
    submitted: {
      name: food.name,
      ...(food.brand ? { brand: food.brand } : {}),
      ...(food.gtinUpc ? { gtinUpc: food.gtinUpc } : {}),
      // Public data states the label's serving, never a cooked weight.
      ...labelServingOf(food),
      perServing,
    },
  };
}

/** Whether this device may ever submit the food. A food that arrived from the account without a sharing choice is private
 *  here, barcode or not: only the device that made it knows what the person chose. */
function maySubmit(food: CustomFood, barcodeFoodsRequireConsent: boolean): boolean {
  return food.shareUnknown !== true && isEligible({
    quickMacro: food.quickMacro,
    signedIn: true,
    gtinUpc: food.gtinUpc,
    shareOptOut: food.shareOptOut,
    barcodeFoodsRequireConsent,
  });
}

export function verificationFingerprint(food: CustomFood): string {
  return JSON.stringify({
    quickMacro: Boolean(food.quickMacro),
    ...(food.shareUnknown ? { shareUnknown: true } : {}),
    payload: buildVerificationPayload(food),
  });
}

function payloadKeyOf(payload: VerificationPayload): string {
  return JSON.stringify(payload);
}

function dropIfPresent(store: OutboxStore, id: string): boolean {
  if (!(id in store.items) && !(id in store.statuses)) return false;
  delete store.items[id];
  delete store.statuses[id];
  return true;
}

function isPendingLike(status: VerificationStatus | undefined): boolean {
  return status === "pending" || status === "error_retry";
}

/** Resolve orphaned or expired pending/error_retry records so custom foods can never spin on "Checking" forever. */
function reconcileStoreInPlace(
  store: OutboxStore,
  now: number,
  customFoods?: readonly CustomFood[],
  barcodeFoodsRequireConsent?: boolean,
): boolean {
  let dirty = false;

  if (customFoods) {
    const requireConsent = readBarcodeFoodsRequireConsent(barcodeFoodsRequireConsent);
    for (const food of customFoods) {
      if (!maySubmit(food, requireConsent)) {
        if (dropIfPresent(store, food.id)) dirty = true;
      }
    }
  }

  for (const [id, item] of Object.entries(store.items)) {
    const age = now - (typeof item.enqueuedAt === "number" && Number.isFinite(item.enqueuedAt) ? item.enqueuedAt : 0);
    if (age >= MAX_PENDING_AGE_MS || item.attempts >= MAX_VERIFICATION_ATTEMPTS) {
      const payloadKey = payloadKeyOf(item.payload);
      delete store.items[id];
      store.statuses[id] = { status: "local_only", reason: "timeout", updatedAt: now, payloadKey };
      dirty = true;
    }
  }

  for (const [id, rec] of Object.entries(store.statuses)) {
    if (!isPendingLike(rec.status)) continue;
    const item = store.items[id];
    const age = now - (typeof rec.updatedAt === "number" && Number.isFinite(rec.updatedAt) ? rec.updatedAt : 0);
    if (!item || age >= MAX_PENDING_AGE_MS) {
      delete store.items[id];
      store.statuses[id] = {
        status: "local_only",
        reason: item ? "timeout" : "stale_orphaned",
        updatedAt: now,
        ...(rec.payloadKey ? { payloadKey: rec.payloadKey } : {}),
      };
      dirty = true;
    }
  }

  return dirty;
}

export function reconcileVerificationStatuses(
  customFoods?: readonly CustomFood[],
  options?: { storage?: Storage | null; now?: () => number; barcodeFoodsRequireConsent?: boolean },
): void {
  const storage = options?.storage !== undefined ? options.storage : defaultStorage();
  if (!storage) return;
  const raw = storage.getItem(FOOD_VERIFY_STORAGE_KEY);
  if (!raw) return;
  const store = readStore(storage);
  const now = (options?.now ?? Date.now)();
  if (reconcileStoreInPlace(store, now, customFoods, options?.barcodeFoodsRequireConsent)) {
    writeStore(storage, store);
  }
}

export function enqueueCustomFoodVerification(
  food: CustomFood,
  options?: EnqueueOptions,
): VerificationStatus {
  const storage = options?.storage !== undefined ? options.storage : defaultStorage();
  // Verification off: nothing is queued, so nothing can ever be sent.
  if (!readFoodVerifyEnabled()) return "not_eligible";
  const now = (options?.now ?? Date.now)();
  const barcodeFoodsRequireConsent = readBarcodeFoodsRequireConsent(options?.barcodeFoodsRequireConsent);

  if (!maySubmit(food, barcodeFoodsRequireConsent)) {
    if (storage && storage.getItem(FOOD_VERIFY_STORAGE_KEY)) {
      const store = readStore(storage);
      if (dropIfPresent(store, food.id)) writeStore(storage, store);
    }
    return "not_eligible";
  }

  const store = readStore(storage);
  const payload = buildVerificationPayload(food);
  const key = payloadKeyOf(payload);
  const existing = store.items[food.id];
  const existingStatus = store.statuses[food.id];

  // Unchanged food that already reached a final status stays final (never reset to "Checking").
  if (existingStatus && FINAL_STATUSES.has(existingStatus.status) && existingStatus.payloadKey === key) {
    return existingStatus.status;
  }

  if (
    existing &&
    isPendingLike(existingStatus?.status) &&
    payloadKeyOf(existing.payload) === key
  ) {
    if (options?.autoFlush !== false) {
      queueMicrotask(() => {
        void flushVerificationOutbox({ ...options?.flushOptions, storage }).catch(() => {});
      });
    }
    return existingStatus?.status ?? "pending";
  }

  store.items[food.id] = {
    payload,
    attempts: 0,
    nextAttemptAt: now,
    enqueuedAt: now,
  };
  store.statuses[food.id] = { status: "pending", updatedAt: now, payloadKey: key };
  writeStore(storage, store);

  if (options?.autoFlush !== false) {
    queueMicrotask(() => {
      void flushVerificationOutbox({ ...options?.flushOptions, storage }).catch(() => {});
    });
  }
  return "pending";
}

function computeBackoffMs(attempts: number): number {
  return Math.min(30_000 * 2 ** Math.max(attempts - 1, 0), 24 * 60 * 60 * 1000);
}

let inFlightFlush: Promise<void> | null = null;

export function flushVerificationOutbox(options?: FlushOptions): Promise<void> {
  // Verification off: never call verify-custom-food, even for items queued by
  // an earlier build.
  if (!readFoodVerifyEnabled()) return Promise.resolve();
  if (inFlightFlush) return inFlightFlush;
  inFlightFlush = runFlushVerificationOutbox(options).finally(() => {
    inFlightFlush = null;
  });
  return inFlightFlush;
}

async function resolveAccessToken(
  options: FlushOptions | undefined,
  forceRefresh = false,
): Promise<string | null> {
  if (options?.readSession) {
    const session = options.readSession();
    if (!session?.accessToken || session.accessToken.startsWith("local-")) return null;
    return session.accessToken;
  }
  try {
    const creds = await getAccessCredentials(forceRefresh ? { forceRefresh: true } : undefined);
    if (!creds?.accessToken || creds.accessToken.startsWith("local-")) return null;
    return creds.accessToken;
  } catch {
    return null;
  }
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
): Promise<Response> {
  if (typeof AbortController === "undefined") {
    return fetchImpl(url, init);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function runFlushVerificationOutbox(options?: FlushOptions): Promise<void> {
  const storage = options?.storage !== undefined ? options.storage : defaultStorage();
  const config = (options?.readConfig ?? readSupabaseConfig)();
  const now = (options?.now ?? Date.now)();

  const store = readStore(storage);
  let dirty = reconcileStoreInPlace(store, now);

  const entries = Object.entries(store.items);
  if (entries.length === 0) {
    if (dirty) writeStore(storage, store);
    return;
  }

  if (!config.configured || !config.url) {
    if (dirty) writeStore(storage, store);
    return;
  }

  let accessToken: string | null;
  if (options?.readSession) {
    const session = options.readSession();
    accessToken = session?.accessToken && !session.accessToken.startsWith("local-") ? session.accessToken : null;
  } else {
    accessToken = await resolveAccessToken(options, false);
  }
  if (!accessToken) {
    if (dirty) writeStore(storage, store);
    return;
  }

  const fetchImpl = options?.fetchImpl ?? (typeof fetch === "function" ? fetch : null);
  if (!fetchImpl) {
    if (dirty) writeStore(storage, store);
    return;
  }
  const endpoint = `${config.url.replace(/\/+$/, "")}/functions/v1/verify-custom-food`;

  for (const [id, item] of entries) {
    if (item.nextAttemptAt > now) continue;
    dirty = true;
    const key = payloadKeyOf(item.payload);
    const send = (token: string) =>
      fetchWithTimeout(fetchImpl, endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          apikey: config.anonKey,
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(item.payload),
      });

    try {
      let response = await send(accessToken);
      if (response.status === 401 && !options?.readSession) {
        const refreshed = await resolveAccessToken(options, true);
        if (refreshed && refreshed !== accessToken) {
          accessToken = refreshed;
          response = await send(accessToken);
        }
      }

      if (response.ok) {
        const body = await response.json() as { status?: VerificationStatus; reason?: string };
        const status: VerificationStatus = body.status ?? "local_only";
        store.statuses[id] = { status, reason: body.reason, updatedAt: now, payloadKey: key };
        if (FINAL_STATUSES.has(status)) {
          delete store.items[id];
        } else {
          const attempts = item.attempts + 1;
          if (attempts >= MAX_VERIFICATION_ATTEMPTS) {
            delete store.items[id];
            store.statuses[id] = { status: "local_only", reason: body.reason ?? "max_attempts", updatedAt: now, payloadKey: key };
          } else {
            store.items[id] = { ...item, attempts, nextAttemptAt: now + computeBackoffMs(attempts) };
          }
        }
        continue;
      }

      if (response.status === 400 || response.status === 422 || response.status === 403) {
        const body = await response.json().catch(() => ({})) as { status?: VerificationStatus; reason?: string };
        store.statuses[id] = {
          status: body.status ?? (response.status === 403 ? "local_only" : "not_eligible"),
          reason: body.reason ?? `http_${response.status}`,
          updatedAt: now,
          payloadKey: key,
        };
        delete store.items[id];
        continue;
      }

      const attempts = item.attempts + 1;
      if (attempts >= MAX_VERIFICATION_ATTEMPTS) {
        delete store.items[id];
        store.statuses[id] = { status: "local_only", reason: `http_${response.status}`, updatedAt: now, payloadKey: key };
      } else {
        store.items[id] = { ...item, attempts, nextAttemptAt: now + computeBackoffMs(attempts) };
        store.statuses[id] = { status: "error_retry", reason: `http_${response.status}`, updatedAt: now, payloadKey: key };
      }
    } catch {
      const attempts = item.attempts + 1;
      if (attempts >= MAX_VERIFICATION_ATTEMPTS) {
        delete store.items[id];
        store.statuses[id] = { status: "local_only", reason: "network_error", updatedAt: now, payloadKey: key };
      } else {
        store.items[id] = { ...item, attempts, nextAttemptAt: now + computeBackoffMs(attempts) };
        store.statuses[id] = { status: "error_retry", reason: "network_error", updatedAt: now, payloadKey: key };
      }
    }
  }

  if (dirty) {
    writeStore(storage, store);
  }
}

export function dropDeletedCustomFood(
  customFoodId: string,
  storage: Storage | null = defaultStorage(),
): void {
  const store = readStore(storage);
  if (!(customFoodId in store.items) && !(customFoodId in store.statuses)) return;
  delete store.items[customFoodId];
  delete store.statuses[customFoodId];
  writeStore(storage, store);
}

export function getVerificationStatus(
  customFoodId: string,
  storage: Storage | null = defaultStorage(),
): VerificationStatusRecord | null {
  const store = readStore(storage);
  return store.statuses[customFoodId] ?? null;
}

export function attachForegroundFlush(options?: FlushOptions): () => void {
  if (!readFoodVerifyEnabled() || typeof window === "undefined" || typeof document === "undefined") {
    return () => {};
  }
  const trigger = () => {
    if (document.visibilityState === "visible") {
      void flushVerificationOutbox(options).catch(() => {});
    }
  };
  // Reconcile stale statuses and flush due items on initial mount as well as on resume.
  trigger();
  document.addEventListener("visibilitychange", trigger);
  window.addEventListener("focus", trigger);
  window.addEventListener("online", trigger);
  return () => {
    document.removeEventListener("visibilitychange", trigger);
    window.removeEventListener("focus", trigger);
    window.removeEventListener("online", trigger);
  };
}
