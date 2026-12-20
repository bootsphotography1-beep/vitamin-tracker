/**
 * Mike — when the upgrade paywall may open on its own (Fin, Build 162).
 *
 * Signing in, or finishing sign-up in onboarding, never leads straight to a paywall: people go
 * straight into the app. Mike counts each signed-in session per user instead, on this device:
 *  - a sign-in,
 *  - a cold launch while signed in,
 *  - a return to the app after SESSION_GAP_MS or more away,
 * and on the 5th session it shows the upgrade paywall with the RevenueCat offer, once, and only to
 * people who are not Premium. Grandfathered founding members and anyone with an active `mike_pro`
 * never see it, and it waits until every Premium source has answered, so a slow network can't
 * flash it at someone who already pays.
 *
 * Counts live in localStorage under the account id only (no email, nothing sent anywhere).
 */

import { useCallback, useEffect, useState } from "react";
import { onAppOpen } from "./screenTracking";

export const SESSION_PAYWALL_THRESHOLD = 5;
/** Away this long, coming back is a new session (the usual analytics session timeout). */
export const SESSION_GAP_MS = 30 * 60_000;
export const AUTH_SESSIONS_KEY = "mike:auth-sessions:v1";
/** Keep at most this many accounts' counts on one device. */
const MAX_TRACKED_USERS = 8;
const USER_ID_RE = /^[\w-]{1,64}$/;

export interface AuthSessionRecord {
  /** Signed-in sessions so far for this account on this device. */
  count: number;
  lastAt: number;
  /** When the session paywall was shown (it shows once). */
  promptedAt: string | null;
}

type SessionStore = Record<string, AuthSessionRecord>;

function validUserId(userId: unknown): userId is string {
  return typeof userId === "string" && USER_ID_RE.test(userId);
}

function readStore(): SessionStore {
  try {
    const raw = localStorage.getItem(AUTH_SESSIONS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const store: SessionStore = {};
    for (const [userId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!validUserId(userId) || !value || typeof value !== "object") continue;
      const obj = value as Record<string, unknown>;
      const count = typeof obj.count === "number" && Number.isFinite(obj.count) && obj.count > 0 ? Math.floor(obj.count) : 0;
      store[userId] = {
        count,
        lastAt: typeof obj.lastAt === "number" && Number.isFinite(obj.lastAt) ? obj.lastAt : 0,
        promptedAt: typeof obj.promptedAt === "string" && obj.promptedAt ? obj.promptedAt : null,
      };
    }
    return store;
  } catch {
    return {};
  }
}

function writeStore(store: SessionStore): void {
  // Drop the longest-unused accounts beyond the cap.
  const entries = Object.entries(store).sort((a, b) => b[1].lastAt - a[1].lastAt).slice(0, MAX_TRACKED_USERS);
  try {
    localStorage.setItem(AUTH_SESSIONS_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Storage blocked: counting starts over next launch, which only delays the prompt.
  }
}

const EMPTY_RECORD: AuthSessionRecord = { count: 0, lastAt: 0, promptedAt: null };

export function readAuthSessionRecord(userId: string): AuthSessionRecord {
  if (!validUserId(userId)) return { ...EMPTY_RECORD };
  return readStore()[userId] ?? { ...EMPTY_RECORD };
}

/** Count one more signed-in session for `userId` and return the updated record. */
export function recordAuthenticatedSession(userId: string, now: number = Date.now()): AuthSessionRecord {
  if (!validUserId(userId)) return { ...EMPTY_RECORD };
  const store = readStore();
  const previous = store[userId] ?? EMPTY_RECORD;
  const next: AuthSessionRecord = { count: previous.count + 1, lastAt: now, promptedAt: previous.promptedAt };
  store[userId] = next;
  writeStore(store);
  return next;
}

/** Remember that this account has seen the session paywall, so it never auto-opens again. */
export function markSessionPaywallShown(userId: string, now: number = Date.now()): AuthSessionRecord {
  if (!validUserId(userId)) return { ...EMPTY_RECORD };
  const store = readStore();
  const previous = store[userId] ?? EMPTY_RECORD;
  const next: AuthSessionRecord = { ...previous, lastAt: Math.max(previous.lastAt, now), promptedAt: new Date(now).toISOString() };
  store[userId] = next;
  writeStore(store);
  return next;
}

/** Accounts already counted in this app run: re-renders, StrictMode and token refreshes add nothing. */
const countedThisRun = new Set<string>();

/** A signed-in account is active: counts once per app run (a cold launch or a sign-in). */
export function noteSignedInSession(userId: string, now: number = Date.now()): AuthSessionRecord {
  if (!validUserId(userId)) return { ...EMPTY_RECORD };
  if (countedThisRun.has(userId)) return readAuthSessionRecord(userId);
  countedThisRun.add(userId);
  return recordAuthenticatedSession(userId, now);
}

/** Signed out: the next sign-in, even to the same account, is a new session. */
export function noteSignedOut(): void {
  countedThisRun.clear();
}

/** The app came back after `awayMs`: a new session when the gap is long enough. */
export function noteAppResumed(userId: string, awayMs: number, now: number = Date.now()): AuthSessionRecord | null {
  if (!validUserId(userId) || !(awayMs >= SESSION_GAP_MS)) return null;
  countedThisRun.add(userId);
  return recordAuthenticatedSession(userId, now);
}

export interface SessionPaywallInput {
  record: AuthSessionRecord | null;
  /** Premium from any source: RevenueCat, a Supabase entitlement or the founding claim. */
  isPremium: boolean;
  /** Grandfathered founding member (claim or `grandfathered` entitlement). */
  isFoundingMember: boolean;
  /** Every Premium source has answered (RevenueCat and the Supabase entitlement check). */
  premiumResolved: boolean;
  /** The free founding offer is still open: nothing to sell yet. */
  offerOpen: boolean;
  /** The store is reachable here (iOS app, RevenueCat on). */
  canPurchase: boolean;
  /** Upgrades are on sale (PostHog `paywall_enabled`). Off: the session paywall never opens. */
  paywallEnabled: boolean;
  /** Onboarding, another sheet or a modal is on screen. */
  blocked: boolean;
}

/** True when the session paywall should open now (pure). */
export function shouldShowSessionPaywall(input: SessionPaywallInput): boolean {
  const { record } = input;
  if (!record || record.count < SESSION_PAYWALL_THRESHOLD || record.promptedAt) return false;
  if (input.isPremium || input.isFoundingMember || !input.premiumResolved) return false;
  if (!input.paywallEnabled || input.offerOpen || !input.canPurchase || input.blocked) return false;
  return true;
}

/**
 * The signed-in account's session record, counting this run's session and long returns.
 * `markShown` records that the session paywall opened.
 */
export function useAuthenticatedSessions(userId: string | null): {
  record: AuthSessionRecord | null;
  markShown: () => void;
} {
  const [record, setRecord] = useState<AuthSessionRecord | null>(null);

  useEffect(() => {
    if (!validUserId(userId)) {
      noteSignedOut();
      setRecord(null);
      return undefined;
    }
    setRecord(noteSignedInSession(userId));
    return onAppOpen(({ cold, awayMs }) => {
      if (cold || awayMs == null) return;
      const next = noteAppResumed(userId, awayMs);
      if (next) setRecord(next);
    });
  }, [userId]);

  const markShown = useCallback(() => {
    if (validUserId(userId)) setRecord(markSessionPaywallShown(userId));
  }, [userId]);

  return { record, markShown };
}

/** Tests: forget which accounts were counted in this run. */
export function resetSessionPaywallForTests(): void {
  countedThisRun.clear();
}
