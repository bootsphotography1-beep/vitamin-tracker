import { useEffect, useId, useRef, useState } from "react";
import { GATEWAY_CONSENT, AI_PROVIDER_NAME, PRIVACY_POLICY_URL, registerAiConsentAsker } from "../lib/aiConsent";
import { mealPhotosEnabled } from "../lib/mikeFeatures";
import { Button } from "./ui/Button";
import "../styles/ai-consent.css";
import { useExitGhost, useMergedRefs } from "./motion/exitGhost";

/** Keep the sheet and More › Privacy in sync for both gateway and food-text-only builds. */
export const AI_GOOGLE_USE =
  "Google may use it to improve its products, which can include people reviewing it. Don’t share anything private.";

export const AI_SENT_ITEMS: readonly string[] = GATEWAY_CONSENT ? [
  mealPhotosEnabled()
    ? "Quick log sends your food or exercise text, meal photos and package scans when needed."
    : "Quick log sends your food or exercise text and photos of package labels when needed.",
  "Coach sends your chat and up to 14 days of calories, protein, manual weigh-ins and lifting data.",
] : [
  "The food you type or say to log it (the words, never the audio), and the hour of the day",
];

export const AI_NOT_SENT = GATEWAY_CONSENT
  ? "Mike keeps Apple Health data on your iPhone."
  : "Never sent: your name, email, account ID, the rest of your diary, your goals, or any Apple Health data.";

export const AI_GATEWAY_USE =
  "Mike’s gateway uses paid Google Gemini and can use Cloudflare Workers AI during outages.";

export const AI_SHEET_POINTS: readonly string[] = GATEWAY_CONSENT ? [
  ...AI_SENT_ITEMS, AI_GATEWAY_USE, AI_NOT_SENT,
] : [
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
        <h2 id={titleId} ref={headingRef} tabIndex={-1}>{GATEWAY_CONSENT ? "Use cloud AI for logging and Coach?" : "Use Google’s AI to log food?"}</h2>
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
