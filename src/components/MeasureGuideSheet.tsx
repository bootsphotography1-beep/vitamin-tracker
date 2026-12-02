import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import {
  MEASURING_GUIDES,
  getMeasuringGuide,
  guideForUnit,
  type MeasuringGuideAnchor,
  type MeasuringGuideId,
} from "../data/measuringGuides";
import { recordMeasuringGuideOpened } from "../lib/gettingStartedModel";
import { FieldIcon } from "./ui/FieldIcon";
import "../styles/guidance.css";

export interface MeasureGuideSheetProps {
  /** Serving unit value or label (e.g. "__grams__", "__unit:cup__", "1 cup") to auto-select initial tab via guideForUnit(). */
  unit?: string | null;
  /** Explicit initial guide id (overrides `unit` when provided). */
  initialGuideId?: MeasuringGuideId;
  /** Close handler (Escape, backdrop tap, Close button, Got it button). */
  onClose: () => void;
  /** Optional handler to open the full guide in Help & FAQ at the active guide's anchor. */
  onOpenHelp?: (anchor: MeasuringGuideAnchor) => void;
}

/** Compact step-by-step measuring sheet for food scale and cups/spoons. */
export function MeasureGuideSheet({
  unit,
  initialGuideId,
  onClose,
  onOpenHelp,
}: MeasureGuideSheetProps) {
  const titleId = useId();
  const sheetRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [activeId, setActiveId] = useState<MeasuringGuideId>(
    () => initialGuideId ?? guideForUnit(unit).id,
  );

  const guide = getMeasuringGuide(activeId);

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

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % MEASURING_GUIDES.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + MEASURING_GUIDES.length) % MEASURING_GUIDES.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = MEASURING_GUIDES.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const nextGuide = MEASURING_GUIDES[nextIndex];
    setActiveId(nextGuide.id);
    tabRefs.current[nextIndex]?.focus();
  };

  const content = (
    <div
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
            {guide.title}
          </h2>
          <button
            type="button"
            className="mike-guide-sheet__close"
            aria-label="Close measuring guide"
            onClick={onClose}
          >
            <FieldIcon name="close" size={18} />
          </button>
        </div>

        <div className="mike-guide-sheet__tabs" role="tablist" aria-label="Measuring method">
          {MEASURING_GUIDES.map((g, index) => {
            const selected = g.id === guide.id;
            return (
              <button
                key={g.id}
                ref={(el) => {
                  tabRefs.current[index] = el;
                }}
                type="button"
                role="tab"
                id={`measure-sheet-tab-${g.id}`}
                aria-selected={selected}
                aria-controls={`measure-sheet-panel-${g.id}`}
                tabIndex={selected ? 0 : -1}
                className="mike-guide-sheet__tab"
                data-testid={`measure-sheet-tab-${g.id}`}
                onClick={() => setActiveId(g.id)}
                onKeyDown={(event) => handleTabKeyDown(event, index)}
              >
                {g.tabLabel}
              </button>
            );
          })}
        </div>

        <div
          role="tabpanel"
          id={`measure-sheet-panel-${guide.id}`}
          aria-labelledby={`measure-sheet-tab-${guide.id}`}
          className="mike-guide-sheet__panel"
        >
          <p className="mike-guide-sheet__subtitle">{guide.subtitle}</p>

          <ol className="mike-guide-sheet__steps">
            {guide.steps.map((step, index) => (
              <li key={step.title} className="mike-guide-sheet__step">
                <span className="mike-guide-sheet__step-num" aria-hidden="true">
                  {index + 1}
                </span>
                <div className="mike-guide-sheet__step-copy">
                  <p className="mike-guide-sheet__step-title">{step.title}</p>
                  <p className="mike-guide-sheet__step-body">{step.body}</p>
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
              <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
                <path d="M4.5 3.25a.75.75 0 0 1 1.14-.64l7.5 4.75a.75.75 0 0 1 0 1.28l-7.5 4.75A.75.75 0 0 1 4.5 12.75V3.25Z" />
              </svg>
            </span>
            <span className="mike-guide-sheet__video-copy">
              <span className="mike-guide-sheet__video-title">{guide.video.title}</span>
              <span className="mike-guide-sheet__video-meta">
                {guide.video.duration} · {guide.video.source}
              </span>
            </span>
            <span className="mike-guide-sheet__video-ext" aria-hidden="true">
              <FieldIcon name="external" size={16} />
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
              Full guide in Help
            </button>
          ) : null}
          <button
            type="button"
            className="mike-guide-sheet__btn mike-guide-sheet__btn--primary"
            data-testid="measure-sheet-done"
            onClick={onClose}
          >
            Got it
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
