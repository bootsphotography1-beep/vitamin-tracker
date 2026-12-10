// Mike v7 pill app icon ("Capsule, one icon for every buddy"): light, dark and tinted, 1024 x 1024, no transparency.
// macOS only (uses Quick Look to rasterise the SVG). Run: node scripts/make-app-icons.mjs
import { mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { deflateSync, crc32 } from "node:zlib";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const OUT = new URL("../native/ios/App/App/Assets.xcassets/AppIcon.appiconset/", import.meta.url).pathname;
const SIZE = 1024;
const c = { x: 514, y: 536 };
const W = 326; // capsule thickness
const L = 690; // capsule length
const variants = {
  "AppIcon-512@2x.png": { bg: "#FFFFFF", upper: "#E09400", lower: "#000000", spark: "#B8975A", shine: "rgba(255,255,255,0.38)" },
  "AppIcon-Dark.png": { bg: "#000000", upper: "#FFAD1F", lower: "#FFFFFF", spark: "#E8C98A", shine: "rgba(0,0,0,0.12)" },
  "AppIcon-Tinted.png": { bg: "#2C2C2E", upper: "#8E8E93", lower: "#F2F2F7", spark: "#C7C7CC", shine: "rgba(0,0,0,0.10)" },
};

function svg({ bg, upper, lower, spark, shine }) {
  const x0 = c.x - L / 2;
  const y0 = c.y - W / 2;
  const r = W / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
  <rect width="${SIZE}" height="${SIZE}" fill="${bg}"/>
  <defs><clipPath id="cap"><rect x="${x0}" y="${y0}" width="${L}" height="${W}" rx="${r}"/></clipPath></defs>
  <g transform="rotate(-45 ${c.x} ${c.y})">
    <g clip-path="url(#cap)">
      <rect x="${x0}" y="${y0}" width="${L / 2}" height="${W}" fill="${lower}"/>
      <rect x="${c.x}" y="${y0}" width="${L / 2}" height="${W}" fill="${upper}"/>
    </g>
    <line x1="${x0 + 92}" y1="${y0 + 66}" x2="${x0 + 92 + 112}" y2="${y0 + 66}" stroke="${shine}" stroke-width="12" stroke-linecap="round"/>
  </g>
  <g stroke="${spark}" stroke-width="11" stroke-linecap="round">
    <line x1="829" y1="112" x2="829" y2="214"/><line x1="778" y1="163" x2="880" y2="163"/>
  </g>
</svg>`;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

/** A bottom-up 24 or 32-bit BMP to an 8-bit RGB PNG. */
function bmpToRgbPng(bmp) {
  const offset = bmp.readUInt32LE(10);
  const width = bmp.readInt32LE(18);
  const rawHeight = bmp.readInt32LE(22);
  const height = Math.abs(rawHeight);
  const bpp = bmp.readUInt16LE(28);
  const bytes = bpp / 8;
  const stride = Math.ceil((width * bytes) / 4) * 4;
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y += 1) {
    const srcRow = rawHeight > 0 ? height - 1 - y : y;
    const dst = y * (1 + width * 3);
    raw[dst] = 0;
    for (let x = 0; x < width; x += 1) {
      const src = offset + srcRow * stride + x * bytes;
      raw[dst + 1 + x * 3] = bmp[src + 2];
      raw[dst + 2 + x * 3] = bmp[src + 1];
      raw[dst + 3 + x * 3] = bmp[src];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit, truecolour (RGB)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

const work = join(tmpdir(), `mike-icons-${process.pid}`);
mkdirSync(work, { recursive: true });
for (const [name, v] of Object.entries(variants)) {
  const base = name.replace(/[@.]/g, "_");
  const file = join(work, `${base}.svg`);
  writeFileSync(file, svg(v));
  execFileSync("qlmanage", ["-t", "-s", String(SIZE), "-o", work, file], { stdio: "ignore" });
  // App Store icons must be opaque RGB (no alpha channel): re-encode the pixels as an RGB PNG.
  const bmp = join(work, `${base}.bmp`);
  execFileSync("sips", ["-s", "format", "bmp", join(work, `${base}.svg.png`), "--out", bmp], { stdio: "ignore" });
  writeFileSync(join(OUT, name), bmpToRgbPng(readFileSync(bmp)));
  console.log("wrote", name);
}
rmSync(work, { recursive: true, force: true });
