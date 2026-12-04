import { stalledCopy } from "./SyncStatus";
import { Icon } from "./ui/Icon";
import "../styles/sync-status.css";

/** Shown once, over the current screen, when sync stopped after the fifth failed automatic attempt (owner's rule, 2026-12-04).
 *  The same sentence as the status line. It can be dismissed; dismissing does not restart syncing, and there is no other button. */
export function SyncStalledNotice({ onDismiss }: { onDismiss: () => void }) {
  return (
    <div className="sync-stalled-notice" role="status" aria-live="polite" data-testid="sync-stalled-notice">
      <Icon name="warning" size={16} className="sync-stalled-notice-glyph" />
      <p className="sync-stalled-notice-text">{stalledCopy()}</p>
      <button type="button" className="sync-stalled-notice-close" aria-label="Dismiss" onClick={onDismiss}>
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}
