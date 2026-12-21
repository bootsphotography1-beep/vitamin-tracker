import { useEffect, useId, useRef } from "react";
import {
  CHIP_LABEL,
  CHIP_ONE_LINE,
  EXPLAINERS,
  type VerificationChipState,
} from "../lib/foodVerification/status";
import { Button } from "./ui/Button";
import { Icon } from "./ui/Icon";
import "../styles/verification-chip.css";
import { useExitGhost, useMergedRefs } from "./motion/exitGhost";
import { useT } from "../i18n";

function ChipGlyph({ state }: { state: VerificationChipState }) {
  if (state === "checking") {
    return (
      <svg className="mike-vchip-glyph mike-vchip-spinner" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false">
        <circle cx="10" cy="10" r="7.25" fill="none" stroke="currentColor" strokeOpacity="0.28" strokeWidth="2" />
        <path d="M10 2.75a7.25 7.25 0 0 1 7.25 7.25" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }
  if (state === "verified") {
    return (
      <svg className="mike-vchip-glyph" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false">
        <circle cx="10" cy="10" r="9" className="mike-vchip-check-disc" />
        <path d="m6 10.2 2.7 2.7L14 7.4" fill="none" className="mike-vchip-check-mark" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return <Icon name="user" size={20} className="mike-vchip-glyph" />;
}

/** The status chip (final components, Figma 154:384). A static label on rows
 *  (the row itself is the button); a 44 pt button on the food detail when
 *  `onClick` is given, which opens the explainer sheet. */
export function VerificationChip({
  state,
  onClick,
}: {
  state: VerificationChipState;
  onClick?: () => void;
}) {
  const t = useT();
  const label = CHIP_LABEL[state];
  if (onClick && state !== "checking") {
    return (
      <button
        type="button"
        className="mike-vchip mike-vchip-button"
        data-state={state}
        data-testid="verification-chip"
        aria-haspopup="dialog"
        onClick={onClick}
      >
        <ChipGlyph state={state} />
        <span>{t(label)}</span>
      </button>
    );
  }
  return (
    <span className="mike-vchip" data-state={state} data-testid="verification-chip">
      <ChipGlyph state={state} />
      <span>{t(label)}</span>
    </span>
  );
}

/** Chip plus its one-line explanation, as it sits under the food name. */
export function VerificationStatusBlock({
  state,
  onOpenExplainer,
}: {
  state: VerificationChipState;
  onOpenExplainer: () => void;
}) {
  const t = useT();
  return (
    <div className="mike-vstatus" data-testid="verification-status">
      <VerificationChip state={state} onClick={onOpenExplainer} />
      <p className="mike-vstatus-line">{t(CHIP_ONE_LINE[state])}</p>
    </div>
  );
}

/** Bottom sheet opened from the chip: one headline, three short bullets, two buttons. */
export function VerificationExplainerSheet({
  state,
  onClose,
  onReadMore,
}: {
  state: Exclude<VerificationChipState, "checking">;
  onClose: () => void;
  onReadMore: () => void;
}) {
  const t = useT();
  const dialogRef = useRef<HTMLDialogElement>(null);

  // React removes this dialog in one commit; a copy plays the exit (motion/exitGhost.ts). Declared before the
  // effects below so it can see the dialog while it is still open.
  const exitRef = useExitGhost<HTMLDialogElement>("sheet");
  const dialogNodeRef = useMergedRefs<HTMLDialogElement>(dialogRef, exitRef);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const copy = EXPLAINERS[state];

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
      className="mike-ai-consent mike-vsheet"
      aria-labelledby={titleId}
      data-testid={`verification-sheet-${state}`}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="mike-ai-consent-body">
        <span className="mike-vsheet-grabber" aria-hidden="true" />
        <h2 id={titleId} ref={headingRef} tabIndex={-1}>{t(copy.headline)}</h2>
        <ul className="mike-vsheet-points">
          {copy.bullets.map((bullet) => <li key={bullet}>{t(bullet)}</li>)}
        </ul>
        <div className="mike-ai-consent-actions">
          <Button data-testid="verification-sheet-done" onClick={onClose}>{t("Got it")}</Button>
          <Button variant="secondary" data-testid="verification-sheet-privacy" onClick={onReadMore}>
            {t("Read more in Privacy")}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
