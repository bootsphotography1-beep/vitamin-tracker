// Renders the iOS launch picture: Sprig at rest, exactly as the web cold-start splash draws him before the veil lifts
// (his card art at 132 pt, centred in a 176 pt transparent square; src/styles/splash-sprig.css). Writes both image sets:
//   LaunchRingMarkVeil  sRGB pixels, tagged sRGB (SceneDelegate's veil; UIKit colour-manages it like the web view)
//   LaunchRingMark      the same picture with its pixels converted to Display P3 numbers, untagged (the system
//                       LaunchScreen.storyboard draws image pixels as P3 without colour matching)
// Usage: node scripts/make-launch-sprig.mjs   (macOS: needs sips; Playwright WebKit from devDependencies)
import { webkit } from "playwright";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const ASSETS = path.join(ROOT, "native/ios/App/App/Assets.xcassets");
const BOX = 176;
const FIGURE = 132;
const SRGB = "/System/Library/ColorSync/Profiles/sRGB Profile.icc";
const P3 = "/System/Library/ColorSync/Profiles/Display P3.icc";

/** Drops a PNG's colour tags and metadata (iCCP, cICP, sRGB, gAMA, cHRM, eXIf, iTXt) and keeps its pixel numbers, like the original launch mark. */
function stripColourTags(file) {
  const png = fs.readFileSync(file);
  const out = [png.subarray(0, 8)];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    const type = png.toString("latin1", at + 4, at + 8);
    const end = at + 12 + length;
    if (!["iCCP", "cICP", "sRGB", "gAMA", "cHRM", "eXIf", "iTXt"].includes(type)) out.push(png.subarray(at, end));
    at = end;
  }
  fs.writeFileSync(file, Buffer.concat(out));
}

const browser = await webkit.launch();
try {
  for (const theme of ["light", "dark"]) {
    const svg = fs.readFileSync(path.join(ROOT, `src/assets/v7/buddies/sprig-${theme}.svg`), "utf8");
    for (const scale of [1, 2, 3]) {
      const page = await browser.newPage({ viewport: { width: BOX, height: BOX }, deviceScaleFactor: scale });
      const inset = (BOX - FIGURE) / 2;
      await page.setContent(
        `<html><body style="margin:0;background:transparent"><div style="position:absolute;left:${inset}px;top:${inset}px;width:${FIGURE}px;height:${FIGURE}px">${svg.replace(
          "<svg",
          `<svg width="${FIGURE}" height="${FIGURE}" style="display:block;overflow:visible"`,
        )}</div></body></html>`,
      );
      const suffix = scale === 1 ? "" : `@${scale}x`;
      const veil = path.join(ASSETS, "LaunchRingMarkVeil.imageset", `launch-ring-veil-${theme}${suffix}.png`);
      const mark = path.join(ASSETS, "LaunchRingMark.imageset", `launch-ring-mark-${theme}${suffix}.png`);
      await page.screenshot({ path: veil, omitBackground: true, clip: { x: 0, y: 0, width: BOX, height: BOX } });
      await page.close();
      execFileSync("sips", ["--embedProfile", SRGB, veil], { stdio: "ignore" });
      fs.copyFileSync(veil, mark);
      execFileSync("sips", ["--matchTo", P3, mark], { stdio: "ignore" });
      stripColourTags(mark);
      console.log(path.relative(ROOT, veil), path.relative(ROOT, mark));
    }
  }
} finally {
  await browser.close();
}
