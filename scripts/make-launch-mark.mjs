// Renders the iOS launch picture from src/assets/mike-mark.svg: Mike's app-icon mark at rest, exactly as the web cold-start
// splash draws it before the veil lifts (132 pt, centred in a 176 pt transparent square; src/styles/splash-mark.css).
//   LaunchMarkVeil   sRGB pixels, tagged sRGB (SceneDelegate's veil; UIKit colour-manages it like the web view)
//   LaunchMark       the same picture with its pixels converted to Display P3 numbers, untagged (the system
//                    LaunchScreen.storyboard draws image pixels as P3 without colour matching)
// Usage: node scripts/make-launch-mark.mjs   (any OS; Playwright from devDependencies, `--channel=chrome` to use Chrome)
import { chromium } from "playwright";
import { crc32, deflateSync } from "node:zlib";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ASSETS = path.join(ROOT, "native/ios/App/App/Assets.xcassets");
const BOX = 176;
const FIGURE = 132;

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
  return out;
}

function png(size, rgba, tagSrgb) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", head),
    ...(tagSrgb ? [chunk("sRGB", Buffer.from([0]))] : []),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const byte = (v) => Math.max(0, Math.min(255, Math.round(toGamma(v) * 255)));

/** sRGB pixel values rewritten as the Display P3 values of the same colours. */
function toP3(rgba) {
  const out = Buffer.from(rgba);
  for (let i = 0; i < out.length; i += 4) {
    const [r, g, b] = [out[i], out[i + 1], out[i + 2]].map((v) => toLinear(v / 255));
    out[i] = byte(0.8224621 * r + 0.177538 * g);
    out[i + 1] = byte(0.0331941 * r + 0.9668058 * g);
    out[i + 2] = byte(0.0170827 * r + 0.0723974 * g + 0.9105199 * b);
  }
  return out;
}

const channel = process.argv.find((a) => a.startsWith("--channel="))?.split("=")[1];
const browser = await chromium.launch(channel ? { channel } : {});
try {
  const page = await browser.newPage();
  const svg = fs.readFileSync(path.join(ROOT, "src/assets/mike-mark.svg"), "utf8");
  for (const scale of [1, 2, 3]) {
    const size = BOX * scale;
    const pixels = await page.evaluate(async ({ svg, size, inset, figure }) => {
      const img = new Image();
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      await img.decode();
      const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size });
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, inset, inset, figure, figure);
      return Array.from(ctx.getImageData(0, 0, size, size).data);
    }, { svg, size, inset: ((BOX - FIGURE) / 2) * scale, figure: FIGURE * scale });
    const rgba = Buffer.from(pixels);
    const suffix = scale === 1 ? "" : `@${scale}x`;
    fs.writeFileSync(path.join(ASSETS, "LaunchMarkVeil.imageset", `launch-mark-veil${suffix}.png`), png(size, rgba, true));
    fs.writeFileSync(path.join(ASSETS, "LaunchMark.imageset", `launch-mark${suffix}.png`), png(size, toP3(rgba), false));
  }
} finally {
  await browser.close();
}
