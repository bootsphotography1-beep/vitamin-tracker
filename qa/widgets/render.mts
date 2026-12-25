/** Draws Mike's real widget code (native/ios/App/MikeWidgets) with sample data, and checks it. Needs WSL with Swift (see build.sh) and Chrome.
 *    npx vite-node qa/widgets/render.mts <out folder> [--kinds MikeToday,MikeWeek] [--states usual,past] [--png]
 *  Writes sheet.png (every widget and state side by side), results.json, and with --png one picture per widget at 3x. */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { chromium } from "@playwright/test";

export interface Drawing { state: string; kind: string; order: number; name: string; about: string; family: string; choice: string; look: "light" | "dark" | "tinted"; width: number; height: number; svg: string; url: string; links: string[]; problems: string[]; spoken: string[]; words: string[]; smallest: number }
const args = process.argv.slice(2), option = (n: string) => { const i = args.indexOf(n); return i < 0 ? "" : args[i + 1] ?? ""; };
const out = resolve(args[0]!), repo = process.cwd(), wsl = (p: string) => p.replaceAll("\\", "/").replace(/^([A-Z]):/i, (_, d) => `/mnt/${d.toLowerCase()}`);
mkdirSync(out, { recursive: true });
// The states take ten seconds to work out, so they are kept for the day unless the builders changed.
const kept = `${tmpdir()}/mike-widget-states-${new Date().toDateString().replaceAll(" ", "-")}.json`, time = (p: string) => statSync(p, { throwIfNoEntry: false })?.mtimeMs ?? 0;
if (time(kept) < Math.max(...["qa/widgets/states.mts", "src/lib/todayWidgetSnapshot.ts", "src/lib/trainingWidgetSnapshot.ts", "src/lib/eatenRing.ts"].map(time))) {
  mkdirSync(dirname(kept), { recursive: true });
  execFileSync(process.execPath, ["node_modules/vite-node/vite-node.mjs", "qa/widgets/states.mts", kept], { stdio: ["ignore", "ignore", "inherit"] });
}
copyFileSync(kept, `${out}/states.json`);
if (option("--states")) writeFileSync(`${out}/states.json`, JSON.stringify(JSON.parse(readFileSync(`${out}/states.json`, "utf8")).filter((s: { id: string }) => option("--states").split(",").includes(s.id))));
const script = `sed 's/\\r$//' '${wsl(repo)}/qa/widgets/build.sh' > /tmp/mike-widgets-$$.sh; bash /tmp/mike-widgets-$$.sh '${wsl(repo)}' '${wsl(out)}/states.json' '${wsl(out)}/results.json' '${option("--kinds")}'; r=$?; rm -f /tmp/mike-widgets-$$.sh; exit $r`;
try { process.stdout.write(execFileSync("wsl", ["-d", "Ubuntu", "--", "bash", "-c", script], { maxBuffer: 1 << 28 })); }
catch (e) { console.error(String((e as { stdout: Buffer }).stdout)); process.exit(1); }

