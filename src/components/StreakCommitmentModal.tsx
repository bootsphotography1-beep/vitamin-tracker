import { Icon } from "./ui/Icon";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { StreakFlame } from "./StreakFlame";
import type { StreakWeekDay } from "../lib/trackingStreaks";
import { useExitGhost, useMergedRefs } from "./motion/exitGhost";
import { useT } from "../i18n";
import { useDismissOverlays } from "../lib/dismissOverlays";

interface StreakCommitmentModalProps {
  open: boolean;
  days: number;
  meals?: number;
  strip: StreakWeekDay[];
  onClose: () => void;
  onDisablePopups?: () => void;
}

export function StreakCommitmentModal({ open, days, meals, strip, onClose, onDisablePopups }: StreakCommitmentModalProps) {
  const t = useT();
  const [showRules, setShowRules] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // React removes this overlay in one commit; a copy plays the exit (motion/exitGhost.ts).
  const exitRef = useExitGhost<HTMLDivElement>("sheet", { panel: ".mike-streak-commit-modal" });
  const layerRef = useMergedRefs<HTMLDivElement>(containerRef, exitRef);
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

  useDismissOverlays(open, onClose);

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
    ? t("Log a meal each day so your streak stays lit!")
    : t("Keep logging each day to keep your {days}-day streak going!", { days });

  return createPortal(
    <div className="mike-streak-commit-layer" ref={layerRef} data-streak-commitment-portal="">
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
        <h2 id="streak-commitment-title" className="sr-only">{t("Streak commitment")}</h2>
        <p id="streak-commitment-desc" className="sr-only">{t("Commit to logging a meal each day to keep your streak going.")}</p>
        <button
          type="button"
          className="mike-streak-commit-close"
          data-testid="streak-commit-close"
          aria-label={t("Close")}
          onClick={onClose}
        >
          <Icon name="close" size={20} />
        </button>
        <div className="mike-streak-commit-hero">
          <StreakFlame />
          <div className="mike-streak-commit-count" data-testid="streak-commit-count">{days}</div>
          <div className="mike-streak-commit-subtitle">{t("day streak")}</div>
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
                  aria-label={day.logged
                    ? day.isToday ? t("Completed, today") : t("Completed")
                    : day.isToday ? t("Not logged, today") : t("Not logged")}
                >
                  {day.logged ? (
                    <Icon name="check" size={16} />
                  ) : null}
                </div>
              </div>
            ))}
          </div>
          <hr className="mike-streak-commit-divider" />
          <p className="mike-streak-commit-message">{message}</p>
          {typeof meals === "number" ? (
            <p className="mike-streak-commit-meals">
              <strong>{meals}</strong> {t("{count, plural, one {meal} other {meals}} logged in a row", { count: meals })}
            </p>
          ) : null}
        </div>

        <button
          type="button"
          className="mike-streaks-help-link"
          aria-expanded={showRules}
          onClick={() => setShowRules((openRules) => !openRules)}
        >
          {showRules ? t("Hide how streaks work") : t("How streaks work")}
        </button>

        {showRules ? (
          <div className="mike-streak-commit-rules">
            <p>{t.rich("<b>Days in a row:</b> Log any food on consecutive days. Your streak stays active until a full day passes without a log.", { b: (s) => <strong>{s}</strong> })}</p>
            <p>{t.rich("<b>Meals in a row:</b> Log Breakfast, Lunch, and Dinner in order. Upcoming meals never break a streak.", { b: (s) => <strong>{s}</strong> })}</p>
          </div>
        ) : null}

        <button
          type="button"
          className="mike-streak-commit-cta"
          data-testid="streak-commit-btn"
          onClick={onClose}
        >
          {t("Keep going")}
        </button>
        {onDisablePopups ? (
          <button
            type="button"
            className="mike-streak-commit-optout"
            data-testid="streak-commit-optout"
            onClick={onDisablePopups}
          >
            {t("Don't show streak pop-ups")}
          </button>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
