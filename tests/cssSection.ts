import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/** The whole app stylesheet (src/styles/app.css). */
export function appCss(): string {
  return readFileSync(resolve(process.cwd(), "src/styles/app.css"), "utf8").replace(/\r\n/g, "\n");
}

/** One named section of app.css: the rules under the banner
 *  "/* §N <name> ===" up to the next § banner. Audits that once read a
 *  single stylesheet read its section here. */
export function cssSection(name: string): string {
  const css = appCss();
  const banner = new RegExp(`/\\* §\\d+ ${name} =+ \\*/\\n`);
  const match = banner.exec(css);
  if (!match) throw new Error(`No app.css section named ${name}`);
  const rest = css.slice(match.index + match[0].length);
  const next = rest.search(/\/\* §\d+ /);
  return next === -1 ? rest : rest.slice(0, next);
}
