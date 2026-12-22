import { t } from "../../i18n";
import { byId } from "./workout";

/** An exercise's name in the app's language. Names the person typed are never translated. */
export function exerciseLabel(id: string): string {
  const exercise = byId.get(id);
  if (!exercise) return t("Exercise");
  return id.startsWith("custom-") ? exercise.name : t(exercise.name);
}
