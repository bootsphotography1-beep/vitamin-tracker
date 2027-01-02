import { useEffect, useId, useRef, useState } from "react";
import { msg, useT } from "../i18n";
import { AI_PROVIDER_NAME, PRIVACY_POLICY_URL, registerAiConsentAsker, type ConsentTopic } from "../lib/aiConsent";
import { Button } from "./ui/Button";
import "../styles/ai-consent.css";
import { useExitGhost, useMergedRefs } from "./motion/exitGhost";

/** Keep the sheet and Profile › Privacy in sync. */
export const AI_GOOGLE_USE =
  msg("Google may use it to improve its products, which can include people reviewing it. Don’t share anything private.");

export const AI_SENT_ITEMS: readonly string[] = [
  msg("The food you type or say to log it (the words, never the audio), and the hour of the day"),
];

export const AI_NOT_SENT =
  msg("Never sent: your name, email, account ID, the rest of your diary, your goals, or any Apple Health data.");

export const AI_SHEET_POINTS: readonly string[] = [
  msg("Sends only the food you type or say to log."),
  `Goes to ${AI_PROVIDER_NAME} through Mike’s server. Never your name, email, diary or Health data.`,
  AI_GOOGLE_USE,
];

/** Meal photos go to a different service tier, so they are asked about on their own. */
export const PHOTO_SHEET_POINTS: readonly string[] = [
  msg("Sends each meal photo you take or choose, and any note you add."),
  msg("Goes through Mike’s server to Google Gemini, or Cloudflare Workers AI during outages. Never your name, email, diary or Health data."),
  msg("Mike’s server doesn’t save the photo. Google may keep it for a limited time to check for abuse, but doesn’t use it to improve its products."),
];

/** Asks once, before the first request reaches the cloud AI. Mounted at the
 *  app root; it renders nothing until a cloud feature asks for consent. */
export function AiConsentHost() {
  const [asking, setAsking] = useState<{ topic: ConsentTopic; resolve: (allowed: boolean) => void } | null>(null);

  useEffect(
    () => registerAiConsentAsker((topic) => new Promise<boolean>((resolve) => { setAsking({ topic, resolve }); })),
    [],
  );

  if (!asking) return null;
  const answer = (allowed: boolean) => {
    setAsking(null);
    asking.resolve(allowed);
  };
  return <AiConsentSheet topic={asking.topic} onAnswer={answer} />;
}

export function AiConsentSheet({ topic = "food", onAnswer }: { topic?: ConsentTopic; onAnswer: (allowed: boolean) => void }) {
  const t = useT();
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

  const points = topic === "photo"
    ? PHOTO_SHEET_POINTS.map((point) => t(point))
    : [
        t("Sends only the food you type or say to log."),
        t("Goes to {provider} through Mike’s server. Never your name, email, diary or Health data.", { provider: AI_PROVIDER_NAME }),
        t(AI_GOOGLE_USE),
      ];

  return (
    <dialog
      ref={dialogNodeRef}
      className="mike-ai-consent"
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-testid="ai-consent-sheet"
      data-topic={topic}
      // Escape is the same as "Don't allow": nothing is sent without a yes.
      onCancel={(event) => {
        event.preventDefault();
        onAnswer(false);
      }}
    >
      <div className="mike-ai-consent-body">
        <h2 id={titleId} ref={headingRef} tabIndex={-1}>{topic === "photo" ? t("Use cloud AI for meal photos?") : t("Use Google’s AI to log food?")}</h2>
        <ul id={descId} className="mike-ai-consent-points">
          {points.map((point, index) => <li key={index}>{point}</li>)}
        </ul>
        <div className="mike-ai-consent-actions">
          <Button data-testid="ai-consent-allow" onClick={() => onAnswer(true)}>{t("Allow")}</Button>
          <Button variant="secondary" data-testid="ai-consent-decline" onClick={() => onAnswer(false)}>
            {t("Don’t allow")}
          </Button>
        </div>
        <p className="mike-ai-consent-note">
          {t.rich("Change it later in Profile › Privacy · <a>Privacy policy</a>", {
            a: (s) => <a href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer">{s}</a>,
          })}
        </p>
      </div>
    </dialog>
  );
}
