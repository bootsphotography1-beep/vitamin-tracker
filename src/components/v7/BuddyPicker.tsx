import "../../styles/v7/v7.css";
import "../../styles/v7/intro.css";
import { Icon } from "../ui/Icon";
import { BUDDIES } from "./buddies";
import { BuddyCard } from "./BuddyCard";
import { setBuddyPrefs, useBuddyPrefs } from "../../state/buddyStore";

/** More › Buddy: switch Cap, Sprig or Ringo any time. The choice stays on this device. */
export function BuddyPicker({ onBack }: { onBack: () => void }) {
  const { buddy } = useBuddyPrefs();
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
    </div>
  );
}
