import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import {
  MEASURING_TOOLS_GUIDE,
  type MeasuringGuideAnchor,
  type MeasuringGuideId,
} from "../data/measuringGuides";
import { FOOD_SCALE_PROMPT } from "../lib/mikeChat";
import { useAppState } from "../state/AppStateContext";
import { recordMeasuringGuideOpened } from "../lib/gettingStartedModel";
import { useT } from "../i18n";
import { Icon } from "./ui/Icon";
import "../styles/guidance.css";
import { useExitGhost } from "./motion/exitGhost";

export interface MeasureGuideSheetProps {
  /** Kept for callers; the sheet now always shows cups and spoons. */
  unit?: string | null;
  /** Explicit initial guide id (overrides `unit` when provided). */
  initialGuideId?: MeasuringGuideId;
  /** Close handler (Escape, backdrop tap, Close button, Got it button). */
  onClose: () => void;
  /** Optional handler to open the full guide in Help & FAQ at the active guide's anchor. */
  onOpenHelp?: (anchor: MeasuringGuideAnchor) => void;
}

/** Compact step-by-step measuring sheet for cups and spoons, with a way to
 *  ask Mike how to use a food scale. */
export function MeasureGuideSheet({
  onClose,
  onOpenHelp,
}: MeasureGuideSheetProps) {
  const t = useT();
  const titleId = useId();
  const sheetRef = useRef<HTMLDivElement>(null);

  // React removes this overlay in one commit; a copy plays the exit (motion/exitGhost.ts).
  const exitRef = useExitGhost<HTMLDivElement>("sheet", { panel: ".mike-guide-sheet" });
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const { dispatch } = useAppState();
  // Cups and spoons only. How to use a food scale is answered by Mike in chat.
  const guide = MEASURING_TOOLS_GUIDE;

  useEffect(() => {
    recordMeasuringGuideOpened();
  }, []);

  useEffect(() => {
    const previousFocus =
      typeof document !== "undefined" ? document.activeElement : null;
    sheetRef.current?.focus();

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
    };

    if (typeof document !== "undefined") {
      document.addEventListener("keydown", handleKeyDown);
    }

    return () => {
      if (typeof document !== "undefined") {
        document.removeEventListener("keydown", handleKeyDown);
      }
      if (previousFocus instanceof HTMLElement && typeof previousFocus.focus === "function") {
        previousFocus.focus();
      }
    };
  }, []);

  /** The food scale guide lives in Ask Mike now: close and ask him. */
  const askMikeAboutScale = () => {
    onClose();
    dispatch({ type: "navigate", view: "recommendations" });
    dispatch({ type: "openMikeChat", prompt: FOOD_SCALE_PROMPT });
  };

  const content = (
    <div
      ref={exitRef}
      className="mike-guide-sheet-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={sheetRef}
        className="mike-guide-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid="measure-guide-sheet"
      >
        <div className="mike-guide-sheet__grabber" aria-hidden="true" />

        <div className="mike-guide-sheet__header">
          <h2 id={titleId} className="mike-guide-sheet__title">
            {t(guide.title)}
          </h2>
          <button
            type="button"
            className="mike-guide-sheet__close"
            aria-label={t("Close measuring guide")}
            onClick={onClose}
          >
            <Icon name="close" size={20} />
          </button>
        </div>

        <button
          type="button"
          className="mike-ask-mike-row"
          data-testid="measure-sheet-ask-mike"
          onClick={askMikeAboutScale}
        >
          <Icon name="scale" size={20} />
          <span>{t("Using a food scale? Ask Mike")}</span>
          <Icon name="arrow" size={16} />
        </button>

        <div className="mike-guide-sheet__panel" data-testid={`measure-sheet-panel-${guide.id}`}>
          <p className="mike-guide-sheet__subtitle">{t(guide.subtitle)}</p>

          <ol className="mike-guide-sheet__steps">
            {guide.steps.map((step, index) => (
              <li key={step.title} className="mike-guide-sheet__step">
                <span className="mike-guide-sheet__step-num" aria-hidden="true">
                  {index + 1}
                </span>
                <div className="mike-guide-sheet__step-copy">
                  <p className="mike-guide-sheet__step-title">{t(step.title)}</p>
                  <p className="mike-guide-sheet__step-body">{t(step.body)}</p>
                </div>
              </li>
            ))}
          </ol>

          <a
            href={guide.video.url}
            target="_blank"
            rel="noopener noreferrer"
            className="mike-guide-sheet__video"
            data-testid="measure-sheet-video"
          >
            <span className="mike-guide-sheet__video-play" aria-hidden="true">
              <Icon name="play" size={16} />
            </span>
            <span className="mike-guide-sheet__video-copy">
              <span className="mike-guide-sheet__video-title">{t(guide.video.title)}</span>
              <span className="mike-guide-sheet__video-meta">
                {guide.video.duration} · {guide.video.source}
              </span>
            </span>
            <span className="mike-guide-sheet__video-ext" aria-hidden="true">
              <Icon name="external" size={16} />
            </span>
          </a>
        </div>

        <div className="mike-guide-sheet__footer">
          {onOpenHelp ? (
            <button
              type="button"
              className="mike-guide-sheet__btn mike-guide-sheet__btn--secondary"
              data-testid="measure-sheet-open-help"
              onClick={() => onOpenHelp(guide.anchorId)}
            >
              {t("Full guide in Help")}
            </button>
          ) : null}
          <button
            type="button"
            className="mike-guide-sheet__btn mike-guide-sheet__btn--primary"
            data-testid="measure-sheet-done"
            onClick={onClose}
          >
            {t("Got it")}
          </button>
        </div>
      </div>
    </div>
  );

  if (typeof document !== "undefined") {
    return createPortal(content, document.body);
  }
  return content;
}
