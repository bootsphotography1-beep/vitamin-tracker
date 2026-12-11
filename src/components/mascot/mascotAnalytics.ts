import { trackEvent } from "../../lib/analytics";

/**
 * The only analytics the buddy may send. Enumerations and catalog ids only.
 * Never sent: nutrient ids or names, group names, scores, covered or total counts, calories, food names,
 * whether a day was complete, which ladder an award came from, completion day keys, streak lengths.
 * There is deliberately no "celebration played" or "goal reached" event: that would reveal a health outcome.
 */
export const MASCOT_EVENT_ALLOWLIST = {
  mascot_hidden: { via: ["swipe", "settings", "menu"] },
  mascot_shown: { via: ["settings", "handle"] },
  mascot_item_equipped: { slot: ["head", "face", "neck", "hand"], item_id: "catalog" },
  mascot_cap_tab_opened: {},
  mascot_reward_earned: { reward_kind: ["cosmetic", "sticker", "trick"], reward_id: "catalog" },
} as const;

export type MascotEventName = keyof typeof MASCOT_EVENT_ALLOWLIST;
export type MascotEventProps = {
  mascot_hidden: { via: "swipe" | "settings" | "menu" };
  mascot_shown: { via: "settings" | "handle" };
  mascot_item_equipped: { slot: "head" | "face" | "neck" | "hand"; item_id: string };
  mascot_cap_tab_opened: Record<string, never>;
  mascot_reward_earned: { reward_kind: "cosmetic" | "sticker" | "trick"; reward_id: string };
};

/** Validates props against the allowlist: only the listed keys, only primitive enumerations or a catalog id. */
export function mascotPropsAllowed(event: MascotEventName, props: Record<string, unknown>): boolean {
  const spec = MASCOT_EVENT_ALLOWLIST[event] as Record<string, readonly string[] | "catalog">;
  const keys = Object.keys(props);
  if (keys.some((k) => !(k in spec))) return false;
  return keys.every((k) => {
    const v = props[k];
    const rule = spec[k];
    if (typeof v !== "string") return false;
    if (rule === "catalog") return /^[a-z0-9:-]{1,40}$/.test(v);
    return (rule as readonly string[]).includes(v);
  });
}

export function trackMascot<E extends MascotEventName>(event: E, props: MascotEventProps[E]): void {
  if (!mascotPropsAllowed(event, props as Record<string, unknown>)) return;
  trackEvent(event, props as Record<string, unknown>);
}
