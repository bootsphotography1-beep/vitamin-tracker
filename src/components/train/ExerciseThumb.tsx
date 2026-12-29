import { useT } from "../../i18n";
import { EXERCISE_ICONS } from "../../lib/train/exerciseIcons";
import { byId } from "../../lib/train/workout";
import "./media.css";

/** The address of a file that ships in public/. */
export function publicUrl(path: string): string {
  const base = import.meta.env?.BASE_URL ?? "/";
  return (base.endsWith("/") ? base : base + "/") + path;
}

/**
 * Round exercise picture: a still of the 3D lifter in its Best view, drawn once
 * per theme (native/ios/Exercise3D/Tools/render-icons.md). It has a transparent
 * background, so it sits on white in light mode and on the dark surface in dark
 * mode. An exercise that someone added has no picture and shows its initial.
 */
export function ExerciseThumb({ exerciseId, size = 40 }: { exerciseId: string; size?: number }) {
  const t = useT();
  if (EXERCISE_ICONS.has(exerciseId)) {
    // media.css hides the picture for the other theme, and a hidden lazy picture is never fetched.
    return <span className="tr-thumb tr-thumb-3d" style={{ width: size, height: size }} aria-hidden="true">
      {(["light", "dark"] as const).map(theme =>
        <img key={theme} data-for={theme} src={publicUrl(`exercises/icons/${exerciseId}-${theme}.webp`)} alt="" width={size} height={size} loading="lazy" decoding="async"/>)}
    </span>;
  }
  const exercise = byId.get(exerciseId);
  const name = exercise ? (exerciseId.startsWith("custom-") ? exercise.name : t(exercise.name)) : "";
  return <span className="tr-thumb" style={{ width: size, height: size }} aria-hidden="true"><span>{name.slice(0, 1)}</span></span>;
}
