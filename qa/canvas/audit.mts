/** Runs in the page: what a person reads and touches inside every `scope`, measured. Used by cards.mts and trends.mts. */
export const COLORS = { protein: "rgb(93, 187, 63)", carbohydrates: "rgb(76, 125, 240)", totalFat: "rgb(240, 96, 77)" };
export function read({ scope, COLORS }: { scope: string; COLORS: Record<string, string> }) {
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!, boxes = [...document.querySelectorAll(scope)];
  const rgba = (color: string) => { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = "#000"; canvas.fillStyle = color; canvas.fillRect(0, 0, 1, 1); const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data; return [r!, g!, b!, a! / 255]; };
  const over = (top: number[], under: number[]) => [0, 1, 2].map(i => top[i]! * top[3]! + under[i]! * (1 - top[3]!));
  const light = (c: number[]) => { const [r, g, b] = c.map(x => { const s = x / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4; }); return .2126 * r! + .7152 * g! + .0722 * b!; };
  const ratio = (a: number[], b: number[]) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x! + .05) / (y! + .05); };
  const behind = (el: Element | null): number[] => { const stack: number[][] = []; for (let e = el; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3]! > 0) stack.push(c); if (c[3]! > .99) break; } let base = [255, 255, 255]; for (const c of stack.reverse()) base = over(c, base); return base; };
  const text = boxes.flatMap(box => { const r = box.getBoundingClientRect();
    return [...box.querySelectorAll("*")].filter(e => !e.closest(".cv-said, .ms-sr-only") && e.getClientRects().length && getComputedStyle(e).visibility !== "hidden" && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent!.trim()))
      .map(e => { const s = getComputedStyle(e), bg = behind(e), q = e.getBoundingClientRect(); return { say: e.textContent!.trim().slice(0, 30), size: parseFloat(s.fontSize), ratio: ratio(over(rgba(s.color), bg), bg), out: q.right > r.right + .5 || q.left < r.left - .5, cut: e.scrollWidth > e.clientWidth + 1 && s.overflow === "hidden" }; }); });
  const targets = boxes.flatMap(box => [...box.querySelectorAll("button, [role=slider]")]).map(e => { const q = e.getBoundingClientRect(), grow = (["::before", "::after"] as const).map(p => { const s = getComputedStyle(e, p); return s.content === "none" ? [0, 0] : [parseFloat(s.width), parseFloat(s.height)]; }); return { say: e.textContent!.slice(0, 24), w: Math.max(q.width, ...grow.map(g => g[0]!)), h: Math.max(q.height, ...grow.map(g => g[1]!)) }; });
  const wrong = boxes.flatMap(box => [...box.querySelectorAll("[data-macro]")]).map(e => { const s = getComputedStyle(e); return [(e as HTMLElement).dataset.macro!, e instanceof SVGElement ? s.stroke : s.backgroundColor]; }).filter(([id, c]) => id! in COLORS && COLORS[id!] !== c);
  return { text, targets, wrong, height: Math.round(boxes[0]?.getBoundingClientRect().height ?? 0), top: boxes[0]?.getBoundingClientRect().y ?? 0, wide: boxes[0]?.getBoundingClientRect().width ?? 0, bottom: Math.round(boxes.at(-1)?.getBoundingClientRect().bottom ?? 0),
    say: boxes.map(b => (b as HTMLElement).innerText.replace(/\s+/g, " ")).join(" | "), moving: document.getAnimations().filter(a => (a.effect as KeyframeEffect)?.target?.closest(".cv")).length };
}
/** How far anything reaches past its card, or past the screen, in px. */
export function reach(scope: string) {
  return Math.max(...[...document.querySelectorAll(scope)].map(c => { const r = c.getBoundingClientRect(); return Math.max(Math.round(r.right - innerWidth), ...[...c.querySelectorAll("*")].filter(e => !e.closest(".cv-said, svg")).map(e => Math.round(e.getBoundingClientRect().right - r.right)),
    // Ring: how far the words inside reach into the colored line.
    ...[...c.querySelectorAll(".cvg-ring p > *")].flatMap(e => { const o = c.querySelector(".cvg-ring svg")!.getBoundingClientRect(), t = document.createRange(); t.selectNodeContents(e); const q = t.getBoundingClientRect(), x = o.x + o.width / 2, y = o.y + o.height / 2, mid = (q.top + q.bottom) / 2; return [q.left, q.right].map(a => Math.ceil(Math.hypot(a - x, mid - y) - o.width / 124 * 50)); })); }));
}
