import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { StreakWeekDay } from "../lib/trackingStreaks";

interface StreakCommitmentModalProps {
  open: boolean;
  days: number;
  meals?: number;
  strip: StreakWeekDay[];
  onClose: () => void;
  onDisablePopups?: () => void;
}

export function StreakCommitmentModal({ open, days, meals, strip, onClose, onDisablePopups }: StreakCommitmentModalProps) {
  const [showRules, setShowRules] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    prevFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // inert the rest of the document while the modal is open, preserving any
    // pre-existing inert state so it can be restored exactly on close.
    const siblings = Array.from(document.body.children).filter((node) => node !== containerRef.current);
    const previousInert = new Map<Element, string | null>();
    siblings.forEach((node) => {
      previousInert.set(node, node.hasAttribute("inert") ? node.getAttribute("inert") : null);
      node.setAttribute("inert", "");
    });
    // initial focus without scroll, with a reliable fallback
    const focusTarget = dialogRef.current ?? containerRef.current;
    if (focusTarget && typeof focusTarget.focus === "function") {
      try { focusTarget.focus({ preventScroll: true }); } catch { /* ignore */ }
    }
    if (document.activeElement !== (dialogRef.current ?? containerRef.current)) {
      const first = dialogRef.current?.querySelector<HTMLElement>(
        'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      first?.focus({ preventScroll: true });
    }
    return () => {
      siblings.forEach((node) => {
        const prev = previousInert.get(node);
        if (prev === null) node.removeAttribute("inert");
        else if (prev !== undefined) node.setAttribute("inert", prev);
      });
      if (prevFocusRef.current && typeof prevFocusRef.current.focus === "function") {
        try { prevFocusRef.current.focus({ preventScroll: true }); } catch { /* ignore */ }
      }
      prevFocusRef.current = null;
    };
  }, [open]);

  if (!open) return null;

  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    if (!focusable || focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === dialogRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const message = days <= 1
    ? "Log a meal each day so your streak stays lit!"
    : `Keep logging each day to keep your ${days}-day streak going!`;

  return createPortal(
    <div className="mike-streak-commit-layer" ref={containerRef} data-streak-commitment-portal="">
      <div
        className="mike-streak-commit-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="streak-commitment-title"
        aria-describedby="streak-commitment-desc"
        data-testid="streak-commitment-modal"
        tabIndex={-1}
        ref={dialogRef}
        onKeyDown={onDialogKeyDown}
      >
        <h2 id="streak-commitment-title" className="sr-only">Streak commitment</h2>
        <p id="streak-commitment-desc" className="sr-only">Commit to logging a meal each day to keep your streak going.</p>
        <button
          type="button"
          className="mike-streak-commit-close"
          data-testid="streak-commit-close"
          aria-label="Close"
          onClick={onClose}
        >
          ×
        </button>
        <div className="mike-streak-commit-hero">
          <svg className="mike-streak-commit-flame" width="88" height="96" viewBox="0 0 88 96" fill="none" aria-hidden="true">
            <ellipse cx="44" cy="86" rx="22" ry="6" fill="var(--mike-amber)" opacity="0.25" />
            <path d="M44 8 C58 26 72 40 72 62 C72 80 60 90 44 90 C28 90 16 80 16 62 C16 46 26 34 34 22 C36 34 32 42 38 46 C36 30 40 18 44 8 Z" fill="var(--mike-amber)" />
            <path d="M44 34 C52 46 58 54 58 66 C58 76 52 82 44 82 C36 82 30 76 30 66 C30 56 36 48 40 40 C42 46 40 52 44 54 C42 44 42 38 44 34 Z" fill="#FDE047" />
            <circle cx="62" cy="24" r="3" fill="var(--mike-amber)" opacity="0.8" />
          </svg>
          <div className="mike-streak-commit-count" data-testid="streak-commit-count">{days}</div>
          <div className="mike-streak-commit-subtitle">day streak</div>
        </div>

        <div className="mike-streak-commit-week">
          <div className="mike-streak-commit-weekdays">
            {strip.map((day) => (
              <div key={day.dateKey} className="mike-streak-commit-col">
                <span
                  className={`mike-streak-commit-weekday${day.logged ? " is-logged" : ""}`}
                >
                  {day.weekday}
                </span>
                <div
                  className={`mike-streak-commit-badge${day.logged ? " is-done" : ""}`}
                  role="img"
                  aria-label={`${day.logged ? "Completed" : "Not logged"}${day.isToday ? ", today" : ""}`}
                >
                  {day.logged ? (
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path d="M3.5 8.5 L6.5 11.5 L12.5 5" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
          <hr className="mike-streak-commit-divider" />
          <p className="mike-streak-commit-message">{message}</p>
          {typeof meals === "number" ? (
            <p className="mike-streak-commit-meals">
              <strong>{meals}</strong> {meals === 1 ? "meal" : "meals"} logged in a row
            </p>
          ) : null}
        </div>

        <button
          type="button"
          className="mike-streaks-help-link"
          aria-expanded={showRules}
          onClick={() => setShowRules((openRules) => !openRules)}
        >
          {showRules ? "Hide how streaks work" : "How streaks work"}
        </button>

        {showRules ? (
          <div className="mike-streak-commit-rules">
            <p><strong>Days in a row:</strong> Log any food on consecutive days. Your streak stays active until a full day passes without a log.</p>
            <p><strong>Meals in a row:</strong> Log Breakfast, Lunch, and Dinner in order. Upcoming meals never break a streak.</p>
          </div>
        ) : null}

        <button
          type="button"
          className="mike-streak-commit-cta"
          data-testid="streak-commit-btn"
          onClick={onClose}
        >
          Keep going
        </button>
        {onDisablePopups ? (
          <button
            type="button"
            className="mike-streak-commit-optout"
            data-testid="streak-commit-optout"
            onClick={onDisablePopups}
          >
            Don't show streak pop-ups
          </button>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}