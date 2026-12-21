import { useT } from "../../i18n";
import { EXERCISE_MEDIA } from "../../lib/train/exerciseMedia";
import { byId } from "../../lib/train/workout";
import "./media.css";

/** Public URL of a bundled media file (paths in the manifest are relative to the public root). */
export function mediaUrl(path: string): string {
  const base = import.meta.env?.BASE_URL ?? "/";
  return (base.endsWith("/") ? base : base + "/") + path;
}

/**
 * Round frame-1 thumbnail from the Open Exercises Dataset. The art has a
 * transparent background, so it sits on white in light mode and on the dark
 * surface in dark mode, never in a white box (Fin's change 7).
 */
export function ExerciseThumb({ exerciseId, size = 40 }: { exerciseId: string; size?: number }) {
  const t = useT();
  const media = EXERCISE_MEDIA[exerciseId];
  const exercise = byId.get(exerciseId);
  const name = exercise ? (exerciseId.startsWith("custom-") ? exercise.name : t(exercise.name)) : "";
  return <span className="tr-thumb" style={{ width: size, height: size }} aria-hidden="true">
    {media ? <img src={mediaUrl(media.thumb)} alt="" width={size} height={size} loading="lazy" decoding="async"/> : <span>{name.slice(0, 1)}</span>}
  </span>;
}
