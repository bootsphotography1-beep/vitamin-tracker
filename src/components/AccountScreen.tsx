import { useAuth } from "../state/AuthContext";
import { useAppState } from "../state/AppStateContext";
import { Button } from "./ui/Button";

/** Account & sync. Guest mode is a real state, not a broken sign-in: it can
 *  open the sign-up screen at any time, and a signed-in account can sign out. */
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
        <p className="heading">Account & sync</p>
        <button type="button" className="text-link" onClick={() => dispatch({ type: "navigate", view: "preferences" })}>
          Back
        </button>
      </div>
      <p className="screen-sub">Manage sign-in, data export and deletion.</p>

      {auth.status === "authenticated" ? (
        <section className="card info-card" data-testid="account-signed-in">
          <p className="strong">Signed in</p>
          <p className="card-body">{auth.user?.email || "Your account"}</p>
          <Button variant="secondary" disabled={auth.busy} onClick={signOut}>
            {auth.busy ? "Signing out…" : "Sign out"}
          </Button>
        </section>
      ) : (
        <section className="card info-card" data-testid="account-guest">
          <p className="strong">Guest</p>
          <p className="card-body">
            You’re tracking meals on this device without an account. You can log food, scan barcodes and view nutrients. Create an account when you want custom foods or sync.
          </p>
          {!auth.configured ? (
            <p className="card-body" role="status">
              Cloud sign-in isn’t available yet. You can continue as a guest right now.
            </p>
          ) : null}
          <Button onClick={() => dispatch({ type: "navigate", view: "signin" })}>
            Sign up / Sign in
          </Button>
        </section>
      )}

      {auth.error ? (
        <p className="field-error" role="alert">{auth.error}</p>
      ) : null}

      <section className="card info-card">
        <p className="strong">Data export</p>
        <p className="card-body">Data export isn’t available yet.</p>
        <Button disabled variant="secondary">Export my data</Button>
      </section>

      <section className="card info-card">
        <p className="strong">Delete account</p>
        <p className="card-body">Account deletion is unavailable in this preview.</p>
        <Button disabled variant="secondary">Delete account</Button>
      </section>
    </>
  );
}
