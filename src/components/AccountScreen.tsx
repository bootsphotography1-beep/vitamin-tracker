import { useRef, useState } from "react";
import { useT } from "../i18n";
import { useAuth } from "../state/AuthContext";
import { useAppState } from "../state/AppStateContext";
import { useSyncStatus } from "../state/SyncContext";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { DataExportPanel } from "./DataExportPanel";
import { describeAdoptionLine, describeKeptCopies, describeSetAside, describeSync, syncProblem, SyncStatusPanel } from "./SyncStatus";
import { eraseDeviceData, forgetDeletedAccountSyncState } from "./DeleteAccountSheet";
import { useFoundingNotice } from "../state/FoundingNoticeContext";
import { usePremiumOptional } from "../state/PremiumContext";
import { usePremiumPaywallOptional } from "../state/PremiumPaywallContext";
import { isOfferOpen } from "../lib/premiumOffer";
import { defaultState } from "../lib/storage";
import { haptic } from "../lib/haptics";
import { runAccountDeletion, startAccountDeletionWindow } from "../lib/accountDeletion";
import { useUndoToast } from "./motion/UndoToast";
import { MoCard, MoPageHead, MoRow, MoSection } from "./more/MoreUi";
import { usePlan } from "./more/identity";
import { clockLabel } from "./more/moreModel";
import { accountEmailLabel, signInTitle, syncRowValue } from "./more/accountModel";
import "../styles/premium-paywall-shared.css";

export interface AccountScreenProps {
  onOpenPremium?: () => void;
  /** Test seam: the page reload that follows erasing this device's data. */
  reload?: () => void;
}

const SUBSCRIPTIONS_URL = "https://apps.apple.com/account/subscriptions";

/** Account (Figma 303:6492 / 304:6781): sign-in and sync, Mike Premium, your data, and Delete account.
 *  Delete is instant with a 5 s Undo (303:6619 / 304:6908): no confirm prompt, ever. */
