// @ts-nocheck
// Scoring for the voice food log eval (see voice-eval.test.ts). Kept exactly as it was used for the comparison with the cloud parser.
const words = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9%\s]/g, " ").split(/\s+/).filter((w) => w.length > 1 && !["of", "the", "with", "and", "some"].includes(w)).map((w) => w.replace(/ies$/, "y").replace(/([^s])s$/, "$1"));
const near = (a, b) => { if (a === b) return 1; if (a.length > 3 && b.length > 3 && (a.startsWith(b) || b.startsWith(a))) return 0.8; const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); const r = 1 - d[a.length][b.length] / Math.max(a.length, b.length); return r >= 0.6 ? r * 0.8 : 0; };
export function likeness(a, b) { const x = words(a), y = words(b); if (!x.length || !y.length) return 0; const hit = (p, q) => p.reduce((t, w) => t + Math.max(0, ...q.map((v) => near(w, v))), 0) / p.length; return (hit(x, y) + hit(y, x)) / 2; }

function bestPairs(n, m, v) { let row = new Map([[0, { s: 0, p: [] }]]); for (let j = 0; j < m; j++) { const next = new Map(row); for (const [mask, { s, p }] of row) for (let i = 0; i < n; i++) { if (mask & (1 << i)) continue; const k = mask | (1 << i), t = s + v(i, j); if (!next.has(k) || next.get(k).s < t) next.set(k, { s: t, p: [...p, [i, j]] }); } row = next; } const best = [...row.values()].sort((a, b) => b.s - a.s)[0]; const out = Array(n).fill(-1); for (const [i, j] of best.p) out[i] = j; return out; }

/** Pair answers with predictions, both in spoken order. Unpaired answers are missed, unpaired predictions are extra. */
export function align(gold, pred) {
  const n = gold.length, m = pred.length, best = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0));
  const v = (i, j) => 0.05 + Math.max(likeness(gold[i].food, pred[j].query), likeness(gold[i].food, pred[j].spoken) * 0.9, likeness(gold[i].food, pred[j].food) * 0.6);
  if (n && m && n <= 12) return bestPairs(n, m, (i, j) => v(i, j) - 0.04 * Math.abs(i / n - j / m));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], best[i + 1][j + 1] + v(i, j));
  const pairs = Array(n).fill(-1);
  for (let i = 0, j = 0; i < n && j < m;) { if (Math.abs(best[i][j] - best[i + 1][j + 1] - v(i, j)) < 1e-9) pairs[i++] = j++; else if (best[i][j] === best[i + 1][j]) i++; else j++; }
  return pairs;
}

const GRAMS = { oz: 28.35, floz: 29.57, lb: 453.6, g: 1, kg: 1000, ml: 1, l: 1000, cup: 240, tbsp: 15, tsp: 5 };
export function unitOf(raw) {
  const u = String(raw ?? "").toLowerCase().trim();
  if (/^(?:fl\.?\s*oz|floz|fluid ounces?)\b/.test(u)) return "floz";
  if (/^(?:g|grams?)\b/.test(u)) return "g";
  if (/^(?:kg|kilo\w*)\b/.test(u)) return "kg";
  if (/^(?:ml|millilit\w+)\b/.test(u)) return "ml";
  if (/^(?:l|lit(?:er|re)s?)$/.test(u)) return "l";
  if (/^(?:oz|ounces?)\b/.test(u)) return "oz";
  if (/^(?:lbs?|pounds?)\b/.test(u)) return "lb";
  if (/^(?:tbsps?|tablespoons?)\b/.test(u)) return "tbsp";
  if (/^(?:tsps?|teaspoons?)\b/.test(u)) return "tsp";
  if (/^(?:cups?|glass(?:es)?|mugs?)\b/.test(u)) return "cup";
  if (/\bslices?\b/.test(u)) return "slice";
  if (/\bbowls?\b/.test(u)) return "bowl";
  if (/\bhandfuls?\b/.test(u)) return "handful";
  return "count"; // one of it: egg, can, bottle, bar, piece, serving, pie…
}
const inRange = (v, [lo, hi], slack = 0) => v >= lo * (1 - slack) - 1e-9 && v <= hi * (1 + slack) + 1e-9;
export const gramsOk = (gold, pred) => inRange(pred.grams, gold.grams);

/** Is it the amount that was said? The parsed amount and unit are judged, before any serving of the matched food changes them. */
export function amountOk(gold, pred) {
  const want = Array.isArray(gold.amount) ? gold.amount : [gold.amount, gold.amount];
  const q = pred.quantity, gu = unitOf(gold.unit === "floz" ? "fl oz" : gold.unit), pu = unitOf(pred.unit);
  // Nobody said an amount: whatever default was filled in has to weigh something sensible (half to double the answer's range).
  if (!gold.stated) return inRange(pred.grams, [gold.grams[0] / 2, gold.grams[1] * 2]);
  if (GRAMS[gu] && GRAMS[pu]) return inRange(q * GRAMS[pu], want.map((x) => x * GRAMS[gu]), 0.06);
  if (!inRange(q, want, 0.03)) return false;
  return gu === pu || inRange(pred.grams, gold.grams, 0.1); // same number of a differently named thing counts when the weight is right
}

/** `judge(gold food, matched food)` says whether the database food is the food that was meant. */
export function score(lines, run, judge) {
  const t = { lines: 0, gold: 0, extra: 0, split: 0, food: 0, amount: 0, both: 0, grams: 0, lineRight: 0, said: 0, saidRight: 0 }, rows = [];
  for (const l of lines) {
    const pred = (run[l.id]?.items ?? []).map((p) => ({ ...p, ...(p.parsed ?? {}) })), pairs = align(l.items, pred);
    let right = 0; const marks = [];
    l.items.forEach((g, i) => {
      const p = pairs[i] < 0 ? null : pred[pairs[i]];
      const food = !!p && !!p.food && judge(g.food, p.food), amount = !!p && amountOk(g, p), grams = !!p && gramsOk(g, p);
      t.gold++; t.said += g.stated; t.saidRight += g.stated && amount; t.food += food; t.amount += amount; t.both += food && amount; t.grams += grams; right += food && amount;
      marks.push({ gold: g, pred: p, food, amount, grams });
    });
    // A topping that belongs to the dish may also be listed by itself.
    const spare = pred.filter((p, j) => !pairs.includes(j) && !(l.also ?? []).some((a) => likeness(a, p.query) > 0.5));
    const extra = spare.length;
    const split = extra === 0 && marks.every((m) => m.pred && (m.food || likeness(m.gold.food, m.pred.query) > 0.25));
    t.lines++; t.extra += extra; t.split += split; t.lineRight += right === l.items.length && extra === 0;
    rows.push({ id: l.id, say: l.say, split, extra: spare.map((p) => p.query), marks, intent: run[l.id]?.intent });
  }
  const pc = (a, b) => Math.round((a / b) * 1000) / 10;
  return { t, rows, pct: { "item split, by line": pc(t.split, t.lines), "right food, by item": pc(t.food, t.gold), "said amount and unit right, by item": pc(t.saidRight, t.said), "amount right or sensible default, by item": pc(t.amount, t.gold), "final weight in range, by item": pc(t.grams, t.gold), "OVERALL: food and amount right, by item": pc(t.both, t.gold + t.extra), "whole line right": pc(t.lineRight, t.lines) } };
}
