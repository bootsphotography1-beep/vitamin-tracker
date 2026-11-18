import type { PrivateNotificationPayload } from "./notificationPayload";

/** Transport capability boundary.
 *
 *  This web build is PREVIEW ONLY. There is no push provider, no service
 *  worker, no browser permission request and no delivery of any kind:
 *
 *    - `Notification.requestPermission` is never called (this module does
 *      not even reference the Notification API);
 *    - nothing is scheduled with the platform;
 *    - the UI never says "sent", "delivered" or "scheduled to your device".
 *
 *  Planned opportunities are persisted and rendered locally instead. */

export type TransportCapability = "preview_only" | "unavailable";

export type TransportPermissionState =
  | "unsupported"
  | "off"
  | "denied"
  | "revoked"
  | "preview_only";

export interface TransportScheduleResult {
  /** Always false in this build. */
  scheduled: false;
  reason: "preview_only" | "unavailable";
}

export interface PreviewTransport {
  readonly id: "browser_local";
  readonly capability: TransportCapability;
  /** No background delivery exists in this build. */
  readonly canDeliverInBackground: false;
  /** The permission state as Bloom understands it, without prompting. */
  getPermissionState(): TransportPermissionState;
  /** Render the payload in-app. This is a preview, not a notification. */
  preview(payload: PrivateNotificationPayload): { rendered: boolean };
  /** Always declines. Nothing is ever scheduled with the platform. */
  schedule(job: { id: string; at: string; payload: PrivateNotificationPayload }): TransportScheduleResult;
}

/** The single transport implementation in this build. */
export function detectPreviewTransport(): PreviewTransport {
  return {
    id: "browser_local",
    capability: "preview_only",
    canDeliverInBackground: false,
    getPermissionState() {
      // The browser's own permission state is deliberately not read here:
      // reading it would invite a permission request, and this build must
      // not prompt. Bloom reports its own honest state instead.
      return "preview_only";
    },
    preview(payload) {
      // Rendering is the caller's job; the transport only confirms that a
      // preview is possible and that nothing was sent.
      return { rendered: Boolean(payload && payload.occurrenceId) };
    },
    schedule() {
      return { scheduled: false, reason: "preview_only" };
    },
  };
}

/** Human wording for the capability, used by the UI.
 *
 *  The wording is platform-generic: the same build may one day ship on a
 *  phone, and the no-delivery claim must stay explicit on every platform. */
export function capabilityLabel(capability: TransportCapability): string {
  return capability === "preview_only"
    ? "Preview only - notifications are not sent"
    : "Delivery is unavailable here";
}