export function AccountScreen({ onOpenPremium, reload }: AccountScreenProps = {}) {
  const t = useT();
  const { dispatch } = useAppState();
  const auth = useAuth();
  const sync = useSyncStatus();
  const paywall = usePremiumPaywallOptional();
  const plan = usePlan();
  const { profile, update } = useNutritionProfile();
  const undo = useUndoToastSafe();
  const [showExport, setShowExport] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Latest auth for the deletion that runs after the Undo window, even if this screen has gone.
  const authRef = useRef(auth);
  authRef.current = auth;

  // Nothing about buying Premium shows while there is nothing to claim or buy.
  const reopen = useFoundingNotice();
  const onSale = Boolean(usePremiumOptional()?.paywallEnabled);
  const offerOpen = paywall ? paywall.isOfferOpen : isOfferOpen();
  const handleOpenPremium = onOpenPremium ?? (paywall ? () => paywall.openPaywall("account") : undefined);

  if (showExport) {
    return <DataExportPanel profile={profile} onUpdateProfile={update} onBack={() => setShowExport(false)} />;
  }

  const back = () => dispatch({ type: "navigate", view: "preferences" });

  const signOut = async () => {
    const outcome = await auth.signOut();
    if (outcome.ok) dispatch({ type: "toast", toast: { kind: "info", message: t("Signed out") } });
  };

  const startDelete = () => {
    if (deleting || auth.busy || !undo) return;
    haptic("warning");
    setDeleting(true);
    const ownerId = auth.user?.id ?? null;
    const onDevice = !auth.configured;
    const needsAppleReauth = auth.hasAppleIdentity === true && !onDevice && auth.canReauthWithApple === true;
    startAccountDeletionWindow(undo, {
      onUndone: () => {
        haptic("selection");
        setDeleting(false);
      },
      onCommit: () => {
        const current = authRef.current;
        void runAccountDeletion({
          ownerId,
          needsAppleReauth,
          reauthenticateWithApple: () => current.reauthenticateWithApple(),
          deleteAccount: (options) => current.deleteAccount(options),
          eraseDevice: () => {
            dispatch({ type: "restoreBackup", mode: "replace", backupState: defaultState() });
            eraseDeviceData();
          },
          forgetSyncState: (owner) => forgetDeletedAccountSyncState(owner, undefined, { dropRowOwners: true }),
        }).then((result) => {
          if (result.status === "deleted") {
            (reload ?? (() => window.location.reload()))();
            return;
          }
          setDeleting(false);
          dispatch({ type: "toast", toast: { kind: "info", message: result.message } });
        });
      },
    });
  };

  const signedIn = auth.status === "authenticated";
  const d = describeSync(sync);
  const syncDetail = sync.lastSyncedAt != null
    ? t("Last synced {time}", { time: clockLabel(new Date(sync.lastSyncedAt).getHours(), new Date(sync.lastSyncedAt).getMinutes()) })
    : t("Not synced yet");
  const unusualSync = Boolean(describeAdoptionLine(sync) || describeKeptCopies(sync) || describeSetAside(sync));

  return (
    <div className="mo-page" data-testid="account-screen" data-dimmed={deleting ? "true" : undefined} aria-busy={deleting || undefined}>
      <MoPageHead title={t("Account")} onBack={back} />

      {signedIn ? (
        <MoSection label={t("Sign-in")} testId="account-signed-in">
          <MoCard>
            <MoRow icon="user" title={signInTitle(auth.hasAppleIdentity === true, auth.configured, auth.hasGoogleIdentity === true)} detail={accountEmailLabel(auth.user?.email)} testId="account-identity" />
            {sync.phase !== "disabled" ? (
              <MoRow
                icon="syncing"
                title={t("Sync")}
                detail={syncDetail}
                value={syncRowValue(d)}
                notice={syncProblem(sync)}
                noticeTestId="account-sync-problem"
                testId="account-sync"
              />
            ) : null}
          </MoCard>
          {unusualSync ? <SyncStatusPanel announce={false} onSignIn={() => dispatch({ type: "navigate", view: "signin" })} /> : null}
        </MoSection>
      ) : (
        <MoSection label={t("Sign-in")} testId="account-guest">
          <MoCard>
            <MoRow
              icon="user"
              title={t("Sign up or sign in")}
              detail={t("Everything already saves privately")}
              arrow
              testId="account-sign-in"
              onClick={() => dispatch({ type: "navigate", view: "signin" })}
            />
          </MoCard>
        </MoSection>
      )}

      {plan.premium ? (
        <MoSection label="Mike Premium" testId="account-premium-row">
          <MoCard>
            <MoRow
              icon="spark"
              title={plan.founding ? t("Founding member") : "Mike Premium"}
              detail={plan.founding ? t("Premium, free forever") : t("Active subscription")}
              testId="account-plan"
            />
            {plan.founding ? (
              reopen && (
                <MoRow icon="external" title={t("View pass")} testId="account-view-pass" onClick={reopen} />
              )
            ) : (
              <MoRow icon="external" title={t("Manage in App Store")} testId="account-manage-subscription" onClick={() => openExternal(SUBSCRIPTIONS_URL)} />
            )}
          </MoCard>
        </MoSection>
      ) : handleOpenPremium && (offerOpen || onSale) ? (
        <MoSection label="Mike Premium" testId="account-premium-row">
          <MoCard>
            <MoRow icon="spark" title={offerOpen ? t("Claim free Premium") : "Mike Pro"}
              detail={offerOpen ? t("Free forever if you claim by Dec 20") : t("Quick Log and personal coaching")}
              arrow testId="account-claim" onClick={handleOpenPremium} />
          </MoCard>
        </MoSection>
      ) : null}

      <MoSection label={t("Your data")} testId="account-your-data">
        <MoCard>
          <MoRow icon="download" title={t("Export and backup")} arrow testId="account-open-export" onClick={() => setShowExport(true)} />
          {signedIn ? (
            <MoRow icon="signOut" title={auth.busy ? t("Signing out…") : t("Sign out")} disabled={auth.busy || deleting} testId="account-sign-out" onClick={() => void signOut()} />
          ) : null}
        </MoCard>
        {/* Deleting is instant with Undo; where Undo can't be shown, the row is not offered at all. */}
        {signedIn && undo ? (
          <MoCard>
            <MoRow
              icon="trash"
              tone="danger"
              title={t("Delete account")}
              detail={t("Removes your diary, foods and meals.")}
              disabled={auth.busy || deleting}
              testId="account-delete"
              onClick={startDelete}
            />
          </MoCard>
        ) : null}
      </MoSection>

      {auth.error ? <p className="mo-footnote" role="alert" style={{ color: "var(--mo-danger)" }}>{auth.error}</p> : null}
    </div>
  );
}

function useUndoToastSafe() {
  try {
    return useUndoToast();
  } catch {
    // Outside an UndoToastProvider (isolated tests): deletion can't offer Undo, so it is not offered.
    return null;
  }
}

function openExternal(url: string) {
  try {
    window.open(url, "_blank", "noopener");
  } catch {
    // Nothing to open in this context.
  }
}
