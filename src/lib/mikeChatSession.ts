/**
 * Idle reset for the Mike conversation.
 *
 * These helpers are pure and clock-injectable: they never read or write
 * localStorage and never delete a saved session or a day note. A chat that has
 * been idle for 30 minutes is finished; the next view/send opens a brand-new
 * empty thread, so no old message or recipe card is passed as context.
 */

/** A chat is over once this long has passed since its last message. */
export const MIKE_CHAT_IDLE_MS = 30 * 60 * 1000;

/** Timestamp fields accepted by the default `contextMessages` reader. */
export const CHAT_TIMESTAMP_KEYS = ["at", "createdAt", "timestamp", "updatedAt"] as const;

export type ChatTimestamp = number | null | undefined;

function validTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * False without a usable timestamp (a chat with no messages has not expired).
 * The 30-minute boundary is inclusive: exactly 30:00.000 is expired.
 */
export function isChatExpired(lastMessageAt: ChatTimestamp, now: number): boolean {
  if (!validTimestamp(lastMessageAt) || !validTimestamp(now)) return false;
  return now - lastMessageAt >= MIKE_CHAT_IDLE_MS;
}

/**
 * Milliseconds left before the chat expires, clamped at zero.
 * Null when there is no usable timestamp.
 */
export function msUntilChatExpiry(lastMessageAt: ChatTimestamp, now: number = Date.now()): number | null {
  if (!validTimestamp(lastMessageAt) || !validTimestamp(now)) return null;
  return Math.max(0, lastMessageAt + MIKE_CHAT_IDLE_MS - now);
}

export interface ContextMessagesOptions<T> {
  /** Reads a message's time. Defaults to the first finite field named in
   *  `CHAT_TIMESTAMP_KEYS` (note entries use `createdAt`). */
  at?: (message: T, index: number) => ChatTimestamp;
  /** Injectable clock; defaults to `Date.now()`. */
  now?: number;
}

/** Default timestamp reader for plain message/note-entry objects. */
function defaultTimestamp(message: unknown): ChatTimestamp {
  if (typeof message !== "object" || message === null) return null;
  const record = message as Record<string, unknown>;
  for (const key of CHAT_TIMESTAMP_KEYS) {
    if (validTimestamp(record[key])) return record[key];
  }
  return null;
}

/**
 * The messages belonging to the current thread only.
 *
 * A gap of >= 30 minutes between consecutive messages ends the earlier
 * thread, so only messages after the last such gap are returned. If the most
 * recent message is itself at least 30 minutes old at `now`, every message is
 * stale and an empty list is returned — the next send starts a fresh thread.
 * Messages without a readable timestamp are kept (legacy data), but never
 * create or move the boundary.
 */
export function contextMessages<T>(
  messages: readonly T[],
  options: ContextMessagesOptions<T> = {},
): T[] {
  const list = Array.isArray(messages) ? messages : [];
  const now = options.now ?? Date.now();
  const at = options.at ?? (defaultTimestamp as (message: T, index: number) => ChatTimestamp);
  let threadStart = 0;
  let latestAt: number | null = null;
  for (let index = 0; index < list.length; index += 1) {
    const stamp = at(list[index]!, index);
    if (!validTimestamp(stamp)) continue;
    // The later message of a gap is the first message of the new thread.
    if (latestAt !== null && stamp - latestAt >= MIKE_CHAT_IDLE_MS) threadStart = index;
    latestAt = stamp;
  }
  if (isChatExpired(latestAt, now)) return [];
  return list.slice(threadStart);
}

/** Timestamp of the last message with a readable timestamp, or null for an
 *  empty/legacy list. Uses list order, matching `contextMessages`. */
export function lastMessageAt<T>(
  messages: readonly T[],
  at?: (message: T, index: number) => ChatTimestamp,
): number | null {
  const list = Array.isArray(messages) ? messages : [];
  const read = at ?? (defaultTimestamp as (message: T, index: number) => ChatTimestamp);
  let latest: number | null = null;
  for (let index = 0; index < list.length; index += 1) {
    const stamp = read(list[index]!, index);
    if (validTimestamp(stamp)) latest = stamp;
  }
  return latest;
}

/**
 * Generation counter for idle resets, separate from the tab-wipe generation
 * in `mikeChatHistory.ts`. Capture `currentChatEpoch()` when a reply starts;
 * after a reset `nextChatEpoch()` invalidates it so the old reply is discarded.
 */
let chatEpoch = 0;

export function currentChatEpoch(): number {
  return chatEpoch;
}

/** Ends the current thread and returns the new epoch. */
export function nextChatEpoch(): number {
  chatEpoch += 1;
  return chatEpoch;
}

/** True when a reply captured before the latest reset must be dropped. */
export function isChatEpochStale(startedAtEpoch: number): boolean {
  return startedAtEpoch !== chatEpoch;
}
