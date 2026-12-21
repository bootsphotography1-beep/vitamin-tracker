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
  font-family: -apple-system, "SF Pro Display", system-ui, sans-serif;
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
.scopes label { display:flex; align-items:center; gap:12px; min-height:44px; cursor:pointer; }
.scopes input { width:22px; height:22px; flex:none; accent-color:var(--ink); }
.scopes li:not(:has(label))::before {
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
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'">
<title>${escapeHtml(opts.title)}</title>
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

/** Sprig, Mike's logo: the face on the app icon (the app's src/assets/mike-mark.svg). */
export function mikeMascotSvg(size = 84): string {
  return `<svg class="mascot" width="${size}" height="${size}" viewBox="13.5 12.5 80 80" role="img" aria-label="Mike" fill="none" xmlns="http://www.w3.org/2000/svg">
<path d="M53.55 91.035C71.2949 91.035 85.68 77.8487 85.68 61.5825C85.68 45.3163 71.2949 32.13 53.55 32.13C35.8051 32.13 21.42 45.3163 21.42 61.5825C21.42 77.8487 35.8051 91.035 53.55 91.035Z" fill="#34D399"/>
<path d="M53.55 33.4687V26.775" stroke-width="4" stroke-linecap="round" stroke="#1E9E6C"/>
<path d="M53.55 29.4525C42.84 29.4525 37.485 22.7587 38.8237 14.7262C47.5256 14.7262 53.55 20.7506 53.55 29.4525Z" fill="#B5E04B"/>
<path d="M53.55 29.4525C63.5906 29.4525 69.615 22.7587 68.2762 14.7262C59.5744 14.7262 53.55 20.7506 53.55 29.4525Z" fill="#5EDB98"/>
<path d="M39.4931 63.2559C41.7244 59.9091 43.9556 59.9091 46.1869 63.2559" stroke-width="3" stroke-linecap="round" stroke="#1A1A1A"/>
<path d="M60.9131 63.2559C63.1444 59.9091 65.3756 59.9091 67.6069 63.2559" stroke-width="3" stroke-linecap="round" stroke="#1A1A1A"/>
<path opacity="0.85" d="M34.8075 72.6272C36.4711 72.6272 37.8197 71.2786 37.8197 69.615C37.8197 67.9514 36.4711 66.6028 34.8075 66.6028C33.1439 66.6028 31.7953 67.9514 31.7953 69.615C31.7953 71.2786 33.1439 72.6272 34.8075 72.6272Z" fill="#FF7A8A"/>
<path opacity="0.85" d="M72.2925 72.6272C73.9561 72.6272 75.3047 71.2786 75.3047 69.615C75.3047 67.9514 73.9561 66.6028 72.2925 66.6028C70.6289 66.6028 69.2803 67.9514 69.2803 69.615C69.2803 71.2786 70.6289 72.6272 72.2925 72.6272Z" fill="#FF7A8A"/>
<path d="M46.8563 69.615C51.3188 76.755 55.7813 76.755 60.2438 69.615H46.8563Z" fill="#1A1A1A"/>
<path d="M50.2031 74.97C52.4344 73.6312 54.6656 73.6312 56.8969 74.97C54.6656 77.2012 52.4344 77.2012 50.2031 74.97Z" fill="#FF6B5E"/>
</svg>`;
}
