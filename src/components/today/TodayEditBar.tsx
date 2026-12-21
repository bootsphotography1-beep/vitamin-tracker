/** The floating bar that stands in for the dock while Today is being edited:
 *  "Add widget" and "Done". It rises as the dock slides away (useSwapDock) and
 *  sinks back when editing ends. Portalled to <body> so app transforms never
 *  move it. */

import { createPortal } from "react-dom";
import { useEffect } from "react";
import { haptic } from "../../lib/haptics";
import { useSwapDock } from "../../lib/dockVisibility";
import { usePresence } from "../motion/usePresence";
import { Icon } from "../ui/Icon";
import { useT } from "../../i18n";

export function TodayEditBar({ open, concealed = false, onAdd, onDone }: {
  open: boolean;
  /** Steps out of the way (Add widget sheet open) while editing goes on. */
  concealed?: boolean;
  onAdd: () => void;
  onDone: () => void;
}) {
  const t = useT();
  useSwapDock(open);
  const shown = open && !concealed;
  const bar = usePresence<HTMLDivElement>(shown);

  // Escape finishes, as Done does.
  useEffect(() => {
    if (!shown) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onDone();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown, onDone]);

  if (!bar.mounted || typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={bar.panelRef}
      className="tw-edit-bar v7"
      data-state={bar.phase}
      role="toolbar"
      aria-label={t("Edit Today")}
      data-testid="today-edit-bar"
      {...(shown ? {} : { inert: "" })}
    >
      <p className="tw-edit-hint" aria-hidden="true">{t("Hold a widget to move it")}</p>
      <div className="tw-edit-pill">
        <button
          type="button"
          className="tw-edit-add"
          data-testid="today-edit-add"
          onClick={() => {
            haptic("light");
            onAdd();
          }}
        >
          <Icon name="plus" size={16} />
          {t("Add widget")}
        </button>
        <button type="button" className="tw-edit-done" data-testid="today-edit-done" onClick={onDone}>
          {t("Done")}
        </button>
      </div>
    </div>,
    document.body,
  );
}
