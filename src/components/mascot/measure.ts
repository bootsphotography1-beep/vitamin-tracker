import type { Rect } from "./platforms";

/** Interactive things and anything marked, plus every text and number in Today. Read from the live DOM; call on mount, resize, content change and scroll end, never per frame. */
const UNPAINTED = "[data-mascot-layer], .mike-today-pin-bar:not(.is-visible), .sr-only, .ms-sr-only";
const INTERACTIVE = 'button, a, [role="button"], [role="tab"], input, select, textarea, [data-mascot-keepout]';

function rectOf(e: Element): Rect | null {
  const b = e.getBoundingClientRect();
  if (b.width < 1 || b.height < 1) return null;
  return { x: b.x, y: b.y, w: b.width, h: b.height };
}

export function collectKeepouts(root: ParentNode, vw: number, vh: number): Rect[] {
  const out: Rect[] = [];
  root.querySelectorAll(INTERACTIVE).forEach((e) => {
    if (e.closest(UNPAINTED)) return;
    const r = rectOf(e);
    if (r && r.x < vw && r.y < vh && r.x + r.w > 0 && r.y + r.h > 0) out.push(r);
  });
  const walker = document.createTreeWalker(root as Node, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (!node.nodeValue || !node.nodeValue.trim()) continue;
    const parent = node.parentElement;
    if (!parent || parent.closest(`${UNPAINTED}, script, style`) || getComputedStyle(parent).visibility === "hidden") continue;
    range.selectNodeContents(node);
    for (const b of Array.from(range.getClientRects())) {
      if (b.width < 1 || b.height < 1) continue;
      if (b.x < vw && b.y < vh && b.x + b.width > 0 && b.y + b.height > 0) out.push({ x: b.x, y: b.y, w: b.width, h: b.height });
    }
  }
  return out;
}

export function collectCards(root: ParentNode): Rect[] {
  const out: Rect[] = [];
  root.querySelectorAll([
    "[data-mascot-card]", ".mike-week", ".mike-today-hero", ".mike-today-calories",
    ".mike-meal", ".mike-meal-card", ".mike-food-row-wrap",
  ].join(", ")).forEach((e) => {
    const r = rectOf(e);
    if (r) out.push(r);
  });
  return out;
}
