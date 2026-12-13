/** Shadow foods (Blood Buddy suggestions) · the master switch: `VITE_BLOOD_BUDDY_SUGGESTIONS`.
 *
 *  Default FALSE. While it is off the app never attaches the suggestions service, so it makes no request to
 *  `food_suggestions` (no pull, no Add / Dismiss write, no realtime subscription), the store stays empty and no
 *  suggestion row is rendered. Build 152 ships with it off because the `food_suggestions` table (migration
 *  202612060001) is not on the production project yet. Turn it on in the build env only after that migration ships. */

let override: boolean | null = null;

export function readBloodBuddySuggestionsEnabled(raw?: string | boolean): boolean {
  if (typeof raw === "boolean") return raw;
  if (raw === undefined && override !== null) return override;
  const value = (
    raw ??
    (typeof import.meta !== "undefined"
      ? (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_BLOOD_BUDDY_SUGGESTIONS
      : undefined) ??
    "false"
  )
    .trim()
    .toLowerCase();
  return value === "true";
}

/** Tests and previews only. `null` goes back to the build setting. */
export function setBloodBuddySuggestionsEnabledForTests(enabled: boolean | null): void {
  override = enabled;
}
