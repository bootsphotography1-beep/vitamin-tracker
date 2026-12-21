import type { NativeNutrientNudge } from "./nativeNotifications";

/** Browser alerts are local to an open session. No push subscription,
 * diary upload or service worker. iOS uses MikeNotifications. */
export function browserPermission(): NotificationPermission | null {
  try {
    return window.isSecureContext && typeof Notification === "function" &&
      typeof Notification.requestPermission === "function" ? Notification.permission : null;
  } catch {
    return null;
  }
}

export async function askBrowserPermission(): Promise<NotificationPermission | null> {
  const current = browserPermission();
  if (current !== "default") return current;
  try {
    return await Notification.requestPermission();
  } catch {
    return null;
  }
}

/** Share the native planner's single slot, quiet hours and private copy.
 * Don't show stale alerts when a sleeping tab wakes after the slot. */
export function scheduleBrowserNudge(
  request: NativeNutrientNudge,
  onOpen: (id: string) => void,
  stillCurrent: () => boolean = () => true,
) {
  const at = Date.parse(request.fireAt);
  if (!Number.isFinite(at) || at <= Date.now()) return;
  const timer = window.setTimeout(() => {
    const delay = Date.now() - at;
    if (browserPermission() !== "granted" || delay < 0 || delay >= 60_000 || !stillCurrent()) return;
    try {
      const note = new Notification(request.title, {
        body: request.body, tag: "mike-nutrient", silent: true,
      });
      note.onclick = () => {
        note.close();
        window.focus();
        onOpen(request.id);
      };
    } catch {
      // The browser can revoke access or block delivery after scheduling.
    }
  }, at - Date.now());
  return () => window.clearTimeout(timer);
}
