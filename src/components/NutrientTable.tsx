import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { NutrientId } from "../data/nutrients";
import type { NutrientTotal } from "../lib/nutrition";
import type { NutritionProfile } from "../lib/nutrientReference";
import { useT } from "../i18n";
import { haptic } from "../lib/haptics";
import { useReducedMotion } from "./motion/useReducedMotion";
import { buildProgressRow, type NutrientProgressRow } from "./nutrientProgressModel";
import { OrbitRing } from "./orbit/OrbitRing";
import { buildReferenceRow, TABLE_SECTIONS } from "./reference/referenceState";
import { Icon } from "./ui/Icon";
import "../styles/micro-rings.css";

export interface NutrientTableProps {
  totals: Record<NutrientId, NutrientTotal>;
  profile: NutritionProfile;
  /** Opens the nutrient's education and logged food contributions. */
  onOpen: (nutrientId: NutrientId) => void;
}

/** The narrowest a ring's column may get, in px. */
const MIN_COLUMN = 80;
/** How long a detail takes to unfold (micro-rings.css). */
const UNFOLD_MS = 360;

const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);

/** Four across on a phone, three at 320 px, more where there is room. */
export function microColumns(width: number): number {
  if (!(width > 0)) return 4;
  return Math.min(6, Math.max(2, Math.floor(width / MIN_COLUMN)));
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}

/** The Micros grid: every nutrient as one of the food detail's small target rings (OrbitDetail), with its share of the
 *  target inside.
 *
 *  Fiber keeps its own row and the 29 micronutrients follow in their sections. A ring is a real button: it unfolds the
 *  exact amounts under its row, and the link in there opens the nutrient's own page. The screen restores its scroll and
 *  focus to the ring when the person comes back. */
export function NutrientTable({ totals, profile, onOpen }: NutrientTableProps) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const [columns, setColumns] = useState(4);
  const [openId, setOpenId] = useState<NutrientId | null>(null);
  /** The rings draw themselves from empty once, on arrival. */
  const [filled, setFilled] = useState(reduced);
  const stopFollowing = useRef<() => void>(() => undefined);

  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return;
    const measure = () => setColumns(microColumns(node.clientWidth));
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    // The empty rings must be painted once, or there is nothing to animate from.
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => setFilled(true)); });
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => () => stopFollowing.current(), []);

  const toggle = useCallback((id: NutrientId, tile: HTMLElement) => {
    haptic("selection");
    stopFollowing.current();
    const opening = openId !== id;
    setOpenId(opening ? id : null);
    if (opening) stopFollowing.current = keepInView(tile, reduced);
  }, [openId, reduced]);

  const fiber = buildProgressRow("fiber", totals.fiber, profile);
  const sections = TABLE_SECTIONS.map((section) => ({
    ...section,
    rows: section.nutrients.map((id) => buildProgressRow(id, totals[id], profile)),
  }));

  let line = 0;
  const renderLine = (rows: NutrientProgressRow[], wide = false) => (
    <RingLine
      key={rows[0]!.id}
      rows={rows}
      wide={wide}
      columns={wide ? 1 : columns}
      order={line++}
      filled={filled}
      openId={openId}
      totals={totals}
      profile={profile}
      onToggle={toggle}
      onOpen={onOpen}
    />
  );

  return (
    <div ref={root} className="micro-rings" data-testid="nutrient-table">
      {renderLine([fiber], true)}
      {sections.map((section) => (
        <section key={section.id} className="micro-section" aria-label={t(section.label)}>
          <div className="micro-section-head">
            <h2>{t(section.label)}</h2>
            {section.rows.some((row) => row.partial) ? <PartialNote /> : null}
          </div>
          {chunk(section.rows, columns).map((rows) => renderLine(rows))}
        </section>
      ))}
    </div>
  );
}

