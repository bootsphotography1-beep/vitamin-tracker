import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ComponentProps, type KeyboardEvent, type MutableRefObject, type ReactNode } from "react";
import { useT } from "../../i18n";
import { Icon } from "../ui/Icon";
import { clearCompactHeaderTitle, setCompactHeaderTitle } from "../AppShell";
import "../../styles/more-you.css";

type IconName = ComponentProps<typeof Icon>["name"];

/** Settings pages put a round Back button at the left of the top bar, and the bar's centred title fades in
 *  once the large title has scrolled under it. */
function useCompactHead(title: string, onBack: (() => void) | undefined, backLabel: string, inBar: boolean) {
  const ref = useRef<HTMLHeadingElement | null>(null);
  const backRef = useRef(onBack);
  backRef.current = onBack;
  const [owner] = useState(() => Symbol("mo-page-head"));
  const [scrolled, setScrolled] = useState(false);
  const hasBack = Boolean(onBack);

  useEffect(() => {
    const node = ref.current;
    const scroller = node?.closest<HTMLElement>(".scroll-viewport");
    if (!node || !scroller) return undefined;
    const update = () => {
      const rect = node.getBoundingClientRect();
      // Not laid out yet (or hidden): the large title is what shows.
      if (rect.height === 0) {
        setScrolled(false);
        return;
      }
      // The top bar's bottom edge, or the scroller's top if the bar sits over it.
      const bar = document.querySelector<HTMLElement>(".ms-header");
      const edge = Math.max(scroller.getBoundingClientRect().top, bar?.getBoundingClientRect().bottom ?? 0);
      setScrolled(rect.bottom <= edge + 4);
    };
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      scroller.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  useEffect(() => {
    setCompactHeaderTitle({
      text: title,
      scrolled: scrolled || inBar,
      owner,
      back: hasBack ? { label: backLabel, onBack: () => backRef.current?.() } : undefined,
    });
  }, [title, scrolled, inBar, owner, hasBack, backLabel]);

  useEffect(() => () => clearCompactHeaderTitle(owner), [owner]);
  return ref;
}

/** The one page head for Profile and every page under it: the large title and an optional short intro.
 *  On the phone Back lives in the top bar; this Back shows where there is no such bar (desktop). */
export function MoPageHead({ title, onBack, backLabel, titleId, focusOnMount = false, intro, headingRef, inBar = false }: {
  title: string;
  /** On the phone, keep the title in the top bar from the start, for a page that opens on its own picture. */
  inBar?: boolean;
  intro?: ReactNode;
  /** The heading node, for pages that move focus to it themselves. */
  headingRef?: MutableRefObject<HTMLHeadingElement | null>;
  onBack?: () => void;
  backLabel?: string;
  titleId?: string;
  /** Entry focus: moves focus to the title once, when the head mounts, with preventScroll so the
   *  scroll position is untouched. Mount-only, so rerenders never pull focus back out of an open
   *  sheet's field, and screens that don't pass it keep their current focus behaviour. */
  focusOnMount?: boolean;
}) {
  const t = useT();
  const resolvedBackLabel = backLabel ?? t("Back");
  const titleRef = useCompactHead(title, onBack, resolvedBackLabel, inBar);
  useEffect(() => {
    if (!focusOnMount) return;
    const node = titleRef.current;
    if (!node) return;
    // Never steal focus from a field or dialog that already has it.
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body && active !== node &&
      (node.contains(active) || active.closest("input, textarea, select, dialog, [role='dialog']"))) {
      return;
    }
    node.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- entry focus fires once, on mount
  }, [focusOnMount]);
  return (
    <div className="mo-head" data-in-bar={inBar ? "true" : undefined}>
      <div className="mo-head-line">
        <h1
          ref={(node) => {
            titleRef.current = node;
            if (headingRef) headingRef.current = node;
          }}
          id={titleId}
          className="mo-title mike-page-title"
          data-long={title.length > 13 ? "true" : undefined}
          tabIndex={-1}
        >
          {title}
        </h1>
        {onBack ? (
          <button type="button" className="mo-back" data-testid="mo-back" onClick={onBack}>
            {resolvedBackLabel}
          </button>
        ) : null}
      </div>
      {intro ? <p className="mo-intro">{intro}</p> : null}
    </div>
  );
}

const REVEAL_MS = 300;
const S_CURVE = "cubic-bezier(0.65, 0, 0.35, 1)";

/** Rows that appear or leave with a setting: they open and close on Mike's S-curve instead of popping. */
export function MoReveal({ show, children }: { show: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(show);
  const wasShown = useRef(show);
  const last = useRef(children);
  if (show) last.current = children;
  if (show && !mounted) setMounted(true);

  useLayoutEffect(() => {
    if (wasShown.current === show) return undefined;
    wasShown.current = show;
    const node = ref.current;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (!node || typeof node.animate !== "function" || still) {
      if (!show) setMounted(false);
      return undefined;
    }
    const open = { height: `${node.scrollHeight}px`, opacity: 1 };
    const shut = { height: "0px", opacity: 0 };
    const run = node.animate(show ? [shut, open] : [open, shut], { duration: REVEAL_MS, easing: S_CURVE, fill: show ? "none" : "forwards" });
    if (!show) run.onfinish = () => setMounted(false);
    return () => run.cancel();
  }, [show]);

  if (!mounted && !show) return null;
  return (
    <div ref={ref} className="mo-reveal" {...(show ? {} : { inert: "" })}>
      {show ? children : last.current}
    </div>
  );
}

/** A labelled group: Bold 17 label (with an optional quiet note on the right), then its card(s). */
export function MoSection({ label, note, children, testId }: {
  label?: string;
  note?: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  const labelId = useId();
  return (
    <section className="mo-section" aria-labelledby={label ? labelId : undefined} data-testid={testId}>
      {label ? (
        <div className="mo-label-row">
          <h2 id={labelId} className="mo-label">{label}</h2>
          {note ? <p className="mo-label-note">{note}</p> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function MoCard({ children, testId, label }: { children: ReactNode; testId?: string; label?: string }) {
  return (
    <div className="mo-card" data-testid={testId} role={label ? "group" : undefined} aria-label={label}>
      {children}
    </div>
  );
}

export interface MoRowProps {
  title: string;
  detail?: ReactNode;
  value?: ReactNode;
  icon?: IconName;
  /** Shows the trailing arrow (a row that opens something). */
  arrow?: boolean;
  /** Shows a trailing check mark (a chosen option). */
  checked?: boolean;
  tone?: "danger";
  /** Key and value rows (You) use 12 pt vertical padding. */
  keyValue?: boolean;
  notice?: string | null;
  noticeTestId?: string;
  testId?: string;
  id?: string;
  ariaLabel?: string;
  disabled?: boolean;
  onClick?: () => void;
  /** Extra control at the end (a select), for rows that are not buttons. */
  control?: ReactNode;
  /** A small mark before the arrow, such as the "new" dot. */
  badge?: ReactNode;
}

/** The More row (Figma 297:5790 / 297:5803): icon, title and quiet detail, optional value, arrow. */
export function MoRow({
  title, detail, value, icon, arrow, checked, tone, keyValue, notice, noticeTestId, testId, id, ariaLabel, disabled, onClick, control, badge,
}: MoRowProps) {
  const detailId = useId();
  const body = (
    <>
      {icon ? <span className="mo-row-icon" data-icon={icon}><Icon name={icon} size={20} /></span> : null}
      <span className="mo-row-copy">
        <span className="mo-row-title">{title}</span>
        {detail ? <span className="mo-row-detail" id={detailId}>{detail}</span> : null}
        {notice ? (
          <span className="mo-row-notice" data-testid={noticeTestId}>
            <Icon name="warning" size={16} />
            {notice}
          </span>
        ) : null}
      </span>
      {value != null && value !== "" ? <span className="mo-row-value">{value}</span> : null}
      {control ? <span className="mo-row-control">{control}</span> : null}
      {checked ? <span className="mo-row-check" aria-hidden="true"><Icon name="check" size={20} /></span> : null}
      {badge}
      {arrow ? <span className="mo-row-arrow" aria-hidden="true"><Icon name="arrow" size={20} /></span> : null}
    </>
  );
  if (!onClick) {
    return (
      <div className="mo-row" id={id} data-testid={testId} data-tone={tone} data-kv={keyValue ? "true" : undefined}>
        {body}
      </div>
    );
  }
  return (
    <button
      type="button"
      id={id}
      className="mo-row"
      data-testid={testId}
      data-tone={tone}
      data-kv={keyValue ? "true" : undefined}
      aria-label={ariaLabel}
      aria-describedby={detail && !ariaLabel ? detailId : undefined}
      aria-pressed={checked === undefined ? undefined : checked}
      disabled={disabled}
      onClick={onClick}
    >
      {body}
    </button>
  );
}

/** A row with the 46 x 28 toggle: green with a white knob in light, lime with a dark knob in dark. */
export function MoToggleRow({ title, detail, icon, on, onToggle, testId, disabled }: {
  title: string;
  detail?: ReactNode;
  icon?: IconName;
  on: boolean;
  onToggle: () => void;
  testId?: string;
  disabled?: boolean;
}) {
  const detailId = useId();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className="mo-row"
      data-testid={testId}
      data-toggle={detail ? undefined : "true"}
      aria-describedby={detail ? detailId : undefined}
      disabled={disabled}
      onClick={onToggle}
    >
      {icon ? <span className="mo-row-icon" data-icon={icon}><Icon name={icon} size={20} /></span> : null}
      <span className="mo-row-copy">
        <span className="mo-row-title">{title}</span>
        {detail ? <span className="mo-row-detail" id={detailId}>{detail}</span> : null}
      </span>
      <span className="mo-toggle" data-on={on ? "true" : "false"} aria-hidden="true" />
    </button>
  );
}

/** One choice from a few, side by side. The filled pill slides to the choice on the S-curve. */
export function MoSegmented<T extends string>({ label, options, value, onChange, small }: {
  label: string;
  options: ReadonlyArray<{ value: T; title: string }>;
  value: T | null;
  onChange: (next: T) => void;
  small?: boolean;
}) {
  const index = options.findIndex((option) => option.value === value);
  const move = (event: KeyboardEvent<HTMLButtonElement>, from: number) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = (from + step + options.length) % options.length;
    (event.currentTarget.parentElement?.querySelectorAll<HTMLElement>("[role='radio']")[next])?.focus();
    onChange(options[next].value);
  };
  return (
    <div
      className="mo-seg"
      role="radiogroup"
      aria-label={label}
      data-small={small ? "true" : undefined}
      style={{ "--mo-seg-n": options.length, "--mo-seg-i": Math.max(index, 0) } as CSSProperties}
    >
      <span className="mo-seg-pill" data-on={index >= 0 ? "true" : undefined} aria-hidden="true" />
      {options.map((option, i) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          tabIndex={i === Math.max(index, 0) ? 0 : -1}
          className="mo-seg-tab"
          onClick={() => onChange(option.value)}
          onKeyDown={(event) => move(event, i)}
        >
          {option.title}
        </button>
      ))}
    </div>
  );
}

/** Initial in a lime circle; a 2 pt gold outline means Premium. */
export function MoAvatar({ name, size, premium }: { name?: string | null; size: number; premium?: boolean }) {
  const initial = (name ?? "").trim().charAt(0).toUpperCase();
  return (
    <span
      className="mo-avatar"
      aria-hidden="true"
      data-premium={premium ? "true" : undefined}
      data-testid="mo-avatar"
      style={premium
        ? { width: size + 4, height: size + 4, margin: -2, fontSize: Math.round(size * 0.42) }
        : { width: size, height: size, fontSize: Math.round(size * 0.42) }}
    >
      {initial || <Icon name="user" size={size >= 56 ? 24 : 20} />}
    </span>
  );
}
