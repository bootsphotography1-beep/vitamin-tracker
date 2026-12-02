#!/usr/bin/env node
/**
 * Bloom — app icon rasterizer (Stage 1).
 *
 * Rasterizes the EXISTING, UNCHANGED icon source at <repo>/assets/icon.svg into a
 * 1024x1024 PNG and installs it as the Xcode asset-catalog app icon.
 * This is a derivative of the exact existing icon: no colour, shape, text or
 * identity is redesigned here. The SVG is used verbatim as the rendering input.
 *
 * Flattening note: iOS rejects app icons that contain an alpha channel, and the
 * source SVG's rounded rectangle leaves transparent corners. The raster is
 * therefore flattened onto the icon's OWN fill colour (read from the SVG's first
 * `fill="#rrggbb"`), so the canvas is a full opaque square of exactly the icon's
 * colour. On device this is visually identical to the SVG, because iOS masks the
 * icon shape itself.
 *
 * Rendering engine: the repo's already-installed Playwright Chromium (resolved
 * from the repository root's node_modules). Nothing is installed globally and
 * no root dependency is modified.
 *
 * Usage: node native/scripts/rasterize-icon.mjs [--dry-run]
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const NATIVE_DIR = resolve(HERE, "..");
const REPO_ROOT = resolve(NATIVE_DIR, "..");

const SOURCE_SVG = resolve(REPO_ROOT, "assets", "icon.svg");
const OUT_PNG = resolve(NATIVE_DIR, "assets", "icon-1024.png");
const APPICON_DIR = resolve(NATIVE_DIR, "ios", "App", "App", "Assets.xcassets", "AppIcon.appiconset");
const APPICON_PNG = resolve(APPICON_DIR, "AppIcon-512@2x.png");

const SIZE = 1024;
const dryRun = process.argv.includes("--dry-run");

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

/** Resolve Playwright from the repository root (never installs anything). */
async function loadPlaywright() {
  const candidates = [
    resolve(REPO_ROOT, "node_modules", "playwright", "index.js"),
    resolve(REPO_ROOT, "node_modules", "playwright-core", "index.js"),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return (await import(pathToFileURL(c).href)).default;
  }
  throw new Error(
    "Playwright not found in the repository root node_modules. Bloom's root package.json already " +
      "dev-depends on @playwright/test (which brings playwright + a local Chromium). " +
      "Install the root dependencies (npm ci) and re-run; do not install Playwright globally.",
  );
}

async function main() {
  if (!existsSync(SOURCE_SVG)) throw new Error(`Icon source not found: ${SOURCE_SVG}`);
  const svgBytes = readFileSync(SOURCE_SVG);
  const sourceHash = sha256(svgBytes);
  const svgText = svgBytes.toString("utf8");

  // Flatten onto the icon's own fill colour (first fill="#rrggbb" in the SVG).
  const fillMatch = svgText.match(/fill="#([0-9a-fA-F]{6})"/);
  if (!fillMatch) throw new Error(`Could not read an icon fill colour from ${SOURCE_SVG}`);
  const background = `#${fillMatch[1]}`;

  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: SIZE, height: SIZE },
      deviceScaleFactor: 1,
    });
    const dataUrl = `data:image/svg+xml;base64,${svgBytes.toString("base64")}`;
    await page.setContent(
      `<!doctype html><html><head><meta charset="utf-8"><style>
         html,body{margin:0;padding:0;background:${background}}
         img{display:block;width:${SIZE}px;height:${SIZE}px}
       </style></head><body><img id="icon" src="${dataUrl}" width="${SIZE}" height="${SIZE}" /></body></html>`,
      { waitUntil: "load" },
    );
    // Wait for the SVG (with its text node) to have painted.
    await page.waitForFunction(() => {
      const img = document.getElementById("icon");
      return img && img.complete && img.naturalWidth > 0;
    });
    // Opaque PNG: no omitBackground, so the canvas is a solid square.
    const png = await page.screenshot({ type: "png" });
    const pngHash = sha256(png);

    if (!dryRun) {
      mkdirSync(resolve(NATIVE_DIR, "assets"), { recursive: true });
      writeFileSync(OUT_PNG, png);
      if (existsSync(APPICON_DIR)) {
        copyFileSync(OUT_PNG, APPICON_PNG);
      }
    }

    const report = {
      source: SOURCE_SVG,
      sourceSha256: sourceHash,
      sourceBytes: svgBytes.length,
      flattenedOnto: background,
      output: OUT_PNG,
      outputSha256: pngHash,
      outputBytes: png.length,
      outputPixels: `${SIZE}x${SIZE}`,
      outputAlpha: "none (opaque, as iOS requires for app icons)",
      installedIntoAppIconSet: existsSync(APPICON_DIR) ? APPICON_PNG : null,
      dryRun,
    };
    console.log(JSON.stringify(report, null, 2));

    if (!dryRun) {
      mkdirSync(resolve(NATIVE_DIR, "artifacts"), { recursive: true });
      writeFileSync(
        resolve(NATIVE_DIR, "artifacts", "icon-rasterization.json"),
        JSON.stringify({ ...report, generatedAt: new Date().toISOString() }, null, 2),
      );
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(`icon rasterization failed: ${err.message}`);
  process.exit(1);
});
