import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { markHapticFired } from "../../lib/haptics";
import { FoundingRing3D } from "./FoundingRing3D";
import {
  foundingRingSuccessAtMs,
  readFoundingRingFreezeParam,
  type FoundingRingFreezeSpec,
} from "./foundingRingModel";
import { PaywallSheet } from "./PaywallSheet";
import "../../styles/premium-paywall-shared.css";
import { formatDate, t, useT } from "../../i18n";

export interface PaywallClaimedScreenProps {
  open: boolean;
  claimedAt: string | null;
  statusMessage?: string | null;
  /**
   * Frozen-time hook for deterministic screenshots/tests. Falls back to the
   * `?ringFreeze=` param / `window.__MIKE_FOUNDING_RING_FREEZE__` dev hook.
   */
  freeze?: FoundingRingFreezeSpec | null;
  onDone: () => void;
}

function formatClaimedDate(claimedAt: string | null): string {
  if (!claimedAt) return t("Claimed today");
  const parsed = new Date(claimedAt);
  if (Number.isNaN(parsed.getTime())) return t("Claimed today");
  const formatted = formatDate(parsed, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return t("Claimed {date}", { date: formatted });
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** A frozen fly at/after the success moment — or any frozen burst — is landed. */
function isLandedFreeze(freeze: FoundingRingFreezeSpec | null): boolean {
  if (!freeze) return false;
  return freeze.phase === "burst" || freeze.elapsedMs >= foundingRingSuccessAtMs();
}

function isBurstingFreeze(freeze: FoundingRingFreezeSpec | null): boolean {
  return freeze?.phase === "burst";
}

/** Confirmation screen shown after claiming the founding-member pass or opening it from Account. */
export function PaywallClaimedScreen({
  open,
  claimedAt,
  statusMessage,
  freeze,
  onDone,
}: PaywallClaimedScreenProps) {
  const t = useT();
  const effectiveFreeze = freeze ?? readFoundingRingFreezeParam();
  const [landed, setLanded] = useState(() => isLandedFreeze(effectiveFreeze));
  const [bursting, setBursting] = useState(() => isBurstingFreeze(effectiveFreeze));
  const [isFallback, setIsFallback] = useState(false);
  const burstingRef = useRef(bursting);
  burstingRef.current = bursting;
  const doneRef = useRef(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  /* Replay cleanly on every open/close (and when the frozen spec changes). */
  useEffect(() => {
    const nextLanded = isLandedFreeze(effectiveFreeze);
    const nextBursting = isBurstingFreeze(effectiveFreeze);
    setLanded(nextLanded);
    setBursting(nextBursting);
    burstingRef.current = nextBursting;
    doneRef.current = false;
    // The ring reports isFallback itself whenever `active` changes, so leave
    // that flag alone here (child effects run before the parent's).
  }, [open, effectiveFreeze?.phase, effectiveFreeze?.elapsedMs]);

  /* FoundingRing3D owns all haptics: 28 lights, one success after the 28th
   * landing, and one medium when the burst starts. */
  const handleLanded = useCallback(() => setLanded(true), []);
  const handleBurstComplete = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    onDoneRef.current();
  }, []);

  const handleStart = useCallback(() => {
    if (burstingRef.current) return;
    burstingRef.current = true;
    // The medium haptic is fired by FoundingRing3D; claim this tap synchronously
    // so the global light tap buzz stays silent.
    markHapticFired();
    setBursting(true);
  }, []);

  const claimedLabel = formatClaimedDate(claimedAt);

  /* Frozen burst: interpolated values so a single frame captures the exact
   * reveal/crossfade rather than a CSS transition mid-flight. */
  const frozenBurst = bursting && effectiveFreeze?.phase === "burst" ? effectiveFreeze : null;
  const copyAlpha = frozenBurst ? 1 - clamp01(frozenBurst.elapsedMs / 200) : undefined;
  const bgAlpha = frozenBurst ? 1 - clamp01((frozenBurst.elapsedMs - 200) / 400) : undefined;
  const hostStyle: CSSProperties = {
    ...(copyAlpha !== undefined ? { ["--pw-claimed-copy-alpha" as string]: copyAlpha } : {}),
    ...(bgAlpha !== undefined ? { ["--pw-claimed-bg-alpha" as string]: bgAlpha } : {}),
  };

  const sheetClasses = [
    "pw-claimed-sheet",
    landed ? "is-landed" : "",
    bursting ? "is-bursting" : "",
    isFallback ? "is-fallback" : "",
    effectiveFreeze ? "is-frozen" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="pw-claimed-host" style={hostStyle}>
      <PaywallSheet
        open={open}
        variant="claimed"
        ariaLabel={t("You're a founding member")}
        showCloseButton={false}
        className={sheetClasses}
        backdrop={
          <>
            <div className="pw-claimed-glow" aria-hidden="true" />
            <FoundingRing3D
              active={open}
              bursting={bursting}
              freeze={effectiveFreeze}
              onLanded={handleLanded}
              onBurstComplete={handleBurstComplete}
              onFallbackChange={setIsFallback}
            />
          </>
        }
        footer={
          <button type="button" className="pw-cta" onClick={handleStart}>
            {t("Start using Mike")}
          </button>
        }
      >
        <div className="pw-claimed-wrap">
          <h2 className="pw-claimed-h">{t("You're a founding member")}</h2>
          <p className="pw-claimed-sub">
            {t("Premium is yours, free, for as long as Mike exists. Thank you for being here early.")}
          </p>

          <div className="pw-mini-pass">
            <div className="pw-mini-pass-row">
              <span className="pw-mini-pass-brand">Mike</span>
              <span className="pw-mini-pass-tag">{t("Founding member")}</span>
            </div>
            <div className="pw-mini-pass-row">
              <span className="pw-mini-pass-date">{claimedLabel}</span>
              <span className="pw-mini-pass-free">{t("Free forever")}</span>
            </div>
          </div>

          {statusMessage ? <p className="pw-claimed-status">{t(statusMessage)}</p> : null}
        </div>
      </PaywallSheet>
    </div>
  );
}
