import { useAppState } from "../state/AppStateContext";
import { Button } from "./ui/Button";

/** Account & sync. Cloud actions are unavailable in this local preview and are
 *  honestly reported as such. No fake sign-in/success. */
export function AccountScreen() {
  const { dispatch } = useAppState();
  const cloudAvailable = false; // guarded: no hosted cloud config in this prototype
  return (
    <>
      <div className="screen-head">
        <p className="heading">Account & sync</p>
        <button type="button" className="text-link" onClick={() => dispatch({ type: "navigate", view: "preferences" })}>
          Back
        </button>
      </div>
      <p className="screen-sub">Manage sign-in, data export and deletion.</p>

      <section className="card info-card">
        <p className="strong">Cloud sign-in</p>
        <p className="card-body">
          {cloudAvailable
            ? "Sign in to sync your diary."
            : "Account sign-in is unavailable in this preview. Your diary stays in this browser."}
        </p>
        <Button disabled={!cloudAvailable}>Sign in</Button>
      </section>

      <section className="card info-card">
        <p className="strong">Data export</p>
        <p className="card-body">
          {cloudAvailable
            ? "Download a copy of your data."
            : "Data export is unavailable in this preview."}
        </p>
        <Button disabled={!cloudAvailable} variant="secondary">Export my data</Button>
      </section>

      <section className="card info-card">
        <p className="strong">Delete account</p>
        <p className="card-body">
          {cloudAvailable
            ? "Permanently delete your account and data."
            : "Account deletion is unavailable in this preview."}
        </p>
        <Button disabled={!cloudAvailable} variant="secondary">Delete account</Button>
      </section>

      <section className="card info-card">
        <p className="strong">Sign out</p>
        <p className="card-body">
          {cloudAvailable
            ? "Sign out of your account."
            : "Sign out is unavailable in this preview."}
        </p>
        <Button disabled={!cloudAvailable} variant="secondary">Sign out</Button>
      </section>
    </>
  );
}