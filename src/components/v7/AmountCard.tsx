import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import "../../styles/v7/v7.css";
import { Icon } from "../ui/Icon";
import { springCss, DROPDOWN_SPRING } from "../../lib/spring";
import { useReducedMotion } from "../motion/useReducedMotion";
import { Num } from "./Num";
import { useT } from "../../i18n";

const dd = springCss(DROPDOWN_SPRING.response, DROPDOWN_SPRING.dampingFraction);
const DD_STYLE = { "--v7-dd-dur": `${dd.durationMs}ms`, "--v7-dd-ease": dd.easing } as CSSProperties;

export interface UnitOption {
  id: string;
  /** What the pill and the row's left side show: "g", "oz", "serving". */
  label: string;
  /** The row's right side: its gram equivalent, "28.3 g". The selected row shows its own name ("grams") instead. */
  grams: string;
  /** The selected row's right-hand word. */
  name?: string;
}
export interface UnitGroup {
  label: string;
  options: ReadonlyArray<UnitOption>;
}

/** The amount card: the big number, the unit pill, and the dropdown that grows out of the pill. */
export function AmountCard({
  value,
  onValueChange,
  unitId,
  groups,
  onUnitChange,
  perLabel,
  summary,
  conversion = null,
  amountLabel,
  error,
  unitTestId,
  defaultOpen = false,
  rowLabel,
  layout = "card",
}: {
  value: string;
  onValueChange?: (next: string) => void;
  unitId: string;
  groups: ReadonlyArray<UnitGroup>;
  onUnitChange: (id: string) => void;
  perLabel: string;
  /** The live "250 g · 130 kcal" line under the amount. It replaces `perLabel` when given. */
  summary?: { grams: string | null; kcal: string | null };
  /** With a summary: the conversion behind it ("2 × 40 g = 80 g", "2 cup (480 g)"), shown small under the line
   *  only when the unit is not plain grams. */
  conversion?: string | null;
  /** Accessible name of the amount field. */
  amountLabel?: string;
  /** An error for the amount, announced and tied to the field. */
  error?: string | null;
  unitTestId?: string;
  defaultOpen?: boolean;
  /** Draw the card as one plain row inside a grouped card ("Serving" or "Amount" on the left, the number and the unit on
   *  the right), the v9.1 food detail and Edit entry. Everything else about it stays the same. */
  rowLabel?: string;
  /** "fields": the food detail's two labelled fields (Figma 292:5676): a typed Amount box and a Unit picker box side by
   *  side, no summary line under them. The dropdown and its options are the same. */
  layout?: "card" | "fields";
}) {
  const t = useT();
  const effectiveAmountLabel = amountLabel ?? t("Amount");
  const [open, setOpen] = useState(defaultOpen);
  const reduced = useReducedMotion();
  const pillRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const [scrimTop, setScrimTop] = useState(0);
  const [maxHeight, setMaxHeight] = useState<number | undefined>(undefined);
  const menuId = useId();
  const errorId = useId();
  const errorRef = useRef<HTMLParagraphElement>(null);
  const fields = layout === "fields";
  const amountId = useId();
  const unitLabelId = useId();
  const current = groups.flatMap((g) => g.options).find((o) => o.id === unitId);

  // A new error scrolls into view so it can never sit behind the Log Foods bar.
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [error]);

  // The scrim dims what is below the amount card; the card itself and what sits above it stay clear.
  useLayoutEffect(() => {
    if (!open) return;
    if (cardRef.current) setScrimTop(cardRef.current.getBoundingClientRect().bottom);
    const pill = pillRef.current?.getBoundingClientRect();
    // Short phones (iPhone SE): the list scrolls inside the space between the pill and the Log Foods bar.
    if (pill) setMaxHeight(Math.max(180, Math.floor(window.innerHeight - pill.bottom - 8 - 96)));
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        pillRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
    <div ref={cardRef} className={fields ? "v7-amount ins-amount-fields" : rowLabel ? "v7-amount v7-amount-as-row" : "v7-card v7-amount"} style={DD_STYLE}>
      <div className="v7-amount-row">
        {rowLabel && !fields ? <span className="v7-amount-row-label" aria-hidden="true">{rowLabel}</span> : null}
        {fields ? <label className="ins-field-label" htmlFor={amountId}>{t("Amount")}</label> : null}
        <input
          id={amountId}
          className="v7-amount-value"
          inputMode="decimal"
          aria-label={effectiveAmountLabel}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          data-testid="portion-amount-input"
          onFocus={(e) => e.currentTarget.select()}
          value={value}
          onChange={(e) => onValueChange?.(e.target.value)}
          readOnly={!onValueChange}
        />
        <div className="v7-dropdown-anchor">
          {fields ? <span className="ins-field-label" id={unitLabelId} aria-hidden="true">{t("Unit")}</span> : null}
          <button
            ref={pillRef}
            type="button"
            className="v7-unit-pill"
            data-testid={unitTestId}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={menuId}
            {...(fields ? { "aria-label": t("Unit: {unit}", { unit: current?.label ?? "g" }) } : {})}
            onClick={() => setOpen((o) => !o)}
          >
            <span>{current?.label ?? "g"}</span>
            <Icon name="chevronDown" size={16} />
          </button>
          <div
            id={menuId}
            role="menu"
            className="v7-dropdown"
            data-open={open}
            data-reduced={reduced || undefined}
            style={maxHeight ? { maxHeight } : undefined}
            aria-hidden={!open}
            // @ts-expect-error `inert` is valid HTML but not yet in React 18's typings.
            inert={open ? undefined : ""}
          >
            {groups.map((group) => (
              <div key={group.label} role="group" aria-label={group.label}>
                <div className="v7-dd-group"><p className="v7-label">{group.label}</p></div>
                {group.options.map((opt) => {
                  const selected = opt.id === unitId;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      className="v7-dd-row"
                      onClick={() => {
                        onUnitChange(opt.id);
                        setOpen(false);
                        pillRef.current?.focus();
                      }}
                    >
                      <span>{opt.label}</span>
                      <span className="v7-dd-eq"><Num>{selected && opt.name ? opt.name : opt.grams}</Num></span>
                      {selected ? <span className="v7-dd-check"><Icon name="check" size={16} /></span> : null}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
      {fields ? null : summary ? (
        <p className={`v7-amount-sum${summary.grams && summary.kcal ? "" : " is-empty"}`} data-testid="portion-amount-summary" aria-live="polite">
          <Num>{summary.grams ?? "—"} g</Num>
          <span aria-hidden="true"> · </span>
          <span className="sr-only">, </span>
          <strong><Num>{summary.kcal ?? "—"} kcal</Num></strong>
        </p>
      ) : (
        <p className="v7-amount-per"><Num>{perLabel}</Num></p>
      )}
      {!fields && summary && conversion ? <p className="v7-amount-per" data-testid="portion-amount-conversion"><Num>{conversion}</Num></p> : null}
      {open ? <div className="v7-scrim" data-open="true" style={{ top: scrimTop }} onClick={() => setOpen(false)} aria-hidden="true" /> : null}
    </div>
    {/* The error sits under the card, in the scroll content: never in the button bar. */}
    {error ? <p ref={errorRef} id={errorId} className="v7-error" role="alert">{error}</p> : null}
    </>
  );
}
