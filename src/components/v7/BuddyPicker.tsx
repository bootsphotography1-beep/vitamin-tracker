import "../../styles/v7/v7.css";
import "../../styles/v7/intro.css";
import { Icon } from "../ui/Icon";
import { BUDDIES } from "./buddies";
import { BuddyCard } from "./BuddyCard";
import { setBuddyPrefs, useBuddyPrefs } from "../../state/buddyStore";
import { updateSettings, useLedger } from "../mascot/rewardLedger";
import { trackMascot } from "../mascot/mascotAnalytics";
import { haptic } from "../../lib/haptics";

/** More › Buddy: switch Cap, Sprig or Ringo any time. The choice stays on this device. */
export function BuddyPicker({ onBack, onItems }: { onBack: () => void; onItems: () => void }) {
  const { buddy } = useBuddyPrefs();
  const { unseen } = useLedger();
  return (
    <div className="v7 v7-buddy-picker" data-testid="buddy-picker">
      <div className="v7-connect-head" style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12 }}>
        <button type="button" className="v7-back" aria-label="Back" onClick={onBack}>
          <Icon name="chevronLeft" size={20} />
        </button>
        <h1 className="v7-title" style={{ fontSize: 30 }} tabIndex={-1}>Your buddy</h1>
      </div>
      <div className="v7-intro-cards" style={{ marginTop: 8 }} role="radiogroup" aria-label="Buddy">
        {BUDDIES.map((b) => (
          <BuddyCard key={b.id} buddy={b} selected={buddy === b.id} onSelect={() => setBuddyPrefs({ buddy: b.id })} />
        ))}
      </div>
      <BuddySwitches />
      <section className="mike-more-list-card" aria-label="Buddy items" style={{ marginTop: 16 }}>
        <button type="button" className="settings-row" onClick={onItems}>
          <span className="settings-row-copy"><strong>Earned items</strong></span>
          {unseen.length > 0 && <span className="mk-unseen" aria-label="New items" />}
          <Icon name="chevronRight" size={16} />
        </button>
      </section>
    </div>
  );
}

/** More › Buddy: show the buddy on Today, let it react, and let it buzz. All device-only. */
function BuddySwitches() {
  const { settings } = useLedger();
  const rows: { key: "show" | "reactions" | "haptics"; title: string; on: string; off: string }[] = [
    { key: "show", title: "Show buddy on Today", on: "On · your buddy keeps you company on Today", off: "Off · the perch stays empty" },
    { key: "reactions", title: "Buddy reactions", on: "On · small moves and short speech bubbles", off: "Off · your buddy stays still and quiet" },
    { key: "haptics", title: "Buddy haptics", on: "On · one tap when a moment peaks", off: "Off · no buzzes from your buddy" },
  ];
  return (
    <section className="mike-more-list-card" aria-label="Buddy on Today" style={{ marginTop: 16 }}>
      {rows.map((r) => {
        const on = settings[r.key];
        return (
          <button
            key={r.key}
            type="button"
            role="switch"
            aria-checked={on}
            className="settings-row"
            data-testid={`buddy-switch-${r.key}`}
            onClick={() => {
              updateSettings({ [r.key]: !on });
              if (r.key === "show") trackMascot(on ? "mascot_hidden" : "mascot_shown", { via: "settings" });
              haptic("selection");
            }}
          >
            <span className="settings-row-copy">
              <strong>{r.title}</strong>
              <span>{on ? r.on : r.off}</span>
            </span>
            <span className="settings-row-state" data-on={on ? "true" : undefined} aria-hidden="true">{on ? "On" : "Off"}</span>
          </button>
        );
      })}
    </section>
  );
}