/** One line of rings, and under it the detail of whichever ring is open. */
function RingLine({ rows, wide, columns, order, filled, openId, totals, profile, onToggle, onOpen }: {
  rows: NutrientProgressRow[];
  wide: boolean;
  columns: number;
  order: number;
  filled: boolean;
  openId: NutrientId | null;
  totals: Record<NutrientId, NutrientTotal>;
  profile: NutritionProfile;
  onToggle: (id: NutrientId, tile: HTMLElement) => void;
  onOpen: (id: NutrientId) => void;
}) {
  const prefix = useId();
  return (
    <div className="micro-line" style={{ "--micro-line": Math.min(order, 8) } as CSSProperties}>
      <div className={wide ? "micro-line-wide" : "micro-line-grid"} style={{ "--micro-columns": columns } as CSSProperties}>
        {rows.map((row) => (
          <RingTile key={row.id} row={row} filled={filled} open={openId === row.id} detailId={`${prefix}${row.id}`} onToggle={onToggle} />
        ))}
      </div>
      {rows.map((row, index) => (
        <div key={row.id} id={`${prefix}${row.id}`} className="micro-unfold" data-open={openId === row.id} data-detail={row.id}>
          <div>
            <RingDetail
              row={row}
              total={totals[row.id]}
              profile={profile}
              noteId={`${prefix}${row.id}-note`}
              pointer={wide ? "27px" : `${((index + 0.5) / columns) * 100}%`}
              onOpen={onOpen}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

const ringColor = (row: NutrientProgressRow) =>
  row.status === "sodium-above" ? "var(--mike-validation)" : row.status === "sodium-below" ? "var(--orb-now)" : "var(--orb-micro)";

/** "Below · 68%", or "Below · 68% DV" against the general label values. */
function useStatusText(row: NutrientProgressRow): string {
  const t = useT();
  return row.kind === "DV" && row.percent !== null ? t("{status} DV", { status: row.statusText }) : row.statusText;
}

function RingTile({ row, filled, open, detailId, onToggle }: {
  row: NutrientProgressRow;
  filled: boolean;
  open: boolean;
  detailId: string;
  onToggle: (id: NutrientId, tile: HTMLElement) => void;
}) {
  const t = useT();
  const status = useStatusText(row);
  const kind = row.kind && row.kind !== "DV" ? row.kind : null;
  const amount = row.status === "no-data" && row.targetText != null ? row.targetText : row.amountText;
  const [logged, target] = row.tileText.split("/");
  return (
    <button
      type="button"
      className="micro-tile"
      data-nutrient={row.id}
      data-status={row.status}
      aria-expanded={open}
      aria-controls={detailId}
      aria-describedby={row.partial ? `${detailId}-note` : undefined}
      onClick={(event) => onToggle(row.id, event.currentTarget)}
    >
      <span className="micro-ring" data-full={row.fill >= 1}>
        <OrbitRing dither size={54} rings={[{ width: 3.5, track: true, arcs: [{ key: "fill", from: 0, length: filled ? row.fill : 0, color: ringColor(row) }] }]}>
          <span className="micro-percent">{row.ringText}</span>
        </OrbitRing>
        {row.partial ? <i className="micro-partial-dot" /> : null}
      </span>
      <span className="sr-only">
        {kind
          ? t("{label}: {amount} {kind}. {status}", { label: row.label, amount, kind, status })
          : t("{label}: {amount}. {status}", { label: row.label, amount, status })}
      </span>
      <span className="micro-text" aria-hidden="true">
        <span className="micro-name">{row.label}</span>
        {/* A long pair breaks after the slash, never inside a number. */}
        <span className="micro-amount">
          {target == null ? <span>{logged}</span> : <><span>{logged}/</span><wbr /><span>{target}</span></>}
        </span>
      </span>
    </button>
  );
}

function RingDetail({ row, total, profile, noteId, pointer, onOpen }: {
  row: NutrientProgressRow;
  total: NutrientTotal;
  profile: NutritionProfile;
  noteId: string;
  pointer: string;
  onOpen: (id: NutrientId) => void;
}) {
  const t = useT();
  const status = useStatusText(row);
  const reference = buildReferenceRow(row.id, total.sum, total.complete, profile);
  return (
    <div className="micro-detail" style={{ "--micro-pointer": pointer } as CSSProperties}>
      <p className="micro-detail-head"><b>{row.label}</b><span data-status={row.status}>{status}</span></p>
      <dl>
        <div><dt>{t("Logged amount")}</dt><dd>{reference.amountText}</dd></div>
        <div>
          <dt>{reference.kind === "DV" ? t("Daily Value (DV)") : reference.kind ? t("Daily target ({kind})", { kind: reference.kind }) : t("Daily target")}</dt>
          <dd>{reference.referenceText}</dd>
        </div>
      </dl>
      {row.partial ? <PartialNote id={noteId} /> : null}
      <button type="button" className="micro-detail-link" onClick={() => onOpen(row.id)}>
        {t("See foods and history")}<Icon name="chevronRight" size={16} />
      </button>
    </div>
  );
}

/** What the dot on a ring means: some of the logged foods report no value, so the amount is at least this much. */
function PartialNote({ id }: { id?: string }) {
  const t = useT();
  return <p id={id} className="micro-partial-note"><i className="micro-partial-dot" aria-hidden="true" />{t("Partial food data")}</p>;
}

/** While details fold and unfold, the tapped ring stays where the finger left it; it only glides up when its detail would
 *  end below the screen. Returns a stop function; touching the page stops it too. */
function keepInView(tile: HTMLElement, reduced: boolean): () => void {
  const scroller = tile.closest<HTMLElement>(".chart-detail-body");
  const line = tile.closest<HTMLElement>(".micro-line");
  const inner = line?.querySelector<HTMLElement>(`[data-detail="${tile.dataset.nutrient}"] > div`);
  if (!scroller || !inner) return () => undefined;
  const view = scroller.getBoundingClientRect();
  const from = tile.getBoundingClientRect();
  const overflow = from.bottom + inner.scrollHeight + 16 - view.bottom;
  const lift = Math.max(0, Math.min(overflow, from.top - view.top - 8));

  let frame = 0;
  let start = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const type of ["pointerdown", "wheel"]) scroller.removeEventListener(type, stop);
  };
  const step = (now: number) => {
    start ||= now;
    const x = reduced ? 1 : Math.min(1, (now - start) / UNFOLD_MS);
    scroller.scrollTop += tile.getBoundingClientRect().top - (from.top - lift * ease(x));
    // Two frames past the end, so the last one sees the finished layout.
    if (now - start < (reduced ? 0 : UNFOLD_MS) + 34) frame = requestAnimationFrame(step);
    else stop();
  };
  for (const type of ["pointerdown", "wheel"]) scroller.addEventListener(type, stop, { passive: true });
  frame = requestAnimationFrame(step);
  return stop;
}
