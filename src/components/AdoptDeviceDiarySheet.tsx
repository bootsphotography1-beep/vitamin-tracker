import { useEffect, useId, useRef } from "react";
import { formatList, isEnglish, msg, t, useT } from "../i18n";
import type { GuestSummary } from "../lib/sync/adoption";
import { isNativeShell } from "../lib/webRoutes";
import "../styles/adopt-device-diary.css";
import { useExitGhost, useMergedRefs } from "./motion/exitGhost";

/** The one-time question on a signed-in account's first start with guest data on the device (R5-D1LEGACY).
 *
 *  "Items on the device with no owner are GUEST data. The first account to sign in after upgrade gets a one-time confirm:
 *  Add this iPhone's diary to your account? (Add / Keep on this iPhone only). Never auto-adopt silently."
 *
 *  - Add (primary) stamps everything unowned to the account and sends it.
 *  - Keep on this iPhone only (secondary) leaves it on the device, unowned and never sent, and this account is not asked again.
 *  - Escape (or any other way of closing) is NOT an answer: nothing is stored and the question comes back at the next start.
 *
 *  A modal <dialog> (focus trap, inert page, Escape), bottom sheet below 768 px and a centred card above, like the delete-account
 *  sheet. It owns no sync logic: the provider passes the three callbacks. */

export type DiaryPlace = "iPhone" | "iPad" | "device" | "browser";

interface NavigatorLike {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  userAgentData?: { platform?: string; mobile?: boolean };
}

/** The real device class, from the device itself and never from the window's width (R6-SYNC, R5D1LT-3: an iPhone in landscape
 *  is not an iPad, and an iPad in Slide Over is not an iPhone). `iPhone` / `iPad` from the user agent; an iPad that asks for the
 *  desktop site (iPadOS 13+, the web view's default) says "Macintosh" but has a multi-touch screen, which no Mac does. Anything
 *  else (an unknown shell, a Mac running the app) is null. Capacitor's `Device` plugin is not installed in this app, so the
 *  navigator is the platform information available. */
export function deviceClass(nav: NavigatorLike | undefined = typeof navigator === "undefined" ? undefined : (navigator as NavigatorLike)): "iPhone" | "iPad" | null {
  if (!nav) return null;
  const ua = nav.userAgent ?? "";
  if (/iPad/i.test(ua)) return "iPad";
  if (/iPhone|iPod/i.test(ua)) return "iPhone";
  const platform = nav.userAgentData?.platform ?? nav.platform ?? "";
  const desktopUa = /Macintosh|MacIntel|macOS/i.test(ua) || /MacIntel|macOS/i.test(platform);
  if (desktopUa && (nav.maxTouchPoints ?? 0) > 1) return "iPad";
  return null;
}

/** Where the diary lives, for the copy: "browser" on the web ("this browser"), the real device class inside the native shell
 *  ("this iPhone" / "this iPad"), and "this device" when the shell cannot say. */
export function diaryPlace(): DiaryPlace {
  if (!isNativeShell()) return "browser";
  return deviceClass() ?? "device";
}

export const adoptTitle = (place: DiaryPlace): string => (place === "browser" ? t("Add this browser’s diary to your account?") : t("Add your diary to your account?"));
export const adoptKeepLabel = (place: DiaryPlace): string => (place === "browser" ? t("Keep in this browser only") : t("Keep here only"));
export const ADOPT_ADD_LABEL = msg("Add");

/** "42 entries, 3 recipes and your goals": what Add would send, in words. */
export function describeGuest(summary: GuestSummary): string {
  const parts: string[] = [];
  if (summary.entries > 0) parts.push(t("{n, plural, one {# entry} other {# entries}}", { n: summary.entries }));
  if (summary.customFoods > 0) parts.push(t("{n, plural, one {# custom food} other {# custom foods}}", { n: summary.customFoods }));
  if (summary.recipes > 0) parts.push(t("{n, plural, one {# recipe} other {# recipes}}", { n: summary.recipes }));
  if (summary.savedPortions > 0) parts.push(t("{n, plural, one {# saved portion} other {# saved portions}}", { n: summary.savedPortions }));
  if (summary.goals) parts.push(t("your goals"));
  if (summary.preferences) parts.push(t("your food preferences"));
  if (parts.length <= 1) return parts[0] ?? "";
  if (!isEnglish()) return formatList(parts);
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

export interface AdoptDeviceDiarySheetProps {
  summary: GuestSummary;
  onAdd: () => void;
  onKeep: () => void;
  /** Escape: close without an answer. */
  onClose: () => void;
  /** Test seam: the wording place. */
  place?: DiaryPlace;
}

export function AdoptDeviceDiarySheet({ summary, onAdd, onKeep, onClose, place }: AdoptDeviceDiarySheetProps) {
  const t = useT();
  const where = place ?? diaryPlace();
  const dialogRef = useRef<HTMLDialogElement>(null);

  // React removes this dialog in one commit; a copy plays the exit (motion/exitGhost.ts). Declared before the
  // effects below so it can see the dialog while it is still open.
  const exitRef = useExitGhost<HTMLDialogElement>("sheet");
  const dialogNodeRef = useMergedRefs<HTMLDialogElement>(dialogRef, exitRef);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const openerRef = useRef<Element | null>(null);
  const titleId = useId();
  const descId = useId();

  // Open as a modal dialog (focus trap, inert page, Escape); hand focus back to whatever had it when the sheet goes away.
  useEffect(() => {
    openerRef.current = document.activeElement;
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    }
    headingRef.current?.focus();
    return () => {
      try {
        if (dialog && typeof dialog.close === "function" && dialog.open) dialog.close();
        else dialog?.removeAttribute("open");
      } catch {
        // already closed or detached
      }
      const opener = openerRef.current;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  const list = describeGuest(summary);

  return (
    <dialog
      ref={dialogNodeRef}
      className="mike-adopt-sheet"
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-testid="adopt-device-diary-sheet"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <div className="mike-adopt-body">
        <h2 id={titleId} ref={headingRef} tabIndex={-1}>{adoptTitle(where)}</h2>
        <p id={descId} className="mike-adopt-lead">
          {where === "browser"
            ? t("On this browser and not on any account yet: {list}.", { list })
            : t("Saved here and not on any account yet: {list}.", { list })}
        </p>
        <p className="mike-adopt-hint">
          {t("Add backs this up to your account. Keep leaves it here: it is never sent, and you won’t be asked again.")}
        </p>
        <div className="mike-adopt-actions">
          <button type="button" className="mike-adopt-primary" data-testid="adopt-add" onClick={onAdd}>
            {t(ADOPT_ADD_LABEL)}
          </button>
          <button type="button" className="mike-adopt-secondary" data-testid="adopt-keep" onClick={onKeep}>
            {adoptKeepLabel(where)}
          </button>
        </div>
      </div>
    </dialog>
  );
}
