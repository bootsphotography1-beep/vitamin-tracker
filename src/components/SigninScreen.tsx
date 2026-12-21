import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useT } from "../i18n";
import { useDisclosureState } from "../lib/disclosureState";
import { useAuth } from "../state/AuthContext";
import { useAppState } from "../state/AppStateContext";
import { Button } from "./ui/Button";
import { InputField } from "./ui/InputField";
import { Icon } from "./ui/Icon";
import { OnboardingProgress } from "./onboarding/OnboardingProgress";
import { OnboardingBackButton } from "./onboarding/OnboardingIdentity";
import { trackEvent } from "../lib/analytics";
import { haptic } from "../lib/haptics";
import { PRIVACY_POLICY_URL } from "../lib/aiConsent";
import { TERMS_URL } from "../lib/legalLinks";

import "../styles/onboarding-v3-shell.css";

type Mode = "signup" | "signin";

function AppleBrandMark() {
  return (
    <svg className="oauth-brand-mark" width="16" height="16" viewBox="0 0 17 20" fill="currentColor" aria-hidden="true">
      <path d="M13.68 10.6c-.02-2.06 1.68-3.05 1.76-3.1-.96-1.4-2.46-1.59-2.99-1.61-1.26-.13-2.48.75-3.12.75-.65 0-1.64-.73-2.7-.71-1.39.02-2.67.81-3.38 2.05-1.45 2.5-.37 6.2 1.03 8.23.69 1 1.51 2.11 2.59 2.07 1.04-.04 1.43-.67 2.69-.67 1.25 0 1.61.67 2.71.65 1.12-.02 1.83-1.02 2.51-2.02.8-1.16 1.12-2.29 1.14-2.35-.03-.01-2.22-.85-2.24-3.29ZM11.62 4.35c.57-.7.96-1.66.85-2.63-.82.03-1.83.55-2.42 1.24-.52.61-.98 1.59-.86 2.53.92.07 1.86-.47 2.43-1.14Z" />
    </svg>
  );
}

function GoogleBrandMark() {
  return (
    <svg className="oauth-brand-mark" width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.71H.96v2.33A9 9 0 0 0 9 18Z" />
      <path fill="#FBBC05" d="M3.97 10.71A5.4 5.4 0 0 1 3.69 9c0-.59.1-1.17.28-1.71V4.96H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.04l3.01-2.33Z" />
      <path fill="#EA4335" d="M9 3.58c1.32 0 2.51.45 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.96l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58Z" />
    </svg>
  );
}

export interface SigninScreenProps {
  initialMode?: Mode;
  onModeChange?: (mode: Mode) => void;
  onBack?: () => void;
  /** Called on a real, successful sign-up/sign-in with a session. */
  onSuccess?: () => void;
  heading?: string;
  subtitle?: string;
  hideBack?: boolean;
  /** Quiet context line, e.g. the meal already waiting in the diary. */
  summaryNote?: string;
  /** Richer context than `summaryNote` (shown in its place), e.g. the
   *  onboarding's own first meal drawn as its ring. */
  summary?: ReactNode;
  onboarding?: boolean;
  /** Optional skip-for-now path during onboarding. */
  onContinueAsGuest?: () => void;
}

/** Account access. Sign-up/sign-in always work: hosted GoTrue when the public
 *  config is present, a real persisted on-device account otherwise. There is
 *  no guest path and no dead OAuth button — social options only appear when
 *  they can actually complete. */
