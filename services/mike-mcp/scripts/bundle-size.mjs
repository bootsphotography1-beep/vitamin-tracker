// Bundles the Worker locally (no network, no deploy) and reports the size wrangler would upload.
// The catalogue is the app's own data (src/data), imported directly, so this is the number to watch.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const out = mkdtempSync(join(tmpdir(), "mike-mcp-bundle-"));
execFileSync("npx", ["wrangler", "deploy", "--dry-run", "--outdir", out], { stdio: "ignore" });
let raw = 0;
let gz = 0;
for (const f of readdirSync(out)) {
  if (!/\.(m?js)$/.test(f)) continue;
  const buf = readFileSync(join(out, f));
  raw += statSync(join(out, f)).size;
  gz += gzipSync(buf).length;
}
const mb = (n) => (n / 1024 / 1024).toFixed(2);
console.log(`bundle: ${mb(raw)} MiB raw, ${mb(gz)} MiB gzip (budget 3.00 MiB gzip)`);
if (gz > 3 * 1024 * 1024) {
  console.error("Over the 3 MiB gzip budget.");
  process.exit(1);
}
