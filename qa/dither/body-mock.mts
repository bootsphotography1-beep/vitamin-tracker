/** MOCK ONLY. Puts finished stills of the 3D body through the three dither directions. Reads two pictures; no model, animation or
 *  player file is used or changed.
 *
 *    node qa/dither/body-mock.mts <still-dark.png> <still-light.png> <outDir> */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";

const [dark, light, out] = process.argv.slice(2) as [string, string, string];
mkdirSync(out, { recursive: true });
const W = 300, H = 383, BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const bayer8 = (x: number, y: number) => (4 * BAYER4[(y % 4) * 4 + x % 4]! + [0, 2, 3, 1][(y % 8 < 4 ? 0 : 2) + (x % 8 < 4 ? 0 : 1)]! + 0.5) / 64;
const bayer4 = (x: number, y: number) => (BAYER4[(y % 4) * 4 + x % 4]! + 0.5) / 16;
const read = (file: string, w: number, h: number) => execFileSync("ffmpeg", ["-loglevel", "error", "-i", file, "-vf", `scale=${w}:${h}:flags=area`, "-f", "rawvideo", "-pix_fmt", "rgba", "-"], { maxBuffer: 1 << 28 });
const write = (px: Buffer, w: number, h: number, file: string) => execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${w}x${h}`, "-i", "-", "-vf", `scale=${W * 3}:-1:flags=neighbor`, file], { input: px });

const THEMES = { dark: { file: dark, ground: [16, 15, 14], ink: [236, 232, 226], green: [57, 203, 134] }, light: { file: light, ground: [251, 251, 250], ink: [28, 28, 30], green: [13, 118, 69] } };
for (const [theme, c] of Object.entries(THEMES)) for (const [id, cell] of [["a", 1], ["b", 2], ["c", 1]] as const) {
  // C keeps the smooth picture, so it is read at the full 3x.
  const scale = id === "c" ? 3 : 1, w = Math.round(W / cell) * scale, h = Math.round(H / cell) * scale, px = read(c.file, w, h), to = Buffer.alloc(w * h * 4, 255), ground = [px[0]!, px[1]!, px[2]!];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, [r, g, b] = [px[i]!, px[i + 1]!, px[i + 2]!], works = Math.min(1, Math.max(0, (g - Math.max(r, b) - 8) / 70));
    const away = px[i + 3]! < 40 || Math.abs(r - ground[0]!) + Math.abs(g - ground[1]!) + Math.abs(b - ground[2]!) < 14, tone = (0.3 * r + 0.59 * g + 0.11 * b) / 255;
    let colour: number[] = c.ground;
    if (id === "c") {
      const cx = Math.floor(x / 3), cy = Math.floor(y / 3);
      // Grey out the glow and put the working muscle back as cells: solid in the middle, dithered where it ends.
      if (!away) colour = works > bayer4(cx, cy) * 0.9 && works > 0.02 ? c.green.map(v => v * (0.55 + tone * 0.75)) : [tone, tone, tone].map(v => 255 * v * (theme === "dark" ? 0.78 : 1));
    } else if (!away) {
      const t = id === "a" ? bayer8(x, y) : bayer4(x, y), level = theme === "dark" ? (tone - 0.12) * 1.35 : (0.98 - tone) * 1.35;
      if (works > 0.25) { if (Math.max(level, 0.5) > t) colour = c.green; } else if (level > t) colour = c.ink;
    }
    for (let k = 0; k < 3; k++) to[i + k] = Math.min(255, colour[k]!);
  }
  write(to, w, h, `${out}/body-${id}-${theme}.png`);
}
const url = (file: string) => `data:image/png;base64,${readFileSync(resolve(file)).toString("base64")}`;
const board = (theme: "dark" | "light") => `<section data-theme="${theme}">${[["Now", url(THEMES[theme].file)], ["A Fine", url(`${out}/body-a-${theme}.png`)], ["B Steps", url(`${out}/body-b-${theme}.png`)], ["C Edge", url(`${out}/body-c-${theme}.png`)]].map(([name, src]) =>
  `<figure><small>${name}</small><img src="${src}"><b>Barbell squat</b><p><i></i>Working: quads</p></figure>`).join("")}</section>`;
const browser = await chromium.launch({ channel: "chrome" }), page = await browser.newPage({ viewport: { width: 1320, height: 1020 }, deviceScaleFactor: 2 });
await page.setContent(`<style>body{margin:0;font:400 15px/20px Inter,system-ui,sans-serif}section{display:flex;gap:24px;padding:20px 24px 24px;background:#100F0E;color:#ECE8E2}section[data-theme=light]{background:#FBFBFA;color:#1C1C1E}
figure{margin:0;width:300px}img{display:block;width:300px;height:383px;margin:12px 0;image-rendering:pixelated}b{font-size:17px}p{margin:4px 0 0;display:flex;align-items:center;gap:8px}i{width:8px;height:8px;border-radius:4px;background:#39cb86}[data-theme=light] i{background:#0d7645}small{opacity:.65}</style>${board("dark")}${board("light")}`);
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}/board-body-mock.png` });
await browser.close();
