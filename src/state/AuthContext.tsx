import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushVerificationOutbox } from "../lib/foodVerification/outbox";
import {
  clearStoredSession,
  consumeAuthCallbackFromUrl,
  deleteAccount as authDeleteAccount,
  exchangePkceCode,
  fetchAuthUser,
  keepSessionFresh,
  nativeOAuthUrl,
  oauthUrl as buildOAuthUrl,
  parseNativeOAuthCallback,
  readRefreshableSession,
  REFRESH_LEAD_MS,
  readStoredSession,
  readSupabaseConfig,
  refreshStoredSession,
  resendVerificationEmail as authResendVerification,
  accessTokenHasAppleIdentity,
  savePaywallVariant as authSavePaywallVariant,
  signInWithAppleIdToken,
  signInWithEmail as authSignIn,
  signOut as authSignOut,
  signUpWithEmail as authSignUp,
  verifyEmailOtp as authVerifyEmailOtp,
  writeStoredSession,
  type AuthOutcome,
  type AuthSession,
  type AuthUser,
  type DeleteAccountOptions,
  type DeleteAccountOutcome,
} from "../lib/supabaseAuth";
import {
  executeFoundingClaim,
  hasPendingFoundingClaim,
  hydrateLocalPaywallFromAccount,
  retryPendingFoundingClaim,
  type ClaimExecutionResult,
} from "../lib/premiumClaim";
import {
  codeChallengeS256,
  createCodeVerifier,
  isNativeIOS,
  NATIVE_OAUTH_CALLBACK_SCHEME,
  nativeAuthPlugin,
  randomNonce,
  sha256Hex,
} from "../lib/nativeAuth";
import { identifyUser, resetAnalytics, trackEvent } from "../lib/analytics";
import { clearCachedEntitlements } from "../lib/entitlements";
import { logInRevenueCat, logOutRevenueCat } from "../lib/revenueCat";

export interface OAuthOutcome extends AuthOutcome {
  canceled: boolean;
  /** Coarse failure category when `ok` is false (never error text); absent on success and cancel. */
  reason?: OAuthFailureReason;
}

/** What sync must do with the account that just left, when it was DELETED (D2-R3): `erase` = the device is being erased
 *  (drop every registry too); `retire` = the device's data is kept (forget the account, keep every kept row stamped to
 *  it so no other account adopts it); `null` = an ordinary sign-out. */
export type LocalTeardown = "erase" | "retire" | null;

/** Sign out, optionally erasing this device's sync state without ever writing the inert last-synced snapshot. */
export interface SignOutOptions {
  /** The caller is erasing this device's data (account deletion with "also erase this device"): sync must not
   *  retain the last-synced snapshot, document baselines or row-owner registry for the account that leaves. */
  eraseLocal?: boolean;
}

export interface DeleteAccountRequest extends SignOutOptions {
  /** A fresh Sign in with Apple authorization code from `reauthenticateWithApple` (for token revocation). */
  appleAuthorizationCode?: string;
}

/** The fresh Sign in with Apple the delete flow asks for. `unavailable` = this surface can't do it (web). */
export type AppleReauthOutcome =
  | { ok: true; authorizationCode: string }
  | { ok: false; canceled: true }
  | { ok: false; canceled: false; unavailable: boolean; message: string };

const OAUTH_FAILURE_MESSAGE: Record<"apple" | "google", string> = {
  apple: "Couldn't sign in with Apple. Try again or use email.",
  google: "Couldn't sign in with Google. Try again or use email.",
};
/** iOS couldn't start Sign in with Apple (usually no Apple Account signed in on the device). */
const APPLE_ACCOUNT_UNAVAILABLE_MESSAGE = "Couldn't sign in with Apple. Check you're signed in to Apple in Settings, or use email.";

function nativeErrorCode(error: unknown): string | undefined {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" ? code : undefined;
}

/** Numbers the native plugin attaches to a failure (its reject `data`): the iOS error code, and the underlying
 *  error's domain and code when iOS attached one. Never text. */
interface NativeFailureDetails {
  error_code?: number;
  underlying_domain?: string;
  underlying_code?: number;
}

