/** Measures Inter once, so the stand-in for SwiftUI knows how wide words are. Writes stage/SwiftUI/Metrics.swift. Only needed again if the font changes. */
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
const b = await chromium.launch({ channel: "chrome" }), p = await b.newPage(), weights = [400, 500, 600, 700];
const chars = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join("") + "…–—·×≈’‘“”°éñü";
await p.setContent(`<style>${weights.map(w => `@font-face{font-family:Inter;font-weight:${w};src:url(data:font/woff2;base64,${readFileSync(`node_modules/@fontsource/inter/files/inter-latin-${w}-normal.woff2`).toString("base64")})}`).join("")}span{font:100px Inter;font-kerning:none;white-space:pre;position:absolute}</style>`);
const table = await p.evaluate(async ({ weights, chars }) => {
  await Promise.all(weights.map(w => document.fonts.load(`${w} 20px Inter`)));
  const s = document.body.appendChild(document.createElement("span"));
  const wide = (c: string, w: number, tnum: boolean) => { s.style.fontWeight = String(w); s.style.fontFeatureSettings = tnum ? '"tnum","ss00" 0' : "normal"; s.textContent = c.repeat(10); return Math.round(s.getBoundingClientRect().width) / 1000; };
  return weights.map(w => ({ w, plain: [...chars].map(c => wide(c, w, false)), digit: wide("0", w, true) }));
}, { weights, chars });
await b.close();
writeFileSync("qa/widgets/stage/SwiftUI/Metrics.swift", `import Foundation

/// How wide Inter's letters are, in ems. Made by qa/widgets/metrics.mts.
enum Metrics {
    static let letters = Array(${JSON.stringify(chars).replaceAll("$", "$")})
    static let index = Dictionary(uniqueKeysWithValues: letters.enumerated().map { ($1, $0) })
    static let plain: [Int: [CGFloat]] = [${table.map(t => `\n        ${t.w}: [${t.plain.join(", ")}]`).join(",")}
    ]
    static let digit: [Int: CGFloat] = [${table.map(t => `${t.w}: ${t.digit}`).join(", ")}]
    static func width(_ s: String, weight: Int, digits: Bool) -> CGFloat {
        s.reduce(0) { $0 + (digits && $1.isASCII && $1.isNumber ? digit[weight]! : index[$1].map { plain[weight]![$0] } ?? 0.6) }
    }
}
`);
