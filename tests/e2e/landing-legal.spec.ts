import { expect, test } from "@playwright/test";

/* The privacy and support pages must stay readable in both colour schemes: the top bar (brand and
   page links) and the footer sit on the page ground, the document on its own surface. */

for (const colorScheme of ["light", "dark"] as const) {
  for (const name of ["privacy", "support"]) {
    test(`the ${name} page's top bar, heading and footer are readable in ${colorScheme} mode`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await page.goto(`/landing/${name}.html`);
      const checks = await page.evaluate(() => {
        const rgb = (c: string) => (c.match(/[\d.]+/g) || []).map(Number);
        const luminance = ([r, g, b]: number[]) => {
          const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        // the first opaque background behind an element
        const groundOf = (el: Element) => {
          for (let n: Element | null = el; n; n = n.parentElement) {
            const c = rgb(getComputedStyle(n).backgroundColor);
            if (c.length === 3 || (c.length === 4 && c[3] > 0.99)) return c.slice(0, 3);
          }
          return [255, 255, 255];
        };
        return Array.from(document.querySelectorAll(".doc-top a, .doc-foot a, .doc h1")).map((el) => {
          const [hi, lo] = [luminance(rgb(getComputedStyle(el).color)), luminance(groundOf(el))].sort((a, b) => b - a);
          return { text: (el.textContent || "").trim().slice(0, 24), ratio: (hi + 0.05) / (lo + 0.05) };
        });
      });
      expect(checks.length).toBeGreaterThanOrEqual(4);
      for (const { text, ratio } of checks) expect(ratio, `"${text}"`).toBeGreaterThanOrEqual(4.5);
    });
  }
}
