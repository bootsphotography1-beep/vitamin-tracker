/** Contact sheet of the stills on Mike's two canvases. */
import { chromium } from "@playwright/test"; import { resolve } from "node:path"; import { pathToFileURL } from "node:url"; import { writeFileSync } from "node:fs";
const out = process.argv[2];
const row = (t: string, bg: string) => `<div style="background:${bg};padding:20px;display:flex;gap:28px;align-items:end">${["a", "b", "c"].map(i => `<img src="${pathToFileURL(resolve(`src/assets/dither/${i}-${t}@3x.png`))}" srcset="${pathToFileURL(resolve(`src/assets/dither/${i}-${t}@2x.png`))} 2x">`).join("")}</div>`;
writeFileSync(`${out}/sheet.html`, `<body style="margin:0;width:700px">${row("dark", "#100F0E")}${row("light", "#FBFBFA")}`);
const b = await chromium.launch({ channel: "chrome" }), p = await b.newPage({ viewport: { width: 700, height: 400 }, deviceScaleFactor: 2 }); await p.goto(pathToFileURL(`${out}/sheet.html`).href); await p.screenshot({ path: `${out}/sheet.png` }); await b.close();
