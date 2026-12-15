import { useEffect, useId, useRef, useState } from "react";
import { nudgeCopy } from "../../lib/nutrientNudges";
import type { NudgeAccess } from "../../state/NutrientNudgeContext";
import { useAppState } from "../../state/AppStateContext";
import { BellIcon, MoonIcon, NudgePreview, PhoneIcon } from "./NudgeParts";
import { useExitGhost } from "../motion/exitGhost";

export const EXPLAINER_COPY = {
  title: "Get a heads-up when a nutrient runs low",
  points: [
    "One short note when something has been low for a few days, with easy food ideas.",
    "A few times a week at most, and never during quiet hours.",
    "Worked out on this iPhone from what you log. Nothing is sent anywhere.",
  ],
  turnOn: "Turn on nudges",
  notNow: "Not now",
  footnote: "Change this anytime in More › Notifications.",
} as const;

/** 04 · Pre-permission explainer. iOS asks for permission only after "Turn on nudges". */
export function NudgeExplainerSheet({
  onTurnOn,
  onClose,
}: {
  onTurnOn: () => Promise<NudgeAccess>;
  onClose: (result: NudgeAccess | null) => void;
}) {
  const { state } = useAppState();
  const titleId = useId();

  // React removes this overlay in one commit; a copy plays the exit (motion/exitGhost.ts).
  const exitRef = useExitGhost<HTMLDivElement>("sheet", { panel: ".nn-sheet" });
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [busy, setBusy] = useState(false);
  const example = nudgeCopy("single", ["fiber"], { diet: state.preferences.diet, exclusions: state.preferences.exclusions }, true);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const turnOn = async () => {
    if (busy) return;
    setBusy(true);
    const result = await onTurnOn();
    setBusy(false);
    onClose(result);
  };

  return (
    <div ref={exitRef} className="v7 nn nn-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onClose(null); }}>
      <div className="nn-sheet nn-explainer" role="dialog" aria-modal="true" aria-labelledby={titleId} data-testid="nudge-explainer">
        <div className="nn-grab" aria-hidden="true" />
        <NudgePreview title={example.title} body={example.body} time="now" />
        <h2 id={titleId} ref={headingRef} tabIndex={-1} className="nn-title">{EXPLAINER_COPY.title}</h2>
        <ul className="nn-points">
          <li className="nn-point"><BellIcon />{EXPLAINER_COPY.points[0]}</li>
          <li className="nn-point"><MoonIcon />{EXPLAINER_COPY.points[1]}</li>
          <li className="nn-point"><PhoneIcon />{EXPLAINER_COPY.points[2]}</li>
        </ul>
        <button type="button" className="nn-primary" data-testid="nudge-turn-on" disabled={busy} onClick={() => void turnOn()}>
          {EXPLAINER_COPY.turnOn}
        </button>
        <button type="button" className="nn-text-btn" data-testid="nudge-not-now" onClick={() => onClose(null)}>
          {EXPLAINER_COPY.notNow}
        </button>
        <p className="nn-foot">{EXPLAINER_COPY.footnote}</p>
      </div>
    </div>
  );
}
