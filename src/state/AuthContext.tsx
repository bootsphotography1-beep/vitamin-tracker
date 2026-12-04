import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
  signInWithAppleIdToken,
  signInWithEmail as authSignIn,
  signOut as authSignOut,
  signUpWithEmail as authSignUp,
  verifyEmailOtp as authVerifyEmailOtp,
  writeStoredSession,
  type AuthOutcome,
  type AuthSession,
  type DeleteAccountOutcome,
} from "../lib/supabaseAuth";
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

export interface OAuthOutcome extends AuthOutcome {
  canceled: boolean;
}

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

export interface AuthState {
  status: "guest" | "authenticated";
  user: { id: string; email: string } | null;
  /** False until a real hosted Supabase env is present. Local on-device
   *  accounts work in either case; OAuth only works when this is true. */
  configured: boolean;
  busy: boolean;
  error: string | null;
}

interface AuthContextValue extends AuthState {
  signUpWithEmail: (email: string, password: string) => Promise<AuthOutcome>;
  signInWithEmail: (email: string, password: string) => Promise<AuthOutcome>;
  signOut: () => Promise<AuthOutcome>;
  /** Permanently delete the signed-in account. On success the session is cleared (signed out);
   *  on any failure the session is kept so the user can retry. Local diary data is untouched. */
  deleteAccount: () => Promise<DeleteAccountOutcome>;
  resendVerificationEmail: (email: string) => Promise<AuthOutcome>;
  verifyEmailOtp: (email: string, token: string) => Promise<AuthOutcome>;
  clearError: () => void;
  oauthUrl: (provider: "apple" | "google") => string | null;
  signInWithOAuth: (provider: "apple" | "google") => Promise<OAuthOutcome>;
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
        resetAnalytics();
        setSession(null);
        setError(message || null);
      },
    });
  }, [configured, sessionIsHosted]);

  useEffect(() => {
    if (session?.user?.id) {
      identifyUser(session.user.id, {
        auth_provider: session.accessToken.startsWith("local-") ? "local_device" : "supabase",
      });
    }
  }, [session?.user?.id, session?.accessToken]);

  const signUpWithEmail = useCallback(async (email: string, password: string): Promise<AuthOutcome> => {
    if (busy) return { ok: false, message: "Please wait a moment.", session: null, needsConfirmation: false };
    setBusy(true);
    setError(null);
    try {
      const outcome = await authSignUp(email, password);
      if (outcome.ok && outcome.session) setSession(outcome.session);
      if (!outcome.ok) setError(outcome.message);
      return outcome;
    } finally {
      setBusy(false);
    }
  }, [busy]);

  const signInWithEmail = useCallback(async (email: string, password: string): Promise<AuthOutcome> => {
    if (busy) return { ok: false, message: "Please wait a moment.", session: null, needsConfirmation: false };
    setBusy(true);
    setError(null);
    try {
      const outcome = await authSignIn(email, password);
      if (outcome.ok && outcome.session) setSession(outcome.session);
      if (!outcome.ok) setError(outcome.message);
      return outcome;
    } finally {
      setBusy(false);
    }
  }, [busy]);

  const signOut = useCallback(async (): Promise<AuthOutcome> => {
    setBusy(true);
    setError(null);
    try {
      const outcome = await authSignOut();
      clearStoredSession();
      setSession(null);
      resetAnalytics();
      if (!outcome.ok) setError(outcome.message);
      return outcome;
    } finally {
      setBusy(false);
    }
  }, []);

  const deleteAccount = useCallback(async (): Promise<DeleteAccountOutcome> => {
    setBusy(true);
    setError(null);
    try {
      const outcome = await authDeleteAccount();
      if (outcome.ok) {
        // The account (and every session of it) no longer exists: same local teardown as a sign-out.
        clearStoredSession();
        setSession(null);
        resetAnalytics();
      }
      return outcome;
    } finally {
      setBusy(false);
    }
  }, []);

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
      if (outcome.ok && outcome.session) setSession(outcome.session);
      if (!outcome.ok) setError(outcome.message);
      return outcome;
    } finally {
      setBusy(false);
    }
  }, [busy]);

  const clearError = useCallback(() => setError(null), []);
  const oauthUrl = useCallback(
    (provider: "apple" | "google") => (configured ? buildOAuthUrl(provider) : null),
    [configured],
  );

  const signInWithOAuth = useCallback(async (provider: "apple" | "google"): Promise<OAuthOutcome> => {
    const fail = (platform: "ios" | "web", message = OAUTH_FAILURE_MESSAGE[provider]): OAuthOutcome => {
      trackEvent("auth_oauth_failed", { provider, platform });
      setError(message);
      return { ok: false, canceled: false, message, session: null, needsConfirmation: false };
    };

    // A ref, not just `busy` state: two taps in the same tick both see the old state.
    // An extra tap while a sheet is opening is ignored silently (treated like a cancel).
    if (busy || oauthInFlight.current) {
      return { ok: false, canceled: true, message: "", session: null, needsConfirmation: false };
    }

    if (!isNativeIOS()) {
      const url = configured ? buildOAuthUrl(provider) : null;
      if (!url) return fail("web");
      trackEvent("auth_oauth_started", { provider, platform: "web" });
      window.location.assign(url);
      return { ok: true, canceled: false, message: "", session: null, needsConfirmation: false };
    }

    oauthInFlight.current = true;
    setBusy(true);
    setError(null);
    trackEvent("auth_oauth_started", { provider, platform: "ios" });
    try {
      const plugin = nativeAuthPlugin();
      if (!configured || !plugin) return fail("ios");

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
        if (typeof idToken !== "string" || !idToken.trim()) return fail("ios");
        outcome = await signInWithAppleIdToken(idToken, rawNonce);
      } else {
        const codeVerifier = createCodeVerifier();
        const codeChallenge = await codeChallengeS256(codeVerifier);
        const authUrl = nativeOAuthUrl("google", codeChallenge);
        if (!authUrl) return fail("ios");
        const webResult = await plugin.startWebAuth({ url: authUrl, callbackScheme: NATIVE_OAUTH_CALLBACK_SCHEME });
        if ("canceled" in webResult && webResult.canceled === true) {
          trackEvent("auth_oauth_canceled", { provider, platform: "ios" });
          return { ok: false, canceled: true, message: "", session: null, needsConfirmation: false };
        }
        const callbackUrl = "callbackUrl" in webResult ? webResult.callbackUrl : "";
        if (typeof callbackUrl !== "string" || !callbackUrl) return fail("ios");
        const parsed = parseNativeOAuthCallback(callbackUrl);
        if (!parsed.ok) return fail("ios");
        outcome = await exchangePkceCode(parsed.code, codeVerifier);
      }

      if (!outcome.ok || !outcome.session) return fail("ios");
      setSession(outcome.session);
      trackEvent("auth_oauth_succeeded", { provider, platform: "ios" });
      return { ...outcome, canceled: false };
    } catch (error) {
      return nativeErrorCode(error) === "APPLE_ACCOUNT_UNAVAILABLE"
        ? fail("ios", APPLE_ACCOUNT_UNAVAILABLE_MESSAGE)
        : fail("ios");
    } finally {
      oauthInFlight.current = false;
      setBusy(false);
    }
  }, [busy, configured]);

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
      resendVerificationEmail,
      verifyEmailOtp,
      clearError,
      oauthUrl,
      signInWithOAuth,
    }),
    [session, configured, busy, error, signUpWithEmail, signInWithEmail, signOut, deleteAccount, resendVerificationEmail, verifyEmailOtp, clearError, oauthUrl, signInWithOAuth],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside provider");
  return ctx;
}
