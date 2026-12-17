/** Shadow foods · the one live instance for the signed-in account (ticket S3).
 *
 *  `SyncProvider` attaches it when a cloud account's sync controller starts and detaches it when that controller stops
 *  (sign-out, account switch, demo mode). Between the two, `useShadowFoods` reads the module store and calls the service.
 *  Detached (guest, signed out): the store is empty and nothing can make a request. */

import { createSyncClient, isUuid, type CredentialsProvider } from "../sync";
import { readBloodBuddySuggestionsEnabled } from "./flag";
import { createShadowFoodService, type ShadowFoodService } from "./service";
import { createShadowFoodStore, type ShadowFoodStore } from "./store";

/** The app-wide store the hook subscribes to. It is only ever bound to the attached account. */
export const shadowFoodStore: ShadowFoodStore = createShadowFoodStore();

let current: ShadowFoodService | null = null;

export interface AttachShadowFoodsOptions {
  baseUrl: string;
  /** Public anon/publishable key only. */
  anonKey: string;
  ownerId: string;
  getCredentials: CredentialsProvider;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  cutoffHour?: () => number;
}

/** Start serving `ownerId`'s suggestions (replacing any earlier attachment). Null, and nothing attached, for a non-uuid id. */
export function attachShadowFoods(options: AttachShadowFoodsOptions): ShadowFoodService | null {
  detachShadowFoods();
  // Flag off (build 152): nothing is attached, so there is no client, no request and no realtime nudge.
  if (!readBloodBuddySuggestionsEnabled()) return null;
  if (!isUuid(options.ownerId)) return null;
  const client = createSyncClient({
    baseUrl: options.baseUrl,
    anonKey: options.anonKey,
    ownerId: options.ownerId,
    getCredentials: options.getCredentials,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });
  shadowFoodStore.bind(options.ownerId);
  current = createShadowFoodService({
    client: { rest: client.rest, ownerId: options.ownerId },
    store: shadowFoodStore,
    ...(options.now ? { now: options.now } : {}),
    ...(options.cutoffHour ? { cutoffHour: options.cutoffHour } : {}),
  });
  return current;
}

/** Stop the service and forget every row (sign-out / account switch / demo). Safe to call when nothing is attached. */
export function detachShadowFoods(): void {
  current?.dispose();
  current = null;
  shadowFoodStore.clear();
}

export function getShadowFoodService(): ShadowFoodService | null {
  return current;
}
