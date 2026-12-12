import { isEligible } from "../../../supabase/functions/_shared/food-verify/eligibility.ts";
import type { CustomFood } from "../storage";
import { readStoredSession, readSupabaseConfig, type AuthSession, type SupabaseConfig } from "../supabaseAuth";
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
}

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
  for (const [key, value] of Object.entries(food.perServing ?? {})) {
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
      servingGrams: food.servingGrams,
      servingLabel: food.servingLabel,
      perServing,
    },
  };
}

export function enqueueCustomFoodVerification(
  food: CustomFood,
  options?: EnqueueOptions,
): VerificationStatus {
  // Verification off: nothing is queued, so nothing can ever be sent.
  if (!readFoodVerifyEnabled()) return "not_eligible";
  const storage = options?.storage !== undefined ? options.storage : defaultStorage();
  const now = (options?.now ?? Date.now)();
  const barcodeFoodsRequireConsent = readBarcodeFoodsRequireConsent(options?.barcodeFoodsRequireConsent);

  if (
    !isEligible({
      quickMacro: food.quickMacro,
      signedIn: true,
      gtinUpc: food.gtinUpc,
      shareOptOut: food.shareOptOut,
      barcodeFoodsRequireConsent,
    })
  ) {
    return "not_eligible";
  }

  const store = readStore(storage);
  const payload = buildVerificationPayload(food);
  const existing = store.items[food.id];
  if (
    existing &&
    store.statuses[food.id]?.status === "pending" &&
    JSON.stringify(existing.payload) === JSON.stringify(payload)
  ) {
    return "pending";
  }

  store.items[food.id] = {
    payload,
    attempts: 0,
    nextAttemptAt: now,
    enqueuedAt: now,
  };
  store.statuses[food.id] = { status: "pending", updatedAt: now };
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

async function runFlushVerificationOutbox(options?: FlushOptions): Promise<void> {
  const storage = options?.storage !== undefined ? options.storage : defaultStorage();
  const session = (options?.readSession ?? readStoredSession)();
  const config = (options?.readConfig ?? readSupabaseConfig)();
  const now = (options?.now ?? Date.now)();

  if (!session?.accessToken || !config.configured || !config.url) {
    return;
  }

  const store = readStore(storage);
  const entries = Object.entries(store.items);
  if (entries.length === 0) return;

  const fetchImpl = options?.fetchImpl ?? (typeof fetch === "function" ? fetch : null);
  if (!fetchImpl) return;
  const endpoint = `${config.url.replace(/\/+$/, "")}/functions/v1/verify-custom-food`;
  let dirty = false;

  for (const [id, item] of entries) {
    if (item.nextAttemptAt > now) continue;
    dirty = true;
    try {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          apikey: config.anonKey,
          authorization: `Bearer ${session.accessToken}`,
        },
        body: JSON.stringify(item.payload),
      });

      if (response.ok) {
        const body = await response.json() as { status?: VerificationStatus; reason?: string };
        const status: VerificationStatus = body.status ?? "local_only";
        store.statuses[id] = { status, reason: body.reason, updatedAt: now };
        if (FINAL_STATUSES.has(status)) {
          delete store.items[id];
        } else {
          const attempts = item.attempts + 1;
          store.items[id] = { ...item, attempts, nextAttemptAt: now + computeBackoffMs(attempts) };
        }
        continue;
      }

      if (response.status === 422 || response.status === 403) {
        const body = await response.json().catch(() => ({})) as { status?: VerificationStatus; reason?: string };
        store.statuses[id] = {
          status: body.status ?? (response.status === 422 ? "not_eligible" : "local_only"),
          reason: body.reason,
          updatedAt: now,
        };
        delete store.items[id];
        continue;
      }

      const attempts = item.attempts + 1;
      store.items[id] = { ...item, attempts, nextAttemptAt: now + computeBackoffMs(attempts) };
      store.statuses[id] = { status: "error_retry", reason: `http_${response.status}`, updatedAt: now };
    } catch {
      const attempts = item.attempts + 1;
      store.items[id] = { ...item, attempts, nextAttemptAt: now + computeBackoffMs(attempts) };
      store.statuses[id] = { status: "error_retry", reason: "network_error", updatedAt: now };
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
  document.addEventListener("visibilitychange", trigger);
  window.addEventListener("focus", trigger);
  return () => {
    document.removeEventListener("visibilitychange", trigger);
    window.removeEventListener("focus", trigger);
  };
}
