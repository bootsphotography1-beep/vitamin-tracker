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
        <p id={descId} className="mike-ai-consent-lead">
          To answer you, log what you type or say, find recipes and read nutrition labels, Mike sends what it needs
          to {AI_PROVIDER_NAME}, a third-party AI from Google, through Mike’s server.
        </p>
        <div className="mike-ai-consent-well">
          <p className="mike-ai-consent-label">What is sent</p>
          <ul>
            {AI_SENT_ITEMS.map((item) => <li key={item}>{item}</li>)}
          </ul>
          <p className="mike-ai-consent-hint">{AI_NOT_SENT}</p>
        </div>
        <p className="mike-ai-consent-hint">
          If you don’t allow it, Mike stays on your iPhone: it answers and matches foods on the device, and you type
          label numbers in yourself. You can change this any time in More › Privacy.{" "}
          <a href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer">Privacy policy</a>
        </p>
        <div className="mike-ai-consent-actions">
          <Button data-testid="ai-consent-allow" onClick={() => onAnswer(true)}>Allow</Button>
          <Button variant="secondary" data-testid="ai-consent-decline" onClick={() => onAnswer(false)}>
            Don’t allow
          </Button>
        </div>
      </div>
    </dialog>
  );
}