export function SigninScreen(props: SigninScreenProps = {}) {
  const t = useT();
  const {
    initialMode = "signup",
    onModeChange,
    onBack,
    onSuccess,
    onContinueAsGuest,
    heading,
    subtitle,
    hideBack,
    summaryNote,
    summary,
    onboarding,
  } = props;
  const { dispatch } = useAppState();
  const auth = useAuth();
  // The parent mirrors tab changes back to initialMode. Keep the original entry
  // point so switching tabs never restores the setup header on the Welcome shortcut.
  const [fromWelcome] = useState(() => onboarding && initialMode === "signin" && !summary && !summaryNote);
  const [mode, setMode] = useState<Mode>(initialMode);
  const [emailExpanded, setEmailExpanded] = useDisclosureState<boolean>("signin-email-expanded", false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [verifyEmail, setVerifyEmail] = useState<string | null>(null);
  const [verifyCode, setVerifyCode] = useState("");
  const [verifyFeedback, setVerifyFeedback] = useState<string | null>(null);
  /** The last Sign in with Apple attempt failed: show the Apple-only prompt (continue as guest, or sign in another way). */
  const [appleFailed, setAppleFailed] = useState(false);
  /** iOS said no Apple Account on this device: show the Settings / Google / email helper under Apple. */
  const [appleAccountMissing, setAppleAccountMissing] = useState(false);
  /** Bumped by "Sign in another way" so the email field gets focus once it is revealed. */
  const [focusEmailRequest, setFocusEmailRequest] = useState(0);
  const emailSection = useRef<HTMLElement>(null);
  const verifyHeading = useRef<HTMLHeadingElement>(null);
  /** "Skip for now" asks first: what a guest gives up (owner, 2026-12-04). */
  const [confirmSkip, setConfirmSkip] = useState(false);
  const skipHeading = useRef<HTMLHeadingElement>(null);
  const modes = useRef<Record<Mode, HTMLButtonElement | null>>({ signup: null, signin: null });
  const id = useId();

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (verifyEmail) verifyHeading.current?.focus();
  }, [verifyEmail]);

  useEffect(() => {
    if (confirmSkip) skipHeading.current?.focus();
  }, [confirmSkip]);

  // After "Sign in another way" reveals the email form, focus its first field (runs after the unhide commits).
  useEffect(() => {
    if (focusEmailRequest === 0) return;
    emailSection.current?.querySelector("input")?.focus();
  }, [focusEmailRequest]);

  const complete = () => {
    if (mode === "signup") haptic(onboarding ? "success" : "medium");
    if (onboarding) trackEvent("onboarding_account_submitted", { mode, status: "succeeded" });
    if (onSuccess) onSuccess();
    else dispatch({ type: "navigate", view: "diary" });
  };

  const back = () => {
    if (confirmSkip) {
      setConfirmSkip(false);
      return;
    }
    if (onBack) onBack();
    else dispatch({ type: "navigate", view: "preferences" });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setLocalError(null);
    setAppleFailed(false);
    setAppleAccountMissing(false);
    auth.clearError();
    const outcome = mode === "signup"
      ? await auth.signUpWithEmail(email, password)
      : await auth.signInWithEmail(email, password);
    if (!outcome.ok) {
      if (onboarding) trackEvent("onboarding_account_submitted", { mode, status: "failed" });
      setLocalError(outcome.message);
      return;
    }
    if (outcome.needsConfirmation) {
      if (onboarding) trackEvent("onboarding_account_submitted", { mode, status: "needs_confirmation" });
      setVerifyEmail(email.trim());
      setPassword("");
      setVerifyCode("");
      setVerifyFeedback(null);
      return;
    }
    if (outcome.session) complete();
  };

  const startOAuth = async (provider: "apple" | "google") => {
    if (auth.busy) return;
    // A repeat Apple tap after "no Apple Account" makes no iOS call, so keep the explanation on screen.
    if (provider === "apple" && auth.appleSignInBlocked()) return;
    setLocalError(null);
    setAppleFailed(false);
    setAppleAccountMissing(false);
    auth.clearError();
    // Both native and web flows go through signInWithOAuth: native uses the
    // MikeAuth plugin (Apple nonce / ASWebAuthenticationSession), web uses
    // S256 PKCE with a sessionStorage verifier and /auth/callback redirect.
    const outcome = await auth.signInWithOAuth(provider);
    if (outcome.canceled) return;
    setAppleAccountMissing(provider === "apple" && outcome.reason === "apple_account_unavailable");
    setAppleFailed(provider === "apple" && !outcome.ok);
    if (!outcome.ok) {
      setLocalError(outcome.message);
      return;
    }
    if (outcome.session) complete();
  };

  const shownError = localError ?? auth.error;

  /** Reveal the email form (it may sit behind "Use email instead") and put the cursor in it. */
  const signInAnotherWay = () => {
    setEmailExpanded(true);
    setFocusEmailRequest((count) => count + 1);
  };

  // Only a failed Sign in with Apple offers these two choices; other errors (such as a wrong email password) don't.
  const applePrompt = appleFailed ? (
    <div className="signin-apple-prompt" role="group" aria-label={t("Other ways to continue")}>
      <p className="signin-apple-hint">{t("Continue without an account, or sign in another way?")}</p>
      {onboarding && onContinueAsGuest ? (
        <Button
          variant="secondary"
          full
          className="signin-guest-continue"
          data-testid="signin-continue-without-account"
          data-sfx="none"
          onClick={() => {
            haptic("light");
            onContinueAsGuest();
          }}
        >
          {t("Continue without an account")}
        </Button>
      ) : null}
      <Button
        variant="secondary"
        full
        className="signin-another-way"
        data-testid="signin-another-way"
        data-sfx={onboarding ? "none" : undefined}
        onClick={signInAnotherWay}
      >
        {t("Sign in another way")}
      </Button>
    </div>
  ) : null;

  const chooseMode = (next: Mode) => {
    if (onboarding) haptic("light");
    setMode(next);
    onModeChange?.(next);
    setLocalError(null);
    setAppleFailed(false);
    setAppleAccountMissing(false);
    setVerifyEmail(null);
    setVerifyCode("");
    setVerifyFeedback(null);
    auth.clearError();
  };

  const verify = async (event: FormEvent) => {
    event.preventDefault();
    if (!verifyEmail || auth.busy) return;
    setLocalError(null);
    setVerifyFeedback(null);
    const outcome = await auth.verifyEmailOtp(verifyEmail, verifyCode);
    if (outcome.session) complete();
    else if (outcome.ok) {
      chooseMode("signin");
      setVerifyFeedback(outcome.message);
    }
  };

  const resend = async () => {
    if (!verifyEmail || auth.busy) return;
    setLocalError(null);
    setVerifyFeedback(null);
    const outcome = await auth.resendVerificationEmail(verifyEmail);
    if (outcome.ok) setVerifyFeedback(outcome.message);
  };

  const providers = auth.configured || onboarding ? (
    <div className="signin-providers">
      <Button
        variant="secondary"
        className="oauth-btn signin-apple"
        disabled={auth.busy || !auth.configured}
        hapticKind={onboarding ? "light" : undefined}
        data-sfx={onboarding ? "none" : undefined}
        data-onb-cta={onboarding || undefined}
        onClick={() => void startOAuth("apple")}
      >
        <AppleBrandMark />
        {t("Continue with Apple")}
      </Button>
      {appleAccountMissing ? (
        <p className="signin-apple-hint">
          {t("Sign in with Apple needs an Apple Account signed in (Settings). You can use Google or email instead.")}
        </p>
      ) : null}
      <Button
        variant="secondary"
        className="oauth-btn signin-google"
        disabled={auth.busy || !auth.configured}
        hapticKind={onboarding ? "light" : undefined}
        data-sfx={onboarding ? "none" : undefined}
        onClick={() => void startOAuth("google")}
      >
        <GoogleBrandMark />
        {t("Continue with Google")}
      </Button>
    </div>
  ) : null;

  return (
    <div
      className={onboarding ? "signin fm-inner signin-onboarding fm-shell-account" : "signin"}
      data-from-welcome={fromWelcome || undefined}
    >
      {onboarding ? (
        <div className="fm-top" data-onb-header>
          <OnboardingBackButton onClick={back} />
          {!fromWelcome ? <OnboardingProgress chapter={4} fill={1 / 2} /> : null}
        </div>
      ) : null}
      {verifyEmail ? (
        <>
          <div className="screen-head">
            <h1 ref={verifyHeading} className={onboarding ? "fm-title" : "heading"} tabIndex={-1}>{t("Verify your email")}</h1>
          </div>
          <section className="signin-account" data-testid="signin-verify-email">
            <p className="card-body">
              {onboarding
                ? t.rich("Code sent to <b>{email}</b>.", { b: (s) => <strong>{s}</strong> }, { email: verifyEmail })
                : t.rich("We sent a link to <b>{email}</b>. Open the link or enter the code from your email.", { b: (s) => <strong>{s}</strong> }, { email: verifyEmail })}
            </p>
            <form onSubmit={verify}>
              <InputField
                label={t("Verification code")}
                type="text"
                autoComplete="one-time-code"
                inputMode="numeric"
                value={verifyCode}
                disabled={auth.busy}
                onChange={(event) => setVerifyCode(event.target.value)}
              />
              {shownError ? <p className="field-error" role="alert">{shownError}</p> : null}
              {verifyFeedback ? <p className="card-body" role="status">{verifyFeedback}</p> : null}
              <Button type="submit" data-testid="signin-verify-submit" disabled={auth.busy || !verifyCode.trim()}>{t("Verify email")}</Button>
              <Button type="button" variant="secondary" data-testid="signin-resend-email" disabled={auth.busy} onClick={resend}>{t("Resend verification email")}</Button>
              <button type="button" className="text-link" data-testid="signin-back-to-signin" disabled={auth.busy} onClick={() => chooseMode("signin")}>
                {t("Back to sign in")}
              </button>
            </form>
          </section>
        </>
      ) : confirmSkip && onContinueAsGuest ? (
        <>
          <div className="screen-head">
            <h1 ref={skipHeading} className={onboarding ? "fm-title" : "heading"} tabIndex={-1}>{t("Are you sure?")}</h1>
          </div>
          <p className="screen-sub">{t("If you continue as a guest:")}</p>
          <section className="signin-account signin-skip-confirm" data-testid="signin-skip-confirm">
            <ul className="signin-skip-list">
              <li>
                <Icon name="close" size={20} />
                <span>{t.rich("<b>Your diary is saved only here.</b> It isn't backed up, so if you delete the app, it's gone.", { b: (s) => <strong>{s}</strong> })}</span>
              </li>
              <li>
                <Icon name="close" size={20} />
                <span><strong>{t("It won't sync across your devices.")}</strong></span>
              </li>
              <li>
                <Icon name="close" size={20} />
                <span>{t.rich("<b>You can't talk to Mike.</b> Mike answers questions only with an account.", { b: (s) => <strong>{s}</strong> })}</span>
              </li>
            </ul>
            <Button
              type="button"
              data-testid="signin-skip-create-account"
              onClick={() => {
                setConfirmSkip(false);
                chooseMode("signup");
              }}
            >
              {t("Create account")}
            </Button>
            <button
              type="button"
              className="mike-button mike-button-full mike-button-quiet signin-skip-btn"
              data-testid="signin-skip-continue"
              onClick={onContinueAsGuest}
            >
              {t("Continue as guest")}
            </button>
          </section>
        </>
      ) : (
        <>
          <div className="screen-head">
            <h1 className={onboarding ? "fm-title" : "heading"} tabIndex={-1}>{heading ?? (mode === "signup" ? t("Create your account") : t("Sign in"))}</h1>
            {!onboarding && !hideBack ? <button type="button" className="text-link" onClick={back}>{t("Back")}</button> : null}
          </div>
          {(mode === "signin" || onboarding) && subtitle ? (
            <p className="screen-sub">{subtitle}</p>
          ) : fromWelcome ? (
            <p className="screen-sub">
              {mode === "signin" ? t("Pick up where you left off.") : t("Choose how to sign in to Mike.")}
            </p>
          ) : null}
          {summary ? summary : summaryNote ? (
            <p className="signin-receipt">
              <Icon name="check" size={20} />
              <span>{summaryNote}</span>
            </p>
          ) : null}

          {onboarding ? (
            <>
              {providers}
              <button
                type="button"
                className="text-link signin-email-toggle"
                data-testid="signin-use-email"
                data-sfx="none"
                aria-expanded={emailExpanded}
                aria-controls={`${id}-email`}
                onClick={() => {
                  haptic("light");
                  setEmailExpanded(!emailExpanded);
                }}
              >
                {t("Use email instead")}
                {fromWelcome ? <Icon name="chevronDown" size={16} /> : null}
              </button>
              {!emailExpanded && shownError ? <p className="field-error" role="alert">{shownError}</p> : null}
              {applePrompt}
            </>
          ) : (
            // Apple and Google sit above the email form outside onboarding too (feedback 150): in a sheet on a
            // smaller iPhone, or with the keyboard up, buttons below the form were off screen and read as missing.
            <>
              {providers}
              {applePrompt}
            </>
          )}

          <section
            ref={emailSection}
            id={onboarding ? `${id}-email` : undefined}
            className="signin-account"
            data-testid="signin-account-card"
            hidden={onboarding && !emailExpanded}
            {...(onboarding && !emailExpanded ? { inert: "", "aria-hidden": true } : {})}
          >
            <div className="signin-email-fields">
              <div className="mike-segmented" role="tablist" aria-label={t("Choose sign-up or sign-in")}>
                {(["signup", "signin"] as const).map((option) => (
                  <button
                    key={option}
                    ref={(element) => { modes.current[option] = element; }}
                    id={`${id}-${option}`}
                    type="button"
                    role="tab"
                    aria-selected={mode === option}
                    aria-controls={`${id}-panel`}
                    tabIndex={mode === option ? 0 : -1}
                    className={`mike-segmented-btn${mode === option ? " is-selected" : ""}`}
                    data-sfx={onboarding ? "none" : undefined}
                    onClick={() => chooseMode(option)}
                    onKeyDown={(event) => {
                      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                      event.preventDefault();
                      const next = event.key === "Home" ? "signup" : event.key === "End" ? "signin" : option === "signup" ? "signin" : "signup";
                      chooseMode(next);
                      modes.current[next]?.focus();
                    }}
                  >
                    {option === "signup" ? t("Sign up") : t("Sign in")}
                  </button>
                ))}
              </div>

              <form id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${mode}`} onSubmit={submit} noValidate>
                <InputField
                  label={t("Email address")}
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  disabled={auth.busy}
                  onChange={(event) => setEmail(event.target.value)}
                />
                <InputField
                  label={t("Password")}
                  type="password"
                  autoComplete={mode === "signup" ? "new-password" : "current-password"}
                  placeholder={mode === "signup" ? t("At least 8 characters") : t("Your password")}
                  value={password}
                  disabled={auth.busy}
                  onChange={(event) => setPassword(event.target.value)}
                />
                {shownError ? (
                  <p className="field-error" role="alert">{shownError}</p>
                ) : null}
                {verifyFeedback ? <p className="card-body" role="status">{verifyFeedback}</p> : null}
                <Button type="submit" disabled={auth.busy}>
                  {auth.busy ? t("Working…") : mode === "signup" ? t("Create account") : t("Sign in")}
                </Button>
              </form>
            </div>
          </section>


          {onboarding ? (
            <p className="signin-legal" data-testid="signin-legal">
              {t.rich("By continuing you agree to the <terms>Terms</terms> and <privacy>Privacy policy</privacy>.", {
                terms: (s) => <a href={TERMS_URL} target="_blank" rel="noopener noreferrer" data-testid="signin-terms-link">{s}</a>,
                privacy: (s) => <a href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer" data-testid="signin-privacy-link">{s}</a>,
              })}
            </p>
          ) : null}

          {onContinueAsGuest ? (
            <div className="signin-skip-wrap">
              <button
                type="button"
                className={fromWelcome ? "text-link signin-skip-btn" : "mike-button mike-button-full mike-button-quiet signin-skip-btn"}
                data-testid="signin-skip-account"
                data-sfx={onboarding ? "none" : undefined}
                onClick={() => {
                  if (onboarding) {
                    haptic("light");
                    onContinueAsGuest();
                  } else setConfirmSkip(true);
                }}
              >
                {t("Skip for now")}
              </button>
              {!onboarding ? (
                <p className="signin-skip-note">{t("Signing up is optional. You can use Mike privately here and create an account anytime in Settings.")}</p>
              ) : null}
            </div>
          ) : null}
        </>
      )}

    </div>
  );
}
