import { Button } from "./ui/Button";
import { InputField } from "./ui/InputField";

/** Auth screens. Managed auth is not configured in this preview, so all
 *  cloud actions honestly report unavailable. No fake OAuth/consent success. */
export function SigninScreen() {
  const cloudAvailable = false;
  return (
    <>
      <div className="screen-head">
        <p className="heading">Mike</p>
        <p className="screen-sub">Account</p>
      </div>

      <section
        className="card"
        style={{ background: "var(--color-plumSoft)", gap: "var(--space-2)" }}
      >
        <p className="label" style={{ color: "var(--color-plum)" }}>
          KEEP YOUR DIARY WITH YOU
        </p>
        <p className="card-body">
          Sign in to sync your diary across devices. Available when cloud sync is configured.
        </p>
      </section>

      <section className="card info-card">
        <p className="strong">Email</p>
        <InputField label="Email address" placeholder="you@example.com" disabled />
        <Button disabled={!cloudAvailable}>Continue with email</Button>
        {!cloudAvailable && (
          <p className="card-body">Email sign-in is unavailable in this preview. Your diary stays in this browser.</p>
        )}
      </section>

      <section className="card info-card">
        <p className="strong">Apple</p>
        <Button disabled={!cloudAvailable}>Continue with Apple</Button>
      </section>

      <section className="card info-card">
        <p className="strong">Google</p>
        <Button disabled={!cloudAvailable}>Continue with Google</Button>
      </section>

      <p className="card-body">
        For adults 18 and over. By continuing you agree to the Terms and Privacy Policy.
      </p>
    </>
  );
}