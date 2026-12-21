import { useEffect, useId, useRef, useState } from "react";
import type { NudgeAccess } from "../../state/NutrientNudgeContext";
import { useNutrientNudges } from "../../state/NutrientNudgeContext";
import { BellIcon, MoonIcon, NudgePreview, PhoneIcon } from "./NudgeParts";
import { useExitGhost } from "../motion/exitGhost";
import { msg, useT } from "../../i18n";

export const EXPLAINER_COPY = {
  title: msg("Get a heads-up when a nutrient runs low"),
  points: [
    msg("A late-day check on what’s left toward today’s nutrient targets."),
    msg("At most once a day, and never during quiet hours."),
    msg("Worked out on your iPhone from what you log. Nothing is sent anywhere."),
  ],
  turnOn: msg("Turn on nudges"),
  notNow: msg("Not now"),
  footnote: msg("Change this anytime in Profile › Notifications."),
} as const;

/** 04 · Pre-permission explainer. iOS asks for permission only after "Turn on nudges". */
export function NudgeExplainerSheet({
  onTurnOn,
  onClose,
}: {
  onTurnOn: () => Promise<NudgeAccess>;
  onClose: (result: NudgeAccess | null) => void;
}) {
  const t = useT();
  const { preview } = useNutrientNudges();
  const titleId = useId();

  // React removes this overlay in one commit; a copy plays the exit (motion/exitGhost.ts).
  const exitRef = useExitGhost<HTMLDivElement>("sheet", { panel: ".nn-sheet" });
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [busy, setBusy] = useState(false);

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
        <NudgePreview {...preview} time={t("Example")} />
        <h2 id={titleId} ref={headingRef} tabIndex={-1} className="nn-title">{t(EXPLAINER_COPY.title)}</h2>
        <ul className="nn-points">
          <li className="nn-point"><BellIcon />{t(EXPLAINER_COPY.points[0])}</li>
          <li className="nn-point"><MoonIcon />{t(EXPLAINER_COPY.points[1])}</li>
          <li className="nn-point"><PhoneIcon />{t(EXPLAINER_COPY.points[2])}</li>
        </ul>
        <button type="button" className="nn-primary" data-testid="nudge-turn-on" disabled={busy} onClick={() => void turnOn()}>
          {t(EXPLAINER_COPY.turnOn)}
        </button>
        <button type="button" className="nn-text-btn" data-testid="nudge-not-now" onClick={() => onClose(null)}>
          {t(EXPLAINER_COPY.notNow)}
        </button>
        <p className="nn-foot">{t(EXPLAINER_COPY.footnote)}</p>
      </div>
    </div>
  );
}
