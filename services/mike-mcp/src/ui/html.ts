/**
 * Shared HTML helpers for the consent and error pages.
 * Plain TypeScript, no dependencies, no Worker runtime APIs.
 */

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Escape a value for use in HTML text or a quoted attribute. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch] ?? ch);
}

/**
 * Make a URL safe for an href attribute. Allows http(s) and relative links.
 * Anything else with a scheme (javascript:, data:, ...) becomes "#".
 */
export function safeHref(url: string): string {
  const trimmed = url.trim();
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
  if (hasScheme && !/^https?:\/\//i.test(trimmed)) return "#";
  return escapeHtml(trimmed);
}

const STYLES = `
:root {
  color-scheme: light dark;
  --ink: #0F2A22;
  --muted: #4B6A60;
  --bg: #F4FAF7;
  --card: #FFFFFF;
  --line: #CFE3DB;
  --field: #FFFFFF;
  --glow-a: rgba(49, 222, 182, 0.50);
  --glow-b: rgba(111, 233, 152, 0.34);
  --glow-c: rgba(175, 243, 106, 0.30);
  --error-bg: rgba(200, 40, 40, 0.09);
  --error-ink: #A3261C;
}
@media (prefers-color-scheme: dark) {
  :root {
    --ink: #EAF7F2;
    --muted: #9CBDB2;
    --bg: #0A1412;
    --card: #12211D;
    --line: #29443D;
    --field: #172B26;
    --glow-a: rgba(49, 222, 182, 0.26);
    --glow-b: rgba(111, 233, 152, 0.18);
    --glow-c: rgba(175, 243, 106, 0.14);
    --error-bg: rgba(255, 110, 100, 0.12);
    --error-ink: #FFB4AB;
  }
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  min-height: 100vh;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif;
  color: var(--ink);
  background-color: var(--bg);
  background-image:
    radial-gradient(70% 42% at 50% -4%, var(--glow-a), transparent 72%),
    radial-gradient(55% 38% at 100% 14%, var(--glow-b), transparent 72%),
    radial-gradient(50% 38% at 0% 6%, var(--glow-c), transparent 72%);
  background-repeat: no-repeat;
  -webkit-font-smoothing: antialiased;
}
.wrap {
  max-width: 420px;
  margin: 0 auto;
  padding: 56px 16px 40px;
}
.mascot { display: block; margin: 0 auto 8px; }
h1 {
  margin: 8px 0 10px;
  font-family: Newsreader, Georgia, "Times New Roman", serif;
  font-weight: 600;
  font-size: 32px;
  line-height: 1.12;
  letter-spacing: -0.01em;
  text-align: center;
}
.lede {
  margin: 0 0 28px;
  font-size: 16px;
  line-height: 1.5;
  color: var(--muted);
  text-align: center;
}
.stack { display: flex; flex-direction: column; gap: 12px; }
.btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 56px;
  margin: 0;
  padding: 0 20px;
  border-radius: 28px;
  border: 1px solid transparent;
  font: inherit;
  font-size: 17px;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
}
.btn-apple { background: #000; color: #fff; }
.btn-google { background: #fff; color: #1F1F1F; border-color: #DADCE0; }
.btn-primary {
  background: linear-gradient(90deg, #31DEB6 0%, #6FE998 55%, #AFF36A 100%);
  color: #06241C;
}
.btn-ghost { background: transparent; color: var(--ink); border-color: var(--line); }
.btn:focus-visible, .field:focus-visible, a:focus-visible {
  outline: 3px solid #31DEB6;
  outline-offset: 3px;
}
.divider {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 22px 0;
  font-size: 14px;
  color: var(--muted);
}
.divider::before, .divider::after { content: ""; flex: 1; height: 1px; background: var(--line); }
.field {
  width: 100%;
  height: 56px;
  margin: 0;
  padding: 0 20px;
  border-radius: 28px;
  border: 1px solid var(--line);
  background: var(--field);
  color: var(--ink);
  font: inherit;
  font-size: 17px;
}
.field::placeholder { color: var(--muted); opacity: 0.8; }
.field-code {
  text-align: center;
  font-size: 26px;
  font-weight: 600;
  letter-spacing: 0.4em;
  font-variant-numeric: tabular-nums;
}
.card {
  padding: 20px;
  border-radius: 24px;
  border: 1px solid var(--line);
  background: var(--card);
}
.scopes { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 14px; }
.scopes li { display: flex; align-items: flex-start; gap: 12px; font-size: 16px; line-height: 1.4; }
.scopes li::before {
  content: "";
  flex: none;
  width: 10px;
  height: 10px;
  margin-top: 6px;
  border-radius: 50%;
  background: linear-gradient(135deg, #31DEB6, #AFF36A);
}
.who { margin: 0 0 16px; font-size: 15px; color: var(--muted); text-align: center; }
.alert {
  margin: 0 0 18px;
  padding: 12px 16px;
  border-radius: 16px;
  background: var(--error-bg);
  color: var(--error-ink);
  font-size: 15px;
  line-height: 1.4;
}
.row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 18px; }
.meta { margin: 22px 0 0; font-size: 14px; line-height: 1.5; color: var(--muted); text-align: center; }
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
`;

/** Wrap page body markup in a complete HTML document with Mike's look. */
export function documentShell(opts: { title: string; body: string }): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src data:; base-uri 'none'">
<title>${escapeHtml(opts.title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Newsreader:opsz,wght@6..72,500;6..72,600&display=swap">
<style>${STYLES}</style>
</head>
<body>
<main class="wrap">
${opts.body}
</main>
</body>
</html>
`;
}

/**
 * Mike's mascot as a simple inline SVG stand-in: the body silhouette in the
 * logo gradient (mint, green, lime), sprout, glasses, eyes and a smile.
 */
export function mikeMascotSvg(size = 84): string {
  return `<svg class="mascot" width="${size}" height="${size}" viewBox="140 50 285 315" role="img" aria-label="Mike" xmlns="http://www.w3.org/2000/svg">
<defs>
<linearGradient id="mike-grad" gradientUnits="userSpaceOnUse" x1="144" y1="0" x2="419" y2="0">
<stop offset="0" stop-color="#31DEB6"/>
<stop offset="0.5" stop-color="#6FE998"/>
<stop offset="1" stop-color="#AFF36A"/>
</linearGradient>
</defs>
<path d="M339 126 Q343 97 324 78" fill="none" stroke="#38A95B" stroke-width="8" stroke-linecap="round"/>
<path d="M332 104 C306 101 294 81 299 57 C323 58 343 77 332 104 Z" fill="#38A95B"/>
<path d="M340 112 C344 89 364 73 389 78 C389 100 367 114 340 112 Z" fill="#6FE998"/>
<path d="M144 357 V215 C144 152 180 118 226 118 C252 118 270 127 281 142 C292 127 310 118 336 118 C382 118 419 152 419 215 V357 A31 31 0 0 1 357 357 V319 A23.5 23.5 0 0 0 310 319 V355 A29 29 0 0 1 252 355 V319 A23 23 0 0 0 206 319 V357 A31 31 0 0 1 144 357 Z" fill="url(#mike-grad)"/>
<path d="M193 218 L185 212 M367 218 L378 212 M263 220 Q280 208 296 220" fill="none" stroke="#102B3F" stroke-width="7" stroke-linecap="round"/>
<g fill="#FFFDF2" stroke="#102B3F" stroke-width="7">
<ellipse cx="231" cy="220" rx="33" ry="31"/>
<ellipse cx="330" cy="220" rx="33" ry="31"/>
</g>
<path d="M200 261 a13 8 0 1 0 26 0 a13 8 0 1 0 -26 0 Z" fill="#FF8C86"/>
<path d="M334 261 a13 8 0 1 0 26 0 a13 8 0 1 0 -26 0 Z" fill="#FF8C86"/>
<path d="M220 224 a11 17 0 1 0 22 0 a11 17 0 1 0 -22 0 Z" fill="#102B3F"/>
<path d="M230.6 218 a3.4 3.4 0 1 0 6.8 0 a3.4 3.4 0 1 0 -6.8 0 Z" fill="#FFFDF2"/>
<path d="M318 224 a11 17 0 1 0 22 0 a11 17 0 1 0 -22 0 Z" fill="#102B3F"/>
<path d="M328.6 218 a3.4 3.4 0 1 0 6.8 0 a3.4 3.4 0 1 0 -6.8 0 Z" fill="#FFFDF2"/>
<path d="M254 259 Q281 269 307 258 Q304 289 281 292 Q258 289 254 259 Z" fill="#102B3F"/>
<path d="M269 284 Q281 277 293 284 Q281 293 269 284 Z" fill="#FF8C86"/>
</svg>`;
}
