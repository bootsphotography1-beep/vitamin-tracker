import { useEffect, useId, useRef, useState } from "react";
import { AI_PROVIDER_NAME, PRIVACY_POLICY_URL, registerAiConsentAsker } from "../lib/aiConsent";
import { Button } from "./ui/Button";
import "../styles/ai-consent.css";

/** What a cloud AI request can contain. Shared by the consent sheet and
 *  More › Privacy so the two never disagree with each other or the policy. */
export const AI_SENT_ITEMS: readonly string[] = [
  "What you type or say to Mike (the words, never the audio), and your last few messages in that chat",
  "A summary of the day you are viewing: food names, calories and macros, your daily targets, which nutrients are low and any day tags",
  "Your diet, foods to avoid, and the food likes and dislikes Mike has noted",
  "Nutrition-label photos you take, with the barcode number",
];

export const AI_NOT_SENT =
  "Never sent: your name, email, account ID, or any Apple Health records.";

/** Google's free (unpaid) Gemini API tier: Google may use what it receives to
 *  improve its products, and people may review it. Said in the sheet, in
 *  More › Privacy and in the policy (section 4). */
export const AI_GOOGLE_USE =
  "Google may use it to improve its products, which can include people reviewing it. Don’t share anything private.";

/** The consent sheet, kept short (owner, 2026-12-09: the first version was
 *  confusing): what is sent, who gets it, and how Google may use it. */
export const AI_SHEET_POINTS: readonly string[] = [
  "Sends what you type or say, a summary of your day, and label photos.",
  `Goes to ${AI_PROVIDER_NAME} through Mike’s server. Never your name, email or Health data.`,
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
      ref={dialogRef}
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
        <h2 id={titleId} ref={headingRef} tabIndex={-1}>Use Mike’s cloud AI?</h2>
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
