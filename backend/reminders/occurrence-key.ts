// Stable keys for occurrences and deliveries.
//
// THE LOAD-BEARING INVARIANT (docs/design/v5/README.md "Engine / backend
// scaffold"): a diary edit or a replan must NOT be able to reset the caps or
// create a second delivery for an occurrence that was already handled.
//
// Therefore the delivery idempotency key is derived from the STABLE LOGICAL
// OCCURRENCE KEY — owner + meal + local date — and NOT from the plan version.
//
// NOTE / DEVIATION (reported in the handoff): the architecture plan
// (docs/backend/meal-reminder-system-plan.md §6.5) writes the outbox
// idempotency key as
//   sha256(owner | local_date | occurrenceId | planVersion | educationRegistryVersion | timingRegistryVersion | catalogueVersion)
// which contains `planVersion`. With that formula, a replan produces a
// DIFFERENT key, i.e. a second outbox row and a second delivery for the same
// meal — the exact failure the v5 handoff forbids. The plan's own text says
// the unique constraint makes re-planning idempotent, which is only true if
// the key excludes the plan version. The v5 handoff is the binding decision,
// so the plan version is recorded separately as PLAN IDENTITY, not as part of
// the delivery key.

import { hashJson, sha256Hex } from "./hash";

/** The stable logical occurrence key. Survives plan revisions and edits. */
export function occurrenceKey(ownerId: string, mealId: string, occurrenceLocalDate: string): string {
  return `occ_${sha256Hex(`${ownerId}|${mealId}|${occurrenceLocalDate}`).slice(0, 32)}`;
}

/** Delivery kinds. A snooze is a distinct delivery of the SAME occurrence. */
export type DeliveryKind = "primary" | "snooze";

/**
 * The stable delivery idempotency key for an outbox row.
 * Unique across owners, across revisions and across replans.
 */
export function deliveryKey(
  ownerId: string,
  mealId: string,
  occurrenceLocalDate: string,
  kind: DeliveryKind = "primary",
  snoozeIndex = 0,
): string {
  const occurrence = occurrenceKey(ownerId, mealId, occurrenceLocalDate);
  return `dlv_${sha256Hex(`${occurrence}|${kind}|${snoozeIndex}`).slice(0, 32)}`;
}

/** The opaque in-app identifier for an occurrence. Carries no meal information. */
export function opportunityId(ownerId: string, mealId: string, occurrenceLocalDate: string): string {
  const occurrence = occurrenceKey(ownerId, mealId, occurrenceLocalDate);
  return `op_${sha256Hex(`opportunity|${occurrence}`).slice(0, 22)}`;
}

/**
 * The plan identity. A new plan version or a new registry version produces a
 * new plan identity — but NOT a new delivery key.
 */
export function planIdentity(input: {
  ownerId: string;
  localDate: string;
  planVersion: string;
  educationRegistryVersion: string;
  timingRegistryVersion: string;
  catalogueVersion: string;
}): string {
  return `plan_${hashJson(input).slice(0, 32)}`;
}

/**
 * The canonical payload for the private transport notification.
 *
 * ONE SHAPE, BOTH SIDES. The frontend (src/lib/notificationPayload.ts)
 * and this module produce the same payload: the same five field names,
 * the same constant three-line copy, one opaque id and the app's own
 * deep-link route.
 *
 * The copy is exactly three lines:
 *   "Mike" / "Time to log a meal." / "Open Mike when you're ready."
 * The two lower lines are never merged into one, and the payload carries
 * no food, no nutrient, no portion, no meal name and no diary content.
 */
export function buildPrivatePayload(occurrenceId: string): {
  title: "Mike";
  body: "Time to log a meal.";
  hint: "Open Mike when you're ready.";
  occurrenceId: string;
  deepLink: string;
} {
  return {
    title: "Mike",
    body: "Time to log a meal.",
    hint: "Open Mike when you're ready.",
    occurrenceId,
    deepLink: `/meal-idea?occurrence=${occurrenceId}`,
  };
}
