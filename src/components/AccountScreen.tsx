import { useState } from "react";
import { useAuth } from "../state/AuthContext";
import { useAppState } from "../state/AppStateContext";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { DataExportPanel } from "./DataExportPanel";
import { Button } from "./ui/Button";
import { SyncStatusPanel } from "./SyncStatus";
import { DeleteAccountSheet } from "./DeleteAccountSheet";

/** Account & sync. An account is always available: hosted Supabase when
 *  configured, a real on-device account otherwise. */
export function AccountScreen() {
  const { dispatch } = useAppState();
  const auth = useAuth();
  const { profile, update } = useNutritionProfile();
  const [showExport, setShowExport] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  if (showExport) {
    return (
      <DataExportPanel
        profile={profile}
        onUpdateProfile={update}
        onBack={() => setShowExport(false)}
      />
    );
  }

  const signOut = async () => {
    const outcome = await auth.signOut();
    if (outcome.ok) dispatch({ type: "toast", toast: { kind: "info", message: "Signed out" } });
  };

  return (
    <>
      <div className="screen-head">
        <h1 className="heading" tabIndex={-1}>Account &amp; sync</h1>
        <button type="button" className="text-link" onClick={() => dispatch({ type: "navigate", view: "preferences" })}>
          Back
        </button>
      </div>
      <p className="screen-sub">Manage your account on this device.</p>

      {auth.status === "authenticated" ? (
        <section className="card info-card" data-testid="account-signed-in">
          <p className="strong">Signed in</p>
          <p className="card-body">{auth.user?.email || "Your account"}</p>
          <SyncStatusPanel announce onSignIn={() => dispatch({ type: "navigate", view: "signin" })} />
          <Button variant="secondary" disabled={auth.busy} onClick={signOut}>
            {auth.busy ? "Signing out…" : "Sign out"}
          </Button>
          <button
            type="button"
            className="mike-delete-entry"
            data-testid="account-delete"
            disabled={auth.busy}
            onClick={() => setDeleteOpen(true)}
          >
            Delete account
          </button>
        </section>
      ) : (
        <section className="card info-card" data-testid="account-guest">
          <p className="strong">Sign up / Sign in</p>
          <p className="card-body">Everything already saves privately on this device. Create a free account or sign in anytime.</p>
          <Button onClick={() => dispatch({ type: "navigate", view: "signin" })}>
            Sign up / Sign in
          </Button>
        </section>
      )}

      <section className="card info-card">
        <p className="strong">Export &amp; backup data</p>
        <p className="card-body">Export a CSV spreadsheet or save a full JSON backup of your diary.</p>
        <Button variant="secondary" data-testid="account-open-export" onClick={() => setShowExport(true)}>
          Export &amp; backup data
        </Button>
      </section>

      {auth.error ? (
        <p className="field-error" role="alert">{auth.error}</p>
      ) : null}

      {deleteOpen ? (
        <DeleteAccountSheet
          onClose={() => setDeleteOpen(false)}
          onExport={() => {
            setDeleteOpen(false);
            setShowExport(true);
          }}
        />
      ) : null}
    </>
  );
}
