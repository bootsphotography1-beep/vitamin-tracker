import { useAuth } from "../state/AuthContext";
import { useAppState } from "../state/AppStateContext";
import { Button } from "./ui/Button";

/** Account & sync. An account is always available: hosted Supabase when
 *  configured, a real on-device account otherwise. */
export function AccountScreen() {
  const { dispatch } = useAppState();
  const auth = useAuth();

  const signOut = async () => {
    const outcome = await auth.signOut();
    if (outcome.ok) dispatch({ type: "toast", toast: { kind: "info", message: "Signed out" } });
  };

  return (
    <>
      <div className="screen-head">
        <p className="heading">Account &amp; sync</p>
        <button type="button" className="text-link" onClick={() => dispatch({ type: "navigate", view: "preferences" })}>
          Back
        </button>
      </div>
      <p className="screen-sub">Manage your account on this device.</p>

      {auth.status === "authenticated" ? (
        <section className="card info-card" data-testid="account-signed-in">
          <p className="strong">Signed in</p>
          <p className="card-body">{auth.user?.email || "Your account"}</p>
          <p className="card-body">{auth.configured ? "Synced to your account" : "Saved on this device"}</p>
          <Button variant="secondary" disabled={auth.busy} onClick={signOut}>
            {auth.busy ? "Signing out…" : "Sign out"}
          </Button>
        </section>
      ) : (
        <section className="card info-card" data-testid="account-guest">
          <p className="strong">Sign up / Sign in</p>
          <p className="card-body">Create an account or sign in to keep your diary with you.</p>
          <Button onClick={() => dispatch({ type: "navigate", view: "signin" })}>
            Sign up / Sign in
          </Button>
        </section>
      )}

      {auth.error ? (
        <p className="field-error" role="alert">{auth.error}</p>
      ) : null}
    </>
  );
}
