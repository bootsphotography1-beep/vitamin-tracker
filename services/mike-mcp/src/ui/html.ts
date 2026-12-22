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

/** Wrap page body markup in a complete HTML document. The look is public/sprig.css, shared with the setup page. */
export function documentShell(opts: { title: string; body: string }): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#FFFFFF" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0B0A09" media="(prefers-color-scheme: dark)">
<meta name="robots" content="noindex">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; base-uri 'none'">
<title>${escapeHtml(opts.title)}</title>
<link rel="icon" type="image/svg+xml" href="/sprig.svg">
<link rel="preload" href="/fonts/Satoshi-Variable.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/sprig.css">
</head>
<body>
<main class="flow">
${opts.body}
</main>
</body>
</html>
`;
}

/** Sprig, Mike's logo: the face on the app icon (the app's src/assets/mike-mark.svg). */
export function mikeMascotSvg(size = 72): string {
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

/** Sprig beside the app that is asking: the same two-dot tile the iPhone app shows for a connected agent. */
export function connectionPair(): string {
  return `<div class="pair">
${mikeMascotSvg()}
<span class="link" aria-hidden="true"><i></i><i></i><i></i></span>
<span class="agent" aria-hidden="true"><i></i><i></i></span>
</div>`;
}

/** The brand marks on the app's own sign-in screen (src/components/SigninScreen.tsx). */
export const APPLE_MARK = `<svg width="17" height="20" viewBox="0 0 17 20" fill="currentColor" aria-hidden="true"><path d="M13.68 10.6c-.02-2.06 1.68-3.05 1.76-3.1-.96-1.4-2.46-1.59-2.99-1.61-1.26-.13-2.48.75-3.12.75-.65 0-1.64-.73-2.7-.71-1.39.02-2.67.81-3.38 2.05-1.45 2.5-.37 6.2 1.03 8.23.69 1 1.51 2.11 2.59 2.07 1.04-.04 1.43-.67 2.69-.67 1.25 0 1.61.67 2.71.65 1.12-.02 1.83-1.02 2.51-2.02.8-1.16 1.12-2.29 1.14-2.35-.03-.01-2.22-.85-2.24-3.29ZM11.62 4.35c.57-.7.96-1.66.85-2.63-.82.03-1.83.55-2.42 1.24-.52.61-.98 1.59-.86 2.53.92.07 1.86-.47 2.43-1.14Z"/></svg>`;
export const GOOGLE_MARK = `<svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true"><path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z"/><path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.71H.96v2.33A9 9 0 0 0 9 18Z"/><path fill="#FBBC05" d="M3.97 10.71A5.4 5.4 0 0 1 3.69 9c0-.59.1-1.17.28-1.71V4.96H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.04l3.01-2.33Z"/><path fill="#EA4335" d="M9 3.58c1.32 0 2.51.45 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.96l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58Z"/></svg>`;
