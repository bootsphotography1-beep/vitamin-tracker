// Puts screenshots side by side: node qa/today-circles/sheet.mjs <out.png> <a.png> <b.png> ...
import { readFileSync } from "node:fs";
import { webkit } from "@playwright/test";
const [out, ...files] = process.argv.slice(2);
const browser = await webkit.launch();
const page = await browser.newPage({ viewport: { width: files.length * 410 + 20, height: 884 }, deviceScaleFactor: 2 });
await page.setContent(`<body style="margin:0;padding:20px;display:flex;gap:20px;background:#77736d">${files.map((f) => `<img width="390" height="844" src="data:image/png;base64,${readFileSync(f).toString("base64")}">`).join("")}</body>`);
await page.waitForFunction(() => [...document.images].every((i) => i.complete));
await page.screenshot({ path: out });
await browser.close();
