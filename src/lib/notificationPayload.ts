import { hashString } from "./hash";

/** The private lock-screen payload.
 *
 *  Binding rule (owner-approved, v5): the payload carries NOTHING about the
 *  food, the nutrient, the meal, the diary or the user's health. It is the
 *  same three lines for every occurrence and every user, plus an opaque
 *  identifier and a deep link.
 *
 *  The in-app detail may show the user's own meal name; this payload never
 *  does. */

export const PRIVATE_PAYLOAD_TITLE = "Mike";
export const PRIVATE_PAYLOAD_BODY = "Time to log a meal.";
export const PRIVATE_PAYLOAD_HINT = "Open Mike when you're ready.";

export interface PrivateNotificationPayload {
  title: string;
  body: string;
  hint: string;
  /** Opaque, content-free identifier. */
  occurrenceId: string;
  /** In-app route that opens the occurrence. */
  deepLink: string;
}

/** The only fields a transport payload may ever have. */
export const PAYLOAD_ALLOWLIST = ["title", "body", "hint", "occurrenceId", "deepLink"] as const;

/** Build the payload for an occurrence.
 *
 *  The identifier is a hash of the stable occurrence key, so it is opaque:
 *  it does not contain the meal name, the food, the nutrient or the date in
 *  a readable form. */
export function buildPrivatePayload(occurrenceKey: string): PrivateNotificationPayload {
  const occurrenceId = `occ_${hashString(occurrenceKey)}`;
  return {
    title: PRIVATE_PAYLOAD_TITLE,
    body: PRIVATE_PAYLOAD_BODY,
    hint: PRIVATE_PAYLOAD_HINT,
    occurrenceId,
    deepLink: `/meal-idea?occurrence=${occurrenceId}`,
  };
}

/** True when the value is exactly the allowed shape and nothing else. */
export function isPrivatePayload(value: unknown): value is PrivateNotificationPayload {
  if (!value || typeof value !== "object") return false;
  const payload = value as Record<string, unknown>;
  const keys = Object.keys(payload).sort();
  const allowed = [...PAYLOAD_ALLOWLIST].sort();
  if (keys.length !== allowed.length) return false;
  if (keys.some((k, i) => k !== allowed[i])) return false;
  if (payload.title !== PRIVATE_PAYLOAD_TITLE) return false;
  if (payload.body !== PRIVATE_PAYLOAD_BODY) return false;
  if (payload.hint !== PRIVATE_PAYLOAD_HINT) return false;
  if (typeof payload.occurrenceId !== "string" || !/^occ_[0-9a-f]{16}$/.test(payload.occurrenceId)) return false;
  if (payload.deepLink !== `/meal-idea?occurrence=${payload.occurrenceId}`) return false;
  return true;
}

/** Serialise a payload for the wire. The serialised form is exactly the
 *  allowlist — no extra keys, ever. */
export function serialisePayload(payload: PrivateNotificationPayload): string {
  const wire = {
    title: payload.title,
    body: payload.body,
    hint: payload.hint,
    occurrenceId: payload.occurrenceId,
    deepLink: payload.deepLink,
  };
  return JSON.stringify(wire);
}

/** A log line for a preview attempt.
 *
 *  Logs carry the opaque occurrence id and a reason code — never a food, a
 *  nutrient, a meal name, a portion or any diary content. */
export interface PreviewLogLine {
  occurrenceId: string;
  outcome: "preview_rendered" | "suppressed";
  reason: string;
}

export function previewLogLine(
  payload: PrivateNotificationPayload,
  outcome: PreviewLogLine["outcome"],
  reason: string,
): PreviewLogLine {
  return { occurrenceId: payload.occurrenceId, outcome, reason };
}
