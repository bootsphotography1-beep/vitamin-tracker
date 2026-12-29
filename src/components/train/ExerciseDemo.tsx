import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { useReducedMotion } from "../motion/useReducedMotion";
import { Icon } from "../ui/Icon";
import { ExerciseThumb, publicUrl } from "./ExerciseThumb";

const DARK = "(prefers-color-scheme: dark)";

function watchTheme(changed: () => void) {
  const chosen = new MutationObserver(changed), system = window.matchMedia?.(DARK);
  chosen.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  system?.addEventListener?.("change", changed);
  return () => { chosen.disconnect(); system?.removeEventListener?.("change", changed); };
}
/** The theme on screen now: the one picked in Settings, or the phone's. */
function theme(): "light" | "dark" {
  const chosen = document.documentElement.dataset.theme;
  if (chosen === "light" || chosen === "dark") return chosen;
  return window.matchMedia?.(DARK).matches ? "dark" : "light";
}

/**
 * The 3D lift, playing. It is a small clip drawn once from the 3D model
 * (native/ios/Exercise3D/Tools/render-icons.md), so the phone plays a video and
 * never runs 3D here. The exercise's still stands in its place until the clip
 * moves, then the two blur into each other.
 *
 * No transport controls: a tap pauses or plays. Under Reduce Motion, and when the
 * phone refuses to play by itself (Low Power Mode), it rests until it is tapped.
 */
export function ExerciseDemo({ exerciseId, name }: { exerciseId: string; name: string }) {
  const look = useSyncExternalStore(watchTheme, theme);
  return <Loop key={`${exerciseId}-${look}`} exerciseId={exerciseId} name={name}
    src={publicUrl(`exercises/loops/${exerciseId}-${look}.mp4`)} />;
}

function Loop({ exerciseId, name, src }: { exerciseId: string; name: string; src: string }) {
  const t = useT();
  const reduced = useReducedMotion();
  const video = useRef<HTMLVideoElement>(null);
  const [choice, setChoice] = useState<boolean | null>(null);
  const [refused, setRefused] = useState(false);
  const [moving, setMoving] = useState(false);
  const [broken, setBroken] = useState(false);
  // Only a demo that can be seen may play.
  const [seen, setSeen] = useState(true);
  const playing = (choice ?? !reduced) && !refused;

  useEffect(() => {
    const el = video.current!;
    let near = true;
    const look = () => setSeen(near && document.visibilityState !== "hidden");
    const observer = typeof IntersectionObserver === "undefined" ? null
      : new IntersectionObserver((entries) => { near = entries[entries.length - 1]!.isIntersecting; look(); });
    observer?.observe(el);
    document.addEventListener("visibilitychange", look);
    return () => { observer?.disconnect(); document.removeEventListener("visibilitychange", look); };
  }, []);

  useEffect(() => {
    const el = video.current!;
    if (!playing || !seen) { el.pause(); return; }
    let current = true;
    // A pause while it starts also ends in an error. Only a real refusal counts.
    el.play()?.catch((error: unknown) => {
      if (current && (error as Error)?.name === "NotAllowedError") setRefused(true);
    });
    return () => { current = false; };
  }, [playing, seen]);

  const picture = <span className="tr-ex-still"><ExerciseThumb exerciseId={exerciseId} size={180} /></span>;
  if (broken) return <div className="tr-ex-demo-card tr-card"><div className="tr-ex-media" aria-hidden="true">{picture}</div></div>;

  return <div className="tr-ex-demo-card tr-card">
    <button type="button" className="tr-ex-media" aria-label={playing ? t("Pause demo") : t("Play demo")}
      aria-describedby="tr-ex-demo-name" data-playing={playing} data-moving={moving}
      onClick={() => {
        haptic("selection");
        setRefused(false);
        setChoice(!playing);
        // Inside the tap, so that Low Power Mode allows it.
        if (!playing) video.current?.play()?.catch(() => {});
      }}>
      {picture}
      <video ref={video} className="tr-ex-loop" src={src} muted loop playsInline preload="auto" tabIndex={-1} aria-hidden="true"
        disablePictureInPicture disableRemotePlayback
        onPlaying={() => setMoving(true)} onError={() => setBroken(true)} />
      <span className="tr-ex-paused" aria-hidden="true"><Icon name="play" size={16} /></span>
      <span id="tr-ex-demo-name" hidden>{t("{name} demo", { name })}</span>
    </button>
  </div>;
}
