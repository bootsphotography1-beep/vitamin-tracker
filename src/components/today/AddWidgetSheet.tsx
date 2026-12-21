/** Add widget (Pass 2): a bottom sheet listing every widget that is not on
 *  Today, with search and category pills. Widgets that come in two sizes show
 *  a Small / Medium switch, and the live preview above it follows the choice.
 *  Add puts the widget on Today at once, with a short confirmation. */

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { haptic } from "../../lib/haptics";
import {
  hiddenWidgets,
  isWidgetLayoutDefault,
  matchWidget,
  WIDGET_CATEGORIES,
  widgetDef,
  type TodayWidgetLayout,
  type WidgetCategory,
  type WidgetId,
  type WidgetSize,
} from "../../lib/todayWidgets";
import { MotionSheet } from "../motion/MotionSheet";
import { Icon } from "../ui/Icon";
import { msg, useT } from "../../i18n";

const SIZE_LABEL: Record<WidgetSize, string> = { small: msg("Small"), medium: msg("Medium") };
/** The "Added" confirmation stays this long. */
const CONFIRM_MS = 1600;

export function AddWidgetSheet({
  open,
  layout,
  onClose,
  onAdd,
  onReset,
  preview,
}: {
  open: boolean;
  layout: TodayWidgetLayout;
  onClose: () => void;
  onAdd: (id: WidgetId, size: WidgetSize) => void;
  onReset: () => void;
  /** A live, non-interactive render of the widget at a size. */
  preview: (id: WidgetId, size: WidgetSize) => ReactNode;
}) {
  const t = useT();
  const titleId = useId();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<WidgetCategory | "all">("all");
  const [sizes, setSizes] = useState<Partial<Record<WidgetId, WidgetSize>>>({});
  const [confirm, setConfirm] = useState<{ key: number; text: string } | null>(null);
  const confirmTimer = useRef<number | undefined>(undefined);
  const searchRef = useRef<HTMLInputElement>(null);
  /** The widget whose Add button takes focus once the added one leaves the list. */
  const focusNext = useRef<WidgetId | "search" | null>(null);

  // A fresh sheet each time it opens.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setCategory("all");
    setSizes({});
  }, [open]);
  useEffect(() => () => window.clearTimeout(confirmTimer.current), []);

  const available = hiddenWidgets(layout);
  const shown = useMemo(
    () => available.filter((id) => matchWidget(widgetDef(id), query, category)),
    [available, query, category],
  );

  const add = (id: WidgetId) => {
    const def = widgetDef(id);
    const size = sizes[id] ?? def.defaultSize;
    haptic("success");
    // The added widget leaves this list; keep focus in the sheet (Escape and VoiceOver depend on it).
    const at = shown.indexOf(id);
    focusNext.current = shown[at + 1] ?? shown[at - 1] ?? "search";
    onAdd(id, size);
    window.clearTimeout(confirmTimer.current);
    setConfirm({ key: Date.now(), text: t("{label} added to Today", { label: t(def.label) }) });
    confirmTimer.current = window.setTimeout(() => setConfirm(null), CONFIRM_MS);
  };

  useEffect(() => {
    const next = focusNext.current;
    if (!next) return;
    focusNext.current = null;
    const target = next === "search" ? searchRef.current : document.querySelector<HTMLElement>(`[data-testid="add-widget-add-${next}"]`);
    target?.focus({ preventScroll: true });
  }, [shown]);

  return (
    <MotionSheet open={open} onClose={onClose} size="tall" aria-labelledby={titleId} data-testid="add-widget-sheet" className="tw-add-sheet v7">
      <div className="tw-sheet-head">
        <h2 id={titleId} className="tw-sheet-title">{t("Add widget")}</h2>
        <button type="button" className="tw-sheet-close" aria-label={t("Close")} onClick={onClose}><Icon name="close" size={16} /></button>
      </div>
      <p className="tw-add-confirm" role="status" aria-live="polite" data-show={confirm ? "true" : undefined} data-testid="add-widget-confirm">
        {confirm ? (
          <span key={confirm.key}>
            <Icon name="check" size={16} />
            {confirm.text}
          </span>
        ) : null}
      </p>
      <label className="tw-search">
        <Icon name="search" size={16} />
        <input
          ref={searchRef}
          type="search"
          value={query}
          placeholder={t("Search widgets")}
          aria-label={t("Search widgets")}
          data-testid="add-widget-search"
          enterKeyHint="search"
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <div className="tw-pills" role="tablist" aria-label={t("Widget categories")}>
        {WIDGET_CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={category === c.id}
            className="tw-pill"
            data-testid={`add-widget-cat-${c.id}`}
            onClick={() => {
              if (category === c.id) return;
              haptic("selection");
              setCategory(c.id);
            }}
          >
            {t(c.label)}
          </button>
        ))}
      </div>
      <div className="tw-add-list" data-testid="add-widget-list">
        {shown.length === 0 ? (
          <p className="tw-add-empty" data-testid="add-widget-empty">
            {available.length === 0 ? t("Every widget is on Today.") : t("No widgets match. Try another word or category.")}
          </p>
        ) : (
          shown.map((id) => {
            const def = widgetDef(id);
            const size = sizes[id] ?? def.defaultSize;
            return (
              <article key={id} className="tw-add-item" data-testid={`add-widget-item-${id}`} aria-label={t(def.label)}>
                <div className="tw-add-preview" data-size={size} aria-hidden="true" {...{ inert: "" }}>
                  <div className="tw-add-preview-frame">{preview(id, size)}</div>
                </div>
                {def.sizes.length > 1 ? (
                  <div className="tw-sizes" role="radiogroup" aria-label={t("{label} size", { label: t(def.label) })}>
                    {def.sizes.map((s) => (
                      <button
                        key={s}
                        type="button"
                        role="radio"
                        aria-checked={size === s}
                        className="tw-size"
                        data-testid={`add-widget-size-${id}-${s}`}
                        onClick={() => {
                          if (size === s) return;
                          haptic("selection");
                          setSizes((prev) => ({ ...prev, [id]: s }));
                        }}
                      >
                        {t(SIZE_LABEL[s])}
                      </button>
                    ))}
                  </div>
                ) : null}
                <div className="tw-add-row">
                  <span className="tw-add-text">
                    <strong>{t(def.label)}</strong>
                    <span>{t(def.detail)}</span>
                  </span>
                  <button type="button" className="tw-add-btn" data-testid={`add-widget-add-${id}`} onClick={() => add(id)}>
                    <Icon name="plus" size={16} />
                    {t("Add")}
                  </button>
                </div>
              </article>
            );
          })
        )}
        <button
          type="button"
          className="tw-reset"
          disabled={isWidgetLayoutDefault(layout)}
          data-testid="add-widget-reset"
          onClick={() => {
            haptic("light");
            onReset();
            // This button disables itself: focus stays in the sheet.
            searchRef.current?.focus({ preventScroll: true });
          }}
        >
          {t("Reset Today to default")}
        </button>
      </div>
    </MotionSheet>
  );
}
