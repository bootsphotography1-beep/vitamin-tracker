import { useEffect, useId, useRef, useState } from "react";
import { AI_PROVIDER_NAME, PRIVACY_POLICY_URL, registerAiConsentAsker } from "../lib/aiConsent";
import { Button } from "./ui/Button";
import "../styles/ai-consent.css";
import { useExitGhost, useMergedRefs } from "./motion/exitGhost";

/** What a cloud AI request can contain in this build. Mike only logs food
 *  (src/lib/mikeFeatures.ts: AI answers and recipes are off), so the only
 *  Gemini request is `voice_log` (the words of a food line and the hour). Photo
 *  food recognition and label photos are removed (v7, owner 2026-12-10). Shared by the consent sheet and
 *  More › Privacy so the two never disagree with each other or the policy.
 *  If answers or recipes come back on, update this, the sheet, policy
 *  section 4, and bump AI_CONSENT_KEY so everyone is asked again. */
export const AI_SENT_ITEMS: readonly string[] = [
  "The food you type or say to log it (the words, never the audio), and the hour of the day",
];

export const AI_NOT_SENT =
  "Never sent: your name, email, account ID, the rest of your diary, your goals, or any Apple Health data.";

/** Google's free (unpaid) Gemini API tier: Google may use what it receives to
 *  improve its products, and people may review it. Said in the sheet, in
 *  More › Privacy and in the policy (section 4). */
export const AI_GOOGLE_USE =
  "Google may use it to improve its products, which can include people reviewing it. Don’t share anything private.";

/** The consent sheet, kept short (owner, 2026-12-09: the first version was
 *  confusing): what is sent, who gets it, and how Google may use it. */
export const AI_SHEET_POINTS: readonly string[] = [
  "Sends only the food you type or say to log.",
  `Goes to ${AI_PROVIDER_NAME} through Mike’s server. Never your name, email, diary or Health data.`,
  AI_GOOGLE_USE,
];

/** Asks once, before the first request reaches the cloud AI. Mounted at the
 *  app root; it renders nothing until a cloud feature asks for consent. */
export function AiConsentHost() {
  const [resolver, setResolver] = useState<((allowed: boolean) => void) | null>(null);

  useEffect(
    () =>
      registerAiConsentAsker(
        () =>
          new Promise<boolean>((resolve) => {
            setResolver(() => resolve);
          }),
      ),
    [],
  );

  if (!resolver) return null;
  const answer = (allowed: boolean) => {
    setResolver(null);
    resolver(allowed);
  };
  return <AiConsentSheet onAnswer={answer} />;
}

export function AiConsentSheet({ onAnswer }: { onAnswer: (allowed: boolean) => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  // React removes this dialog in one commit; a copy plays the exit (motion/exitGhost.ts). Declared before the
  // effects below so it can see the dialog while it is still open.
  const exitRef = useExitGhost<HTMLDialogElement>("sheet");
  const dialogNodeRef = useMergedRefs<HTMLDialogElement>(dialogRef, exitRef);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const opener = document.activeElement;
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    }
    headingRef.current?.focus();
    return () => {
      try {
        if (dialog && typeof dialog.close === "function" && dialog.open) dialog.close();
        else dialog?.removeAttribute("open");
      } catch {
        // already closed
      }
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialogNodeRef}
      className="mike-ai-consent"
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-testid="ai-consent-sheet"
      // Escape is the same as "Don't allow": nothing is sent without a yes.
      onCancel={(event) => {
        event.preventDefault();
        onAnswer(false);
      }}
    >
      <div className="mike-ai-consent-body">
        <h2 id={titleId} ref={headingRef} tabIndex={-1}>Use Google’s AI to log food?</h2>
        <ul id={descId} className="mike-ai-consent-points">
          {AI_SHEET_POINTS.map((point) => <li key={point}>{point}</li>)}
        </ul>
        <div className="mike-ai-consent-actions">
          <Button data-testid="ai-consent-allow" onClick={() => onAnswer(true)}>Allow</Button>
          <Button variant="secondary" data-testid="ai-consent-decline" onClick={() => onAnswer(false)}>
            Don’t allow
          </Button>
        </div>
        <p className="mike-ai-consent-note">
          Change it later in More › Privacy ·{" "}
          <a href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer">Privacy policy</a>
        </p>
      </div>
    </dialog>
  );
}
