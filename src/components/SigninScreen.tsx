import { useState, type FormEvent } from "react";
import { useAuth } from "../state/AuthContext";
import { useAppState } from "../state/AppStateContext";
import { Button } from "./ui/Button";
import { InputField } from "./ui/InputField";

type Mode = "signup" | "signin";

/** Account access — with a first-class guest path. Cloud actions use real
 *  Supabase Auth only when the public config is present; an unconfigured
 *  build says so plainly and never fakes a sign-in or OAuth success. */
export function SigninScreen({
  onBack,
  onContinueAsGuest,
}: {
  onBack?: () => void;
  onContinueAsGuest?: () => void;
} = {}) {
  const { dispatch } = useAppState();
  const auth = useAuth();
  const [mode, setMode] = useState<Mode>("signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<string | null>(null);

  const back = () => (onBack ? onBack() : dispatch({ type: "navigate", view: "preferences" }));
  const continueAsGuest = () =>
    onContinueAsGuest ? onContinueAsGuest() : dispatch({ type: "navigate", view: "diary" });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setLocalError(null);
    setConfirmation(null);
    auth.clearError();
    const outcome = mode === "signup"
      ? await auth.signUpWithEmail(email, password)
      : await auth.signInWithEmail(email, password);
    if (!outcome.ok) {
      setLocalError(outcome.message);
      return;
    }
    if (outcome.needsConfirmation) {
      setConfirmation(outcome.message);
      return;
    }
    if (outcome.session) dispatch({ type: "navigate", view: "diary" });
  };

  const startOAuth = (provider: "apple" | "google") => {
    const url = auth.oauthUrl(provider);
    if (url) window.location.assign(url);
  };

  const shownError = localError ?? auth.error;

  return (
    <>
      <div className="screen-head">
        <h1 className="heading" tabIndex={-1}>{mode === "signup" ? "Sign up" : "Sign in"}</h1>
        <button type="button" className="text-link" onClick={back}>
          Back
        </button>
      </div>
      <p className="screen-sub">Keep your diary with you — or keep using Mike as a guest.</p>

      <section className="card info-card" data-testid="signin-guest-card">
        <p className="strong">No account needed</p>
        <p className="card-body">
          You don’t need an account to track meals, scan barcodes, or view nutrients. Sign up when you want to create custom foods or sync across devices.
        </p>
        <Button data-testid="signin-continue-guest" onClick={continueAsGuest}>
          Continue as guest
        </Button>
      </section>

      <section className="card info-card">
        <p className="strong">Cloud account</p>
        <div className="chip-row" role="group" aria-label="Choose sign-up or sign-in">
          <button
            type="button"
            aria-pressed={mode === "signup" ? "true" : "false"}
            className={`chip${mode === "signup" ? " chip-selected" : ""}`}
            onClick={() => { setMode("signup"); setLocalError(null); setConfirmation(null); auth.clearError(); }}
          >
            Sign up
          </button>
          <button
            type="button"
            aria-pressed={mode === "signin" ? "true" : "false"}
            className={`chip${mode === "signin" ? " chip-selected" : ""}`}
            onClick={() => { setMode("signin"); setLocalError(null); setConfirmation(null); auth.clearError(); }}
          >
            Sign in
          </button>
        </div>

        {!auth.configured ? (
          <p className="card-body" role="status">
            Cloud sign-in isn’t available yet. You can continue as a guest right now.
          </p>
        ) : null}

        <form onSubmit={submit} noValidate>
          <InputField
            label="Email address"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            disabled={!auth.configured || auth.busy}
            onChange={(event) => setEmail(event.target.value)}
          />
          <InputField
            label="Password"
            type="password"
            autoComplete={mode === "signup" ? "new-password" : "current-password"}
            placeholder="At least 8 characters"
            value={password}
            disabled={!auth.configured || auth.busy}
            onChange={(event) => setPassword(event.target.value)}
          />
          {shownError ? (
            <p className="field-error" role="alert">{shownError}</p>
          ) : null}
          {confirmation ? (
            <p className="card-body" role="status">{confirmation}</p>
          ) : null}
          <Button type="submit" disabled={!auth.configured || auth.busy}>
            {auth.busy ? "Working…" : mode === "signup" ? "Create account" : "Sign in with email"}
          </Button>
        </form>
      </section>

      <section className="card info-card">
        <p className="strong">Apple</p>
        {!auth.configured ? (
          <p className="card-body">Cloud sign-in isn’t available yet.</p>
        ) : null}
        <Button disabled={!auth.configured || auth.busy} onClick={() => startOAuth("apple")}>
          Continue with Apple
        </Button>
      </section>

      <section className="card info-card">
        <p className="strong">Google</p>
        {!auth.configured ? (
          <p className="card-body">Cloud sign-in isn’t available yet.</p>
        ) : null}
        <Button disabled={!auth.configured || auth.busy} onClick={() => startOAuth("google")}>
          Continue with Google
        </Button>
      </section>

      <p className="card-body">
        For adults 18 and over. By continuing you agree to the Terms and Privacy Policy.
      </p>
    </>
  );
}