const drawings: Drawing[] = JSON.parse(readFileSync(`${out}/results.json`, "utf8")), abouts = new Map((JSON.parse(readFileSync(`${out}/states.json`, "utf8")) as { id: string; about: string }[]).map(s => [s.id, s.about]));
const face = [400, 500, 600, 700].map(w => `@font-face{font-family:Inter;font-weight:${w};src:url(data:font/woff2;base64,${readFileSync(`node_modules/@fontsource/inter/files/inter-latin-${w}-normal.woff2`).toString("base64")})}`).join("");
let n = 0;
const picture = (d: Drawing, k = 1) => { const id = `w${n++}_`; return `<svg xmlns="http://www.w3.org/2000/svg" width="${d.width * k}" height="${d.height * k}" viewBox="0 0 ${d.width} ${d.height}" style="border-radius:${24 * k}px;display:block">${d.svg.replace(/(id="|url\(#|href="#)/g, `$1${id}`)}</svg>`; };
const wall = { light: "#D5DCE3", dark: "#1B2026", tinted: "#2C3A4B" };
const face2 = `${face}.t{font-feature-settings:"tnum"}`;
const css = `${face2}*{box-sizing:border-box}body{margin:0;font:500 13px Inter;background:#fff;color:#111}h1{font-size:24px;margin:24px 24px 4px}h2{font-size:17px;margin:24px 24px 4px}p{margin:0 24px 12px;color:#555}
.r{display:flex;flex-wrap:wrap;gap:16px;padding:0 24px 12px}.b{padding:16px;border-radius:20px}.b small{display:block;width:0;min-width:100%;margin-top:8px;font-size:11px}.dark,.tinted{color:#fff}`;
const kinds = [...new Set(drawings.sort((a, b) => a.order - b.order).map(d => d.kind))];
const html = `<!doctype html><meta charset=utf-8><style>${css}</style><h1>Mike widgets, drawn from the real widget code</h1><p>SAMPLE DATA. Drawn with a stand-in for SwiftUI and the Inter font; an iPhone uses SF Pro.</p>` + kinds.map(k => { const mine = drawings.filter(d => d.kind === k);
  return `<h2>${mine[0]!.name} <span style="color:#777">(${k})</span></h2>` + [...new Set(mine.map(d => `${d.family}|${d.choice}`))].flatMap(fc => (["light", "dark", "tinted"] as const).map(look => `<div class=r>${mine.filter(d => `${d.family}|${d.choice}` === fc && d.look === look && (look !== "tinted" || d.state === "usual" || d.state === "past"))
    .map(d => `<div class="b ${look}" style="background:${wall[look]}">${picture(d)}<small>${d.state}: ${abouts.get(d.state) ?? ""} ${d.choice}</small></div>`).join("")}</div>`)).join(""); }).join("");
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1900, height: 900 }, deviceScaleFactor: 1 });
for (const k of kinds.length > 1 ? ["", ...kinds] : [""]) {
  if (!k) { await page.setContent(html); await page.evaluate(() => document.fonts.ready); if (kinds.length === 1 || args.includes("--sheet")) await page.screenshot({ path: `${out}/sheet.png`, fullPage: true }); continue; }
  await page.evaluate(name => { let on = false; for (const e of document.body.children as Iterable<HTMLElement> & HTMLCollection) { if (e.tagName === "H2") on = e.textContent!.includes(`(${name})`); e.style.display = on ? "" : "none"; } }, k);
  await page.screenshot({ path: `${out}/${k}.png`, fullPage: true });
}
if (args.includes("--png")) {
  const one = await browser.newPage({ viewport: { width: 338, height: 354 }, deviceScaleFactor: 3 });
  await one.setContent(`<style>${face2}body{margin:0;background:transparent;font:500 13px Inter}i{font:500 9px Inter}b{font:700 9px Inter}</style><i>a</i><b>b</b><div id=w></div>`); await one.evaluate(() => document.fonts.ready);
  await one.evaluate(() => document.querySelectorAll("i,b").forEach(e => e.remove()));
  for (const d of drawings) {
    await one.evaluate(svg => { document.getElementById("w")!.innerHTML = svg; }, picture(d));
    await one.screenshot({ path: `${out}/${[d.kind, d.family.replace("system", "").toLowerCase(), d.choice, d.state, d.look].filter(Boolean).join("-")}.png`, omitBackground: true, clip: { x: 0, y: 0, width: d.width, height: d.height } });
  }
}
await browser.close();
const bad = drawings.filter(d => d.problems.length && d.look === "light");
console.log(`${drawings.length} drawings of ${kinds.length} widgets; ${bad.length} light ones with something to look at`);
for (const d of bad) console.log(`- ${d.kind} ${d.family} ${d.choice} ${d.state}: ${[...new Set(d.problems)].join(" | ")}`);
const small = Math.min(...drawings.filter(d => d.smallest > 0).map(d => d.smallest)); console.log(`smallest letters: ${small} pt`);
