import { useRef } from "react";
import { stalledCopy } from "./SyncStatus";
import { Icon } from "./ui/Icon";
import { BottomStackPortal } from "./BottomStack";
import { useT } from "../i18n";
import "../styles/sync-status.css";

/** Shown once, over the current screen, when sync stopped after the fifth failed automatic attempt (owner's rule, 2026-12-04).
 *  The same sentence as the status line. It can be dismissed; dismissing does not restart syncing, and there is no other button. */
export function SyncStalledNotice({ onDismiss }: { onDismiss: () => void }) {
  const t = useT();
  // Where focus was before it entered the notice: Dismiss hands it back there, so it never falls to <body>.
  const returnTo = useRef<HTMLElement | null>(null);
  const dismiss = () => {
    const target = returnTo.current;
    onDismiss();
    if (target && target.isConnected && target !== document.body) {
      target.focus();
      return;
    }
    const region = document.querySelector<HTMLElement>("main, [role='main'], .phone-shell .page-content");
    if (region) {
      if (!region.hasAttribute("tabindex")) region.setAttribute("tabindex", "-1");
      region.focus({ preventScroll: true });
    }
  };
  return (
    <BottomStackPortal>
    <div
      className="sync-stalled-notice"
      role="status"
      aria-live="polite"
      data-testid="sync-stalled-notice"
      onFocus={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) returnTo.current = (e.relatedTarget as HTMLElement | null) ?? null;
      }}
    >
      <Icon name="warning" size={16} className="sync-stalled-notice-glyph" />
      <p className="sync-stalled-notice-text">{stalledCopy()}</p>
      <button type="button" className="sync-stalled-notice-close" aria-label={t("Dismiss")} onClick={dismiss}>
        <Icon name="close" size={16} />
      </button>
    </div>
    </BottomStackPortal>
  );
}
