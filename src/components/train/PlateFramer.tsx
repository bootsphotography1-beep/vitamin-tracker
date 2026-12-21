import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { haptic } from "../../lib/haptics";
import { clampView, DEFAULT_VIEW, FRAME_FRACTION, MAX_ZOOM, panView, photoPlacement, zoomView, type FrameView, type Size } from "../../lib/plateFrame";
import { Icon } from "../ui/Icon";
import { useT } from "../../i18n";

const KEY_PAN = 0.06;
const BUTTON_ZOOM = 1.25;

/**
 * Square plate frame for a photo from the library. Four corner brackets mark
 * the square that will be sent, everything outside it is dimmed. Drag to move
 * the photo, pinch, scroll or use the buttons to zoom. The view is kept in
 * photo terms (see src/lib/plateFrame.ts), so the crop matches what is shown.
 * A camera still is already cropped, so it gets only the checking overlay.
 * Render it with key={src}: a new photo starts from the centred frame.
 */
export function PlateFramer({ src, view, onView, framed, status }: {
  src: string;
  view: FrameView;
  onView: (view: FrameView) => void;
  framed?: boolean;
  status: string;
}) {
  const t = useT();
  const disabled = !!status || !!framed;
  const stageRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState(0);
  const [size, setSize] = useState<Size | null>(null);
  const [moving, setMoving] = useState(false);
  const [touched, setTouched] = useState(false);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const latest = useRef(view);
  latest.current = view;
  const hintId = useId();

  useLayoutEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const measure = () => setStage(parseFloat(getComputedStyle(node).width));
    measure();
    if (!window.ResizeObserver) return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!status) return;
    pointers.current.clear();
    setMoving(false);
    // The note field can have scrolled the frame out of sight on short screens.
    stageRef.current?.scrollIntoView({ block: "nearest" });
  }, [status]);

  const update = (next: FrameView) => {
    if (!size) return;
    const fitted = clampView(next, size);
    latest.current = fitted;
    onView(fitted);
  };

  // Wheel zoom needs a non-passive listener to keep the page from scrolling.
  useEffect(() => {
    const node = stageRef.current;
    if (!node || !size || disabled) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = node.getBoundingClientRect();
      setTouched(true);
      update(zoomView(latest.current, Math.exp(-event.deltaY * 0.0015), size, box.width, event.clientX - box.left, event.clientY - box.top));
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  });

  function down(event: PointerEvent<HTMLDivElement>) {
    if (disabled || !size || event.button !== 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    setMoving(true);
    setTouched(true);
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const previous = pointers.current.get(event.pointerId);
    if (disabled || !previous || !size || !stage) return;
    const others = [...pointers.current.entries()].filter(([id]) => id !== event.pointerId).map(([, p]) => p);
    const now = { x: event.clientX, y: event.clientY };
    if (!others.length) {
      update(panView(latest.current, now.x - previous.x, now.y - previous.y, size, stage));
    } else {
      // Pinch: scale by the change in finger spread around the fingers' midpoint, then follow the midpoint.
      const other = others[0];
      const before = Math.hypot(previous.x - other.x, previous.y - other.y);
      const after = Math.hypot(now.x - other.x, now.y - other.y);
      const box = event.currentTarget.getBoundingClientRect();
      const mid = { x: (previous.x + other.x) / 2 - box.left, y: (previous.y + other.y) / 2 - box.top };
      const zoomed = before > 4 ? zoomView(latest.current, after / before, size, stage, mid.x, mid.y) : latest.current;
      update(panView(zoomed, (now.x - previous.x) / 2, (now.y - previous.y) / 2, size, stage));
    }
    pointers.current.set(event.pointerId, now);
  }

  function up(event: PointerEvent<HTMLDivElement>) {
    pointers.current.delete(event.pointerId);
    if (!pointers.current.size) setMoving(false);
  }

  function key(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled || !size || !stage) return;
    const step = stage * KEY_PAN;
    const moves: Record<string, () => FrameView> = {
      ArrowLeft: () => panView(view, step, 0, size, stage),
      ArrowRight: () => panView(view, -step, 0, size, stage),
      ArrowUp: () => panView(view, 0, step, size, stage),
      ArrowDown: () => panView(view, 0, -step, size, stage),
      "+": () => zoomView(view, BUTTON_ZOOM, size, stage),
      "=": () => zoomView(view, BUTTON_ZOOM, size, stage),
      "-": () => zoomView(view, 1 / BUTTON_ZOOM, size, stage),
      "0": () => DEFAULT_VIEW,
    };
    const next = moves[event.key];
    if (!next) return;
    event.preventDefault();
    setTouched(true);
    update(next());
  }

  function zoom(factor: number) {
    if (!size || !stage) return;
    haptic("selection");
    setTouched(true);
    update(zoomView(view, factor, size, stage));
  }

  const place = size && stage ? photoPlacement(view, size, stage) : null;
  const canZoomIn = view.zoom < MAX_ZOOM - 1e-3;
  const canZoomOut = view.zoom > FRAME_FRACTION + 1e-3;
  const arm = Math.min(36, Math.max(24, (framed ? stage - 16 : stage * FRAME_FRACTION) * 0.1));
  const bracket = `M0 ${arm} V15 A15 15 0 0 1 15 0 H${arm}`;
  return <div className="plate-frame" data-checking={!!status || undefined}>
    <div ref={stageRef} className={framed ? "plate-frame-still" : "plate-frame-stage"}
      data-moving={moving || undefined} data-ready={!!place || undefined}
      role={framed ? undefined : "group"} aria-label={framed ? undefined : t("Photo framing")}
      aria-describedby={disabled ? undefined : hintId} tabIndex={disabled ? undefined : 0}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onKeyDown={key}>
      {framed ? <img src={src} alt={t("Selected meal")} draggable={false}/> : <img src={src} alt={t("Selected meal")} draggable={false}
        onLoad={e => setSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
        style={place && size ? { width: size.width, height: size.height, transform: `translate3d(${place.left}px, ${place.top}px, 0) scale(${place.scale})` } : undefined}/>}
      {!framed && <div className="plate-frame-frost" aria-hidden="true"/>}
      <div className="plate-frame-box">
        {["tl", "tr", "br", "bl"].map(corner =>
          <svg key={corner} data-corner={corner} width={arm} height={arm} aria-hidden="true">
            <path className="plate-frame-keyline" d={bracket}/>
            <path d={bracket}/>
            <path className="plate-frame-glow" d={bracket}/>
          </svg>)}
        {!framed && !status && <span className="plate-frame-hint" aria-hidden="true" data-hidden={touched || undefined}>{t("Frame your plate")}</span>}
        <span className="plate-frame-status" role="status">{status && <><Icon name="scan" size={16}/>{status}</>}</span>
      </div>
    </div>
    {!framed && <div className="plate-frame-controls">
      <p id={hintId}>{status ? <><Icon name="lock" size={16}/>{t("Frame locked")}</> : t("Drag or pinch to fit")}</p>
      <div className="plate-frame-zoom">
        <button type="button" aria-label={t("Zoom out")} disabled={disabled || !canZoomOut} onClick={() => zoom(1 / BUTTON_ZOOM)}><Icon name="minus" size={20}/></button>
        <span>{Number(view.zoom.toFixed(2))}×</span>
        <button type="button" aria-label={t("Zoom in")} disabled={disabled || !canZoomIn} onClick={() => zoom(BUTTON_ZOOM)}><Icon name="plus" size={20}/></button>
      </div>
    </div>}
  </div>;
}
