import { useT } from "../../i18n";
import { EXERCISE_ICONS } from "../../lib/train/exerciseIcons";
import { EXERCISE_MEDIA } from "../../lib/train/exerciseMedia";
import { byId } from "../../lib/train/workout";
import "./media.css";

/** Public URL of a bundled media file (paths in the manifest are relative to the public root). */
export function mediaUrl(path: string): string {
  const base = import.meta.env?.BASE_URL ?? "/";
  return (base.endsWith("/") ? base : base + "/") + path;
}

/**
 * Round exercise picture: a still of the 3D lifter in its Best view, drawn once
 * per theme (native/ios/Exercise3D/Tools/render-icons.md). Exercises without one
 * keep the frame-1 thumbnail from the Open Exercises Dataset, or their initial.
 * All of them have a transparent background, so they sit on white in light mode
 * and on the dark surface in dark mode, never in a white box (Fin's change 7).
 */
export function ExerciseThumb({ exerciseId, size = 40 }: { exerciseId: string; size?: number }) {
  const t = useT();
  const media = EXERCISE_MEDIA[exerciseId];
  const exercise = byId.get(exerciseId);
  const name = exercise ? (exerciseId.startsWith("custom-") ? exercise.name : t(exercise.name)) : "";
  if (EXERCISE_ICONS.has(exerciseId)) {
    // media.css hides the picture for the other theme, and a hidden lazy picture is never fetched.
    return <span className="tr-thumb tr-thumb-3d" style={{ width: size, height: size }} aria-hidden="true">
      {(["light", "dark"] as const).map(theme =>
        <img key={theme} data-for={theme} src={mediaUrl(`exercises/icons/${exerciseId}-${theme}.webp`)} alt="" width={size} height={size} loading="lazy" decoding="async"/>)}
    </span>;
  }
  return <span className="tr-thumb" style={{ width: size, height: size }} aria-hidden="true">
    {media ? <img src={mediaUrl(media.thumb)} alt="" width={size} height={size} loading="lazy" decoding="async"/> : <span>{name.slice(0, 1)}</span>}
  </span>;
}
