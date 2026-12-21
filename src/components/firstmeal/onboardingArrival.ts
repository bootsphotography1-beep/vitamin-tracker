/** Only the outgoing step is a snapshot. Move the actual incoming controls:
 * WKWebView can otherwise paint a live food icon behind its moving picture.
 * All geometry is read before animation starts, never once per frame. */
const foods = ["avocado", "banana", "egg", "berries-red"] as const;
const ease = "cubic-bezier(.2,.78,.2,1)";

export function anchors(host: HTMLElement, lift: boolean) {
  const result = new Map<string, { node: HTMLElement; rect: DOMRect; width: number; angle: number }>();
  const add = (name: string, selector: string) => {
    const node = host.querySelector<HTMLElement>(selector);
    if (!node) return;
    const rect = node.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const transform = getComputedStyle(node).transform;
    const matrix = new DOMMatrix(transform === "none" ? undefined : transform);
    const angle = Math.atan2(matrix.b, matrix.a);
    result.set(name, { node, rect, angle, width: node.offsetWidth });
  };
  add("ring", "[data-onb-ring], .mike-score-stage");
  add("progress", "[data-onb-header] .onb-progress");
  add("cta", "[data-onb-cta]");
  add("meal", ".food-v3-meal-chip");
  add("search", ".fm-search-pill, .search-field");
  add("item", "[data-onb-item]");
  if (lift) {
    for (const icon of foods) {
      add(icon, `.ob-insp-food[data-food-icon="${icon}"], .fm-starters [data-food-icon="${icon}"] img`);
    }
  }
  return result;
}

export function animateArrival(
  before: ReturnType<typeof anchors>, host: HTMLElement, back: boolean, lift: boolean,
) {
  const after = anchors(host, lift);
  const shared = new Set<HTMLElement>();
  const scaleTime = back ? .85 : 1;
  const animations: Animation[] = [];
  function play(node: HTMLElement, name: string, frames: Keyframe[], duration: number, delay = 0, easing = ease) {
    animations.push(node.animate(frames, {
      id: `onb-${name}`, duration: duration * scaleTime, delay: delay * scaleTime, easing, fill: "backwards",
    }));
  }
  for (const [name, end] of after) {
    const start = before.get(name);
    if (!start) continue;
    const a = start.rect, b = end.rect;
    const dx = a.left - b.left + (a.width - b.width) / 2;
    const dy = a.top - b.top + (a.height - b.height) / 2;
    // A new action across the screen should appear with its own content.
    if (name === "cta" && Math.abs(dy) > 110) continue;
    shared.add(end.node);
    const food = foods.findIndex(icon => icon === name);
    if (food !== -1) {
      const ratio = start.width / end.width;
      const pose = (x: number, y: number, size: number, angle: number) =>
        `translate3d(${x}px,${y}px,0) scale(${size}) rotate(${angle}rad)`;
      // Different arcs keep the banana and berries apart as they swap sides.
      const mid = pose(dx * .51, dy * .51 + [-20, -68, 20, 35][food],
        (ratio + 1) / 2, (start.angle + end.angle) / 2);
      play(end.node, name, [
        { transform: pose(dx, dy, ratio, start.angle) },
        { transform: mid, offset: .49 },
        { transform: pose(0, 0, 1, end.angle) },
      ], 590, food * 16, "cubic-bezier(.34,.04,.18,1)");
      if (!back && end.node.parentElement) {
        play(end.node.parentElement, "tile", [
          { backgroundColor: "transparent" },
          { backgroundColor: getComputedStyle(end.node.parentElement).backgroundColor },
        ], 220, 305 + food * 16);
      }
      continue;
    }
    if (name === "ring" || name === "cta") document.documentElement.setAttribute(`data-onb-move-${name}`, "");
    if (Math.abs(dx) + Math.abs(dy) + Math.abs(a.width - b.width) < 1) continue;
    play(end.node, name, [
      { transform: `translate3d(${dx}px,${dy}px,0) scale(${a.width / b.width},${a.height / b.height})` },
      { transform: "none" },
    ], name === "ring" ? 510 : 390, name === "ring" ? 45 : 0);
  }

  // Fade in sibling groups, never a parent of a travelling object. This
  // keeps the header pinned, and a ring in flight at full opacity.
  const rising = host.matches(".phone-shell") || host.querySelector(".fm-result-ring");
  const from = lift ? `translateY(${back ? -15 : 20}dvh)`
    : rising ? "translateY(26px)" : `translateX(${back ? -40 : 48}px)`;
  const reveal = (node: HTMLElement) => {
    if (shared.has(node)) return;
    if (Array.from(shared).some(item => node.contains(item))) {
      for (const child of node.children) if (child instanceof HTMLElement) reveal(child);
      return;
    }
    if (node.matches(".fm-starter-label, .ms-sr-only, [hidden]")) return;
    play(node, "enter", [{ opacity: 0, transform: from }, { opacity: 1, transform: "none" }],
      lift ? 480 : 330, lift ? 196 : 115);
  };
  reveal(host);
  return () => animations.forEach(animation => animation.cancel());
}