function nativeFailureDetails(error: unknown): NativeFailureDetails {
  const data = typeof error === "object" && error !== null ? (error as { data?: unknown }).data : undefined;
  if (typeof data !== "object" || data === null) return {};
  const fields = data as Record<string, unknown>;
  const details: NativeFailureDetails = {};
  if (typeof fields.error_code === "number") details.error_code = fields.error_code;
  if (typeof fields.underlying_domain === "string") details.underlying_domain = fields.underlying_domain.slice(0, 80);
  if (typeof fields.underlying_code === "number") details.underlying_code = fields.underlying_code;
  return details;
}

export interface AuthState {
  status: "guest" | "authenticated";
  user: AuthUser | null;
  /** False until a real hosted Supabase env is present. Local on-device
   *  accounts work in either case; OAuth only works when this is true. */
  configured: boolean;
  busy: boolean;
  error: string | null;
}

/** Coarse sign-in failure category sent with `auth_oauth_failed` (never error text). */
type OAuthFailureReason =
  | "not_configured"
  | "no_native_plugin"
  | "no_auth_url"
  | "no_identity_token"
  | "no_callback"
  | "bad_callback"
  | "token_exchange_failed"
  | "apple_account_unavailable"
  | "native_error";

interface AuthContextValue extends AuthState {
  signUpWithEmail: (email: string, password: string) => Promise<AuthOutcome>;
  signInWithEmail: (email: string, password: string) => Promise<AuthOutcome>;
  signOut: (options?: SignOutOptions) => Promise<AuthOutcome>;
  /** Permanently delete the signed-in account. On success the session is cleared (signed out);
   *  on any failure the session is kept so the user can retry. Local diary data is untouched
   *  (the sheet erases it); `eraseLocal` only tells sync not to retain the account's snapshot. */
  deleteAccount: (options?: DeleteAccountRequest) => Promise<DeleteAccountOutcome>;
  /** The account has a Sign in with Apple identity (a hint from the token, for what to offer). */
  hasAppleIdentity: boolean;
  /** This surface can re-authenticate with Apple in place (native iOS). False on the web. */
  canReauthWithApple: boolean;
  /** Ask for Sign in with Apple again and return a fresh authorization code for token revocation.
   *  Nothing is signed in or out by this call. */
  reauthenticateWithApple: () => Promise<AppleReauthOutcome>;
  /** For `SyncProvider`: true once if the sign-out that just happened asked sync to erase, not retain. */
  consumeEraseLocal: () => LocalTeardown;
  resendVerificationEmail: (email: string) => Promise<AuthOutcome>;
  verifyEmailOtp: (email: string, token: string) => Promise<AuthOutcome>;
  clearError: () => void;
  oauthUrl: (provider: "apple" | "google") => string | null;
  signInWithOAuth: (provider: "apple" | "google") => Promise<OAuthOutcome>;
  /** True after iOS said no Apple Account, until the app returns to the foreground: Apple taps make no call. */
  appleSignInBlocked: () => boolean;
  claimFoundingPremium: (options?: { variant?: "subscribe" | "claim" | null }) => Promise<ClaimExecutionResult>;
  savePaywallVariant: (variant: "subscribe" | "claim") => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Session is restored synchronously so the first render already has the
 *  right status; a malformed or expired payload is discarded by the lib. */
function hostedRefreshable(): AuthSession | null {
  const stored = readRefreshableSession();
  return stored && !stored.accessToken.startsWith("local-") ? stored : null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  // An expired hosted access token is kept (null from `readStoredSession`, but refreshable): the
  // effects below renew it, and only a rejected refresh token signs the user out.
  const [session, setSession] = useState<AuthSession | null>(
    () => readStoredSession() ?? (readSupabaseConfig().configured ? hostedRefreshable() : null),
  );
  const [configured] = useState(() => readSupabaseConfig().configured);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pendingCallback = useRef<AuthSession | null>();
  const verifiedCallbackToken = useRef<string>();
  const oauthInFlight = useRef(false);
  /** Apple said iOS can't start sign-in (no Apple Account): ignore further Apple taps until the app is foregrounded. */
  const appleSuppressed = useRef(false);
  /** Sign-in attempts started this app session, per provider (for `attempt` on `auth_oauth_failed`). */
  const oauthAttempts = useRef<Record<"apple" | "google", number>>({ apple: 0, google: 0 });
  /** Set just before the session is cleared by a sign-out that erases the device; read once by SyncProvider. */
  const eraseLocalRef = useRef<LocalTeardown>(null);
  /** Last user id logged in to RevenueCat; cleared on sign-out so a future
   *  sign-in logs in again after `logOutRevenueCat()` went back to anonymous. */
  const lastRevenueCatUserId = useRef<string | null>(null);
  /** Last user id identified to PostHog; prevents duplicate identify calls on
   *  hourly token refreshes and React StrictMode double-mounts. */
  const lastAnalyticsUserId = useRef<string | null>(null);

  const syncAnalyticsIdentity = useCallback((nextSession: AuthSession | null) => {
    const userId = nextSession?.user?.id;
    if (!userId) return;
    if (lastAnalyticsUserId.current !== userId) {
      lastAnalyticsUserId.current = userId;
      identifyUser(userId, {
        auth_provider: nextSession.accessToken.startsWith("local-") ? "local_device" : "supabase",
      });
    }
    // RevenueCat identity in lockstep with Supabase Auth: `logInRevenueCat` enforces the
    // UUID-only rule (emails / local `acct-…` ids never reach RevenueCat), dedupes across
    // launches/StrictMode/token refreshes, and no-ops on web.
    if (lastRevenueCatUserId.current !== userId) {
      lastRevenueCatUserId.current = userId;
      void logInRevenueCat(userId);
    }
  }, []);

  const appleSignInBlocked = useCallback(() => appleSuppressed.current, []);

  // Returning to the foreground re-arms Apple sign-in after an "no Apple Account" failure.
  useEffect(() => {
    const rearm = () => {
      if (document.visibilityState === "visible") appleSuppressed.current = false;
    };
    document.addEventListener("visibilitychange", rearm);
    return () => document.removeEventListener("visibilitychange", rearm);
  }, []);
  useEffect(() => {
    if (configured && session?.accessToken) {
      queueMicrotask(() => {
        void flushVerificationOutbox().catch(() => {});
      });
    }
  }, [configured, session?.accessToken]);

  // Consume a real signup email callback (access/refresh tokens in the URL
  // hash) exactly once on boot in a configured build.
  useEffect(() => {
    if (!configured) return;
    if (pendingCallback.current === undefined) pendingCallback.current = consumeAuthCallbackFromUrl();
    const callback = pendingCallback.current;
    if (!callback) return;
    let active = true;
    setBusy(true);
    void fetchAuthUser(callback.accessToken).then((result) => {
      if (!active) return;
      pendingCallback.current = null;
      setBusy(false);
      if (!result.ok || result.user?.id !== callback.user.id || callback.expiresAt <= Date.now()) {
        setError("This verification link couldn’t sign you in. Try signing in with your email and password.");
        return;
      }
      const verified = { ...callback, user: result.user };
      verifiedCallbackToken.current = verified.accessToken;
      writeStoredSession(verified);
      setSession(verified);
    });
    return () => { active = false; };
  }, [configured]);

  // A restored session is rechecked against the live GoTrue user endpoint,
  // but ONLY for a real hosted session in a configured build. A local
  // on-device session (accessToken "local-…") never makes a network call and
  // is simply honoured from the persisted store. An expired / near-expiry /
  // rejected access token is renewed with the refresh token first; only a
  // rejected refresh token signs the user out (the diary stays on the device).
  useEffect(() => {
    if (!configured || !session || session.accessToken.startsWith("local-") || session.accessToken === verifiedCallbackToken.current) return;
    let active = true;
    void (async () => {
      if (session.expiresAt - Date.now() <= REFRESH_LEAD_MS) {
        // `refreshStoredSession` reports any rotation / sign-out through `keepSessionFresh` below.
        await refreshStoredSession();
        return;
      }
      const result = await fetchAuthUser(session.accessToken);
      if (!active) return;
      if (result.ok && result.user?.id) {
        setSession((current) =>
          current && current.accessToken === session.accessToken
            ? { ...current, user: result.user! }
            : current,
        );
      } else if (result.unauthorized) {
        // The server rejected an access token we thought was fresh: renew it once.
        const renewed = await refreshStoredSession({ force: true, rejectedToken: session.accessToken });
        if (!active) return;
        if (renewed.status === "none") {
          clearStoredSession();
          setSession(null);
        }
      }
    })();
    return () => {
      active = false;
    };
    // The token, not the user object, identifies the session being verified.
  }, [configured, session?.accessToken]);

  // Proactive renewal (REFRESH_LEAD_MS before expiry, on focus/online, retried while offline) and
  // adoption of another tab's rotated / signed-out session.
  const sessionIsHosted = !!session && !session.accessToken.startsWith("local-");
  useEffect(() => {
    if (!configured || !sessionIsHosted) return;
    return keepSessionFresh({
      onSession(renewed) {
        verifiedCallbackToken.current = renewed.accessToken; // just issued by GoTrue: no /user recheck needed
        setSession((current) => (current && current.accessToken === renewed.accessToken ? current : renewed));
      },
      onSignedOut(message) {
        // Only an explicit user sign-out or account deletion calls `resetAnalytics()`
        // and `logOutRevenueCat()`. Session expiry (non-empty message) keeps the same
        // person's identity intact in both PostHog and RevenueCat, and cross-tab
        // sign-out (empty message) already ran the reset in the tab that signed out.
        lastAnalyticsUserId.current = null;
        lastRevenueCatUserId.current = null;
        setSession(null);
        setError(message || null);
      },
    });
  }, [configured, sessionIsHosted]);

  useEffect(() => {
    if (session?.user?.id) {
      syncAnalyticsIdentity(session);
    }
  }, [session, syncAnalyticsIdentity]);

  useEffect(() => {
    if (!session?.user?.id) return;
    hydrateLocalPaywallFromAccount(session.user);
    if (!hasPendingFoundingClaim()) return;
    let active = true;
    const token = session.accessToken;
    void retryPendingFoundingClaim({ accessToken: token }).then((result) => {
      if (!active || !result || result.status !== "claimed") return;
      setSession((current) => {
        if (!current || current.accessToken !== token) return current;
        const nextUser: AuthUser = {
          ...current.user,
          ...(result.user ?? {}),
          foundingPremiumClaimedAt: result.user?.foundingPremiumClaimedAt ?? result.claimedAt,
        };
        return { ...current, user: nextUser };
      });
    });
    return () => {
      active = false;
    };
  }, [
    session?.accessToken,
    session?.user?.id,
    session?.user?.foundingPremiumClaimedAt,
    session?.user?.paywallVariant,
  ]);

  const signUpWithEmail = useCallback(async (email: string, password: string): Promise<AuthOutcome> => {
    if (busy) return { ok: false, message: "Please wait a moment.", session: null, needsConfirmation: false };
    setBusy(true);
    setError(null);
    try {
      const outcome = await authSignUp(email, password);
      if (outcome.ok && outcome.session) {
        syncAnalyticsIdentity(outcome.session);
        setSession(outcome.session);
      }
      if (!outcome.ok) setError(outcome.message);
      return outcome;
    } finally {
      setBusy(false);
    }
  }, [busy, syncAnalyticsIdentity]);

  const signInWithEmail = useCallback(async (email: string, password: string): Promise<AuthOutcome> => {
    if (busy) return { ok: false, message: "Please wait a moment.", session: null, needsConfirmation: false };
    setBusy(true);
    setError(null);
    try {
      const outcome = await authSignIn(email, password);
      if (outcome.ok && outcome.session) {
        syncAnalyticsIdentity(outcome.session);
        setSession(outcome.session);
      }
      if (!outcome.ok) setError(outcome.message);
      return outcome;
    } finally {
      setBusy(false);
    }
  }, [busy, syncAnalyticsIdentity]);

  const signOut = useCallback(async (options: SignOutOptions = {}): Promise<AuthOutcome> => {
    setBusy(true);
    setError(null);
    const hadSession = lastAnalyticsUserId.current !== null || lastRevenueCatUserId.current !== null || readStoredSession() !== null || readRefreshableSession() !== null;
    try {
      const outcome = await authSignOut();
      clearStoredSession();
      appleSuppressed.current = false;
      eraseLocalRef.current = options.eraseLocal === true ? "erase" : null;
      setSession(null);
      lastAnalyticsUserId.current = null;
      lastRevenueCatUserId.current = null;
      clearCachedEntitlements();
      if (hadSession) {
        resetAnalytics();
        void logOutRevenueCat();
      }
      if (!outcome.ok) setError(outcome.message);
      return outcome;
    } finally {
      setBusy(false);
    }
  }, []);

  const deleteAccount = useCallback(async (options: DeleteAccountRequest = {}): Promise<DeleteAccountOutcome> => {
    setBusy(true);
    setError(null);
    try {
      const request: DeleteAccountOptions = options.appleAuthorizationCode
        ? { appleAuthorizationCode: options.appleAuthorizationCode }
        : {};
      const outcome = await authDeleteAccount(request);
      if (outcome.ok) {
        // The account (and every session of it) no longer exists: same local teardown as a sign-out.
        clearStoredSession();
        // The account is gone: a kept device is "retired" (never adopted by another account), an erased one is wiped.
        eraseLocalRef.current = options.eraseLocal === true ? "erase" : "retire";
        setSession(null);
        lastAnalyticsUserId.current = null;
        resetAnalytics();
        lastRevenueCatUserId.current = null;
        clearCachedEntitlements();
        void logOutRevenueCat();
      }
      return outcome;
    } finally {
      setBusy(false);
    }
  }, []);

  const hasAppleIdentity = useMemo(
    () => !!session && accessTokenHasAppleIdentity(session.accessToken),
    // The token (not the user object) carries the identity claims; it changes on refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session?.accessToken],
  );
  const canReauthWithApple = configured && isNativeIOS() && nativeAuthPlugin() !== null;

  const reauthenticateWithApple = useCallback(async (): Promise<AppleReauthOutcome> => {
    const plugin = nativeAuthPlugin();
    if (!configured || !isNativeIOS() || !plugin) {
      return { ok: false, canceled: false, unavailable: true, message: "Sign in with Apple can’t be confirmed here." };
    }
    try {
      const nativeResult = await plugin.signInWithApple({ nonce: await sha256Hex(randomNonce()) });
      if ("canceled" in nativeResult && nativeResult.canceled === true) return { ok: false, canceled: true };
      const code = "authorizationCode" in nativeResult ? nativeResult.authorizationCode : "";
      if (typeof code !== "string" || !code.trim()) {
        return { ok: false, canceled: false, unavailable: false, message: "Apple didn’t confirm. Try again." };
      }
      return { ok: true, authorizationCode: code };
    } catch (error) {
      return {
        ok: false,
        canceled: false,
        unavailable: false,
        message:
          nativeErrorCode(error) === "APPLE_ACCOUNT_UNAVAILABLE"
            ? "Couldn’t reach your Apple Account. Check you’re signed in to Apple in Settings."
            : "Apple didn’t confirm. Try again.",
      };
    }
  }, [configured]);

  // SyncProvider (a child) reads and consumes the flag in its own effect, which runs before this one in the
  // same commit; clearing here means a flag nobody consumed can never leak into a later account change.
  const consumeEraseLocal = useCallback(() => {
    const teardown = eraseLocalRef.current;
    eraseLocalRef.current = null;
    return teardown;
  }, []);
  useEffect(() => {
    eraseLocalRef.current = null;
  }, [session?.user?.id]);

  const resendVerificationEmail = useCallback(async (email: string): Promise<AuthOutcome> => {
    if (busy) return { ok: false, message: "Please wait a moment.", session: null, needsConfirmation: false };
    setBusy(true);
    setError(null);
    try {
      const outcome = await authResendVerification(email);
      if (!outcome.ok) setError(outcome.message);
      return outcome;
    } finally {
      setBusy(false);
    }
  }, [busy]);

  const verifyEmailOtp = useCallback(async (email: string, token: string): Promise<AuthOutcome> => {
    if (busy) return { ok: false, message: "Please wait a moment.", session: null, needsConfirmation: false };
    setBusy(true);
    setError(null);
    try {
      const outcome = await authVerifyEmailOtp(email, token);
      if (outcome.ok && outcome.session) {
        syncAnalyticsIdentity(outcome.session);
        setSession(outcome.session);
      }
      if (!outcome.ok) setError(outcome.message);
      return outcome;
    } finally {
      setBusy(false);
    }
  }, [busy, syncAnalyticsIdentity]);

  const clearError = useCallback(() => setError(null), []);
  const oauthUrl = useCallback(
    (provider: "apple" | "google") => (configured ? buildOAuthUrl(provider) : null),
    [configured],
  );

  const signInWithOAuth = useCallback(async (provider: "apple" | "google"): Promise<OAuthOutcome> => {
    // `reason` is a coarse failure category (no error text), so the dashboard can
    // split real failures from Apple review devices with no Apple Account.
    const fail = (
      platform: "ios" | "web",
      reason: OAuthFailureReason,
      options: { message?: string; native?: NativeFailureDetails; attempt?: number } = {},
    ): OAuthOutcome => {
      const message = options.message ?? OAUTH_FAILURE_MESSAGE[provider];
      const native = options.native ?? {};
      trackEvent("auth_oauth_failed", {
        provider,
        platform,
        reason,
        error_code: native.error_code,
        underlying_domain: native.underlying_domain,
        underlying_code: native.underlying_code,
        attempt: options.attempt,
      });
      setError(message);
      return { ok: false, canceled: false, message, session: null, needsConfirmation: false, reason };
    };

    // After iOS said no Apple Account, further Apple taps do nothing until the app returns to the foreground:
    // no iOS call and no events. The button stays enabled; the error and helper stay on screen.
    if (provider === "apple" && appleSuppressed.current) {
      return { ok: false, canceled: true, message: "", session: null, needsConfirmation: false };
    }

    // A ref, not just `busy` state: two taps in the same tick both see the old state.
    // An extra tap while a sheet is opening is ignored silently (treated like a cancel).
    if (busy || oauthInFlight.current) {
      return { ok: false, canceled: true, message: "", session: null, needsConfirmation: false };
    }

    if (!isNativeIOS()) {
      const url = configured ? buildOAuthUrl(provider) : null;
      if (!url) return fail("web", configured ? "no_auth_url" : "not_configured");
      trackEvent("auth_oauth_started", { provider, platform: "web" });
      window.location.assign(url);
      return { ok: true, canceled: false, message: "", session: null, needsConfirmation: false };
    }

    oauthInFlight.current = true;
    setBusy(true);
    setError(null);
    const attempt = ++oauthAttempts.current[provider];
    trackEvent("auth_oauth_started", { provider, platform: "ios" });
    const failIos = (
      reason: OAuthFailureReason,
      options: { message?: string; native?: NativeFailureDetails } = {},
    ): OAuthOutcome => fail("ios", reason, { ...options, attempt });
    try {
      const plugin = nativeAuthPlugin();
      if (!configured || !plugin) return failIos(configured ? "no_native_plugin" : "not_configured");

      let outcome: AuthOutcome | null = null;
      if (provider === "apple") {
        const rawNonce = randomNonce();
        const hashedNonce = await sha256Hex(rawNonce);
        const nativeResult = await plugin.signInWithApple({ nonce: hashedNonce });
        if ("canceled" in nativeResult && nativeResult.canceled === true) {
          trackEvent("auth_oauth_canceled", { provider, platform: "ios" });
          return { ok: false, canceled: true, message: "", session: null, needsConfirmation: false };
        }
        const idToken = "identityToken" in nativeResult ? nativeResult.identityToken : "";
        if (typeof idToken !== "string" || !idToken.trim()) return failIos("no_identity_token");
        outcome = await signInWithAppleIdToken(idToken, rawNonce);
      } else {
        const codeVerifier = createCodeVerifier();
        const codeChallenge = await codeChallengeS256(codeVerifier);
        const authUrl = nativeOAuthUrl("google", codeChallenge);
        if (!authUrl) return failIos("no_auth_url");
        const webResult = await plugin.startWebAuth({ url: authUrl, callbackScheme: NATIVE_OAUTH_CALLBACK_SCHEME });
        if ("canceled" in webResult && webResult.canceled === true) {
          trackEvent("auth_oauth_canceled", { provider, platform: "ios" });
          return { ok: false, canceled: true, message: "", session: null, needsConfirmation: false };
        }
        const callbackUrl = "callbackUrl" in webResult ? webResult.callbackUrl : "";
        if (typeof callbackUrl !== "string" || !callbackUrl) return failIos("no_callback");
        const parsed = parseNativeOAuthCallback(callbackUrl);
        if (!parsed.ok) return failIos("bad_callback");
        outcome = await exchangePkceCode(parsed.code, codeVerifier);
      }

      if (!outcome.ok || !outcome.session) return failIos("token_exchange_failed");
      verifiedCallbackToken.current = outcome.session.accessToken;
      syncAnalyticsIdentity(outcome.session);
      setSession(outcome.session);
      trackEvent("auth_oauth_succeeded", { provider, platform: "ios" });
      return { ...outcome, canceled: false };
    } catch (error) {
      const native = nativeFailureDetails(error);
      if (nativeErrorCode(error) === "APPLE_ACCOUNT_UNAVAILABLE") {
        appleSuppressed.current = true;
        return failIos("apple_account_unavailable", { message: APPLE_ACCOUNT_UNAVAILABLE_MESSAGE, native });
      }
      return failIos("native_error", { native });
    } finally {
      oauthInFlight.current = false;
      setBusy(false);
    }
  }, [busy, configured, syncAnalyticsIdentity]);

  const claimFoundingPremium = useCallback(
    async (options?: { variant?: "subscribe" | "claim" | null }): Promise<ClaimExecutionResult> => {
      const currentSession = session;
      const result = await executeFoundingClaim({
        accessToken: currentSession?.accessToken,
        variant: options?.variant,
        existingAccountClaimedAt: currentSession?.user?.foundingPremiumClaimedAt ?? null,
      });
      if (result.user || result.status === "claimed" || result.status === "already_claimed") {
        setSession((current) => {
          if (!current) return current;
          const nextUser: AuthUser = {
            ...current.user,
            ...(result.user ?? {}),
            foundingPremiumClaimedAt: result.user?.foundingPremiumClaimedAt ?? result.claimedAt,
            ...(options?.variant && !result.user?.paywallVariant ? { paywallVariant: options.variant } : {}),
          };
          return { ...current, user: nextUser };
        });
      }
      return result;
    },
    [session],
  );

  const savePaywallVariant = useCallback(
    async (variant: "subscribe" | "claim"): Promise<void> => {
      if (!session?.accessToken) return;
      const token = session.accessToken;
      const result = await authSavePaywallVariant(variant, token);
      if (result.ok) {
        setSession((current) =>
          current && current.accessToken === token
            ? { ...current, user: { ...current.user, paywallVariant: variant } }
            : current,
        );
      }
    },
    [session?.accessToken],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      status: session ? "authenticated" : "guest",
      user: session?.user ?? null,
      configured,
      busy,
      error,
      signUpWithEmail,
      signInWithEmail,
      signOut,
      deleteAccount,
      hasAppleIdentity,
      canReauthWithApple,
      reauthenticateWithApple,
      consumeEraseLocal,
      resendVerificationEmail,
      verifyEmailOtp,
      clearError,
      oauthUrl,
      signInWithOAuth,
      appleSignInBlocked,
      claimFoundingPremium,
      savePaywallVariant,
    }),
    [session, configured, busy, error, signUpWithEmail, signInWithEmail, signOut, deleteAccount, hasAppleIdentity, canReauthWithApple, reauthenticateWithApple, consumeEraseLocal, resendVerificationEmail, verifyEmailOtp, clearError, oauthUrl, signInWithOAuth, appleSignInBlocked, claimFoundingPremium, savePaywallVariant],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Like useAuth, but null outside an AuthProvider (some tests mount screens without one). */
export function useAuthOptional(): AuthContextValue | null {
  return useContext(AuthContext);
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside provider");
  return ctx;
}
