import { useCallback, useState, type Dispatch, type SetStateAction } from "react";

/* Open/closed state for collapsible sections (diary meals, the micronutrient
 * panel, FAQ accordion, "show method" disclosures, ...), kept per section so it
 * survives a full app kill and relaunch.
 *
 * Storage is localStorage, like the rest of the app's on-device state (the diary
 * itself lives there too, see lib/storage.ts). Reads happen synchronously in the
 * hook's initializer, so the first render already shows the remembered state:
 * there is no effect that paints the default first and then flips it.
 *
 * Each key stores the value of the component's own state variable, under the
 * name the component gives it, so the stored boolean is that variable's value
 * (`collapsed` / `folded` store true when hidden; `open` / `expanded` store true
 * when shown). Keys are namespaced `mike:ui:section:` and so are cleared with the
 * other `mike:` keys on account deletion (see DeleteAccountSheet).
 *
 * Only a value the person (or a transition they caused) actually sets is written.
 * A section with nothing stored keeps the caller's default, so a default that
 * depends on data (e.g. "an empty meal starts folded") still applies on a fresh
 * install. */

const KEY_PREFIX = "mike:ui:section:";

export type DisclosureValue = boolean | string | null;

function keyFor(id: string): string {
  return `${KEY_PREFIX}${id}`;
}

/** A stored value is only used when it has the same shape as the section's own default. */
function fitsFallback(value: unknown, fallback: DisclosureValue): boolean {
  if (typeof value === "boolean") return typeof fallback === "boolean";
  if (typeof value === "string" || value === null) return fallback === null || typeof fallback === "string";
  return false;
}

/** The remembered value for a section, or `fallback` when nothing valid is stored. */
export function readDisclosureState<T extends DisclosureValue>(id: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(keyFor(id));
    if (raw == null) return fallback;
    const parsed: unknown = JSON.parse(raw);
    return fitsFallback(parsed, fallback) ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
}

/** Remember a section's value. Storage can be full or blocked; the UI still works without it. */
export function writeDisclosureState(id: string, value: DisclosureValue): void {
  try {
    window.localStorage.setItem(keyFor(id), JSON.stringify(value));
  } catch {
    /* Not persisted this time; the in-memory state still reflects the tap. */
  }
}

/** `useState` for a collapsible section, remembered per `id` across relaunches.
 *
 *  Returns `[value, set, setForSession]`. `set` is what the person did and is
 *  written to storage. `setForSession` changes what is shown now without writing
 *  it: use it for a change that is not a choice, such as a meal that goes empty
 *  because the screen moved to another day. */
export function useDisclosureState<T extends DisclosureValue>(
  id: string,
  fallback: T,
): [T, Dispatch<SetStateAction<T>>, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => readDisclosureState(id, fallback));
  const set = useCallback<Dispatch<SetStateAction<T>>>(
    (next) => {
      setValue((previous) => {
        const resolved = typeof next === "function" ? (next as (prev: T) => T)(previous) : next;
        // Idempotent: a repeated updater call (StrictMode) writes the same value again.
        writeDisclosureState(id, resolved);
        return resolved;
      });
    },
    [id],
  );
  return [value, set, setValue];
}
