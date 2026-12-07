import { useState } from "react";
import { useAuth } from "../state/AuthContext";
import { useAppState } from "../state/AppStateContext";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { DataExportPanel } from "./DataExportPanel";
import { Button } from "./ui/Button";
import { SyncStatusPanel } from "./SyncStatus";
import { DeleteAccountSheet } from "./DeleteAccountSheet";
import { usePremiumPaywallOptional } from "../state/PremiumPaywallContext";
import { isOfferOpen, readPaywallRecord } from "../lib/premiumOffer";
import "../styles/premium-paywall-shared.css";

export interface AccountScreenProps {
  onOpenPremium?: () => void;
}

/** Account & sync. An account is always available: hosted Supabase when
 *  configured, a real on-device account otherwise. */
export function AccountScreen({ onOpenPremium }: AccountScreenProps = {}) {
  const { dispatch } = useAppState();
  const auth = useAuth();
  const paywall = usePremiumPaywallOptional();
  const { profile, update } = useNutritionProfile();
  const [showExport, setShowExport] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const record = readPaywallRecord();
  const isClaimed = Boolean(
    paywall?.isClaimed ||
      auth.user?.foundingPremiumClaimedAt ||
      record?.claimedAt ||
      record?.pendingClaimAt,
  );
  const offerOpen = paywall ? paywall.isOfferOpen : isOfferOpen();
  const handleOpenPremium = onOpenPremium ?? (paywall ? () => paywall.openPaywall("account") : undefined);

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

      {isClaimed ? (
        <section className="card info-card pw-account-card" data-testid="account-premium-row">
          <div className="pw-account-row">
            <span className="pw-account-ic" aria-hidden="true">∞</span>
            <div className="pw-account-copy">
              <p className="strong">Founding member</p>
              <p className="card-body">Premium, free forever</p>
            </div>
            <Button variant="secondary" full={false} onClick={handleOpenPremium}>
              View pass
            </Button>
          </div>
        </section>
      ) : offerOpen ? (
        <section className="card info-card pw-account-card" data-testid="account-premium-row">
          <div className="pw-account-row">
            <span className="pw-account-ic" aria-hidden="true">∞</span>
            <div className="pw-account-copy">
              <p className="strong">Claim free Premium</p>
              <p className="card-body">Free forever if you claim by Dec 20</p>
            </div>
            <Button full={false} onClick={handleOpenPremium}>
              Claim
            </Button>
          </div>
        </section>
      ) : null}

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
