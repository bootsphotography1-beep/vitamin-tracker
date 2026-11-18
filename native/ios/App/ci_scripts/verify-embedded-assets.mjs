#!/usr/bin/env node
// verify-embedded-assets.mjs
// Verifies that every file listed in bundle-manifest.json exists in the embedded
// iOS app bundle (App/App/public/) with a matching SHA-256, and that index.html
// is non-empty and not a known placeholder.
//
// Usage: node verify-embedded-assets.mjs <manifestPath> <embeddedDir>
// Exit 0 = all checks pass; nonzero = failure.
import { readFileSync, existsSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, dirname } from "node:path";

const manifestPath = process.argv[2];
const embeddedDir = process.argv[3];

if (!manifestPath || !embeddedDir) {
  console.error("Usage: verify-embedded-assets.mjs <manifestPath> <embeddedDir>");
  process.exit(1);
}

if (!existsSync(manifestPath)) {
  console.error(`FAIL: manifest not found: ${manifestPath}`);
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const files = manifest?.output?.files;
if (!Array.isArray(files) || files.length === 0) {
  console.error("FAIL: manifest has no files array");
  process.exit(1);
}

// Known placeholder index.html hash (native/web-placeholder/index.html)
const PLACEHOLDER_INDEX_HASH = null; // computed at runtime if placeholder exists

function sha256File(p) {
  const buf = readFileSync(p);
  return createHash("sha256").update(buf).digest("hex");
}

let failures = 0;
let checked = 0;

for (const entry of files) {
  const rel = entry.path;
  const expected = entry.sha256;
  const fullPath = join(embeddedDir, rel);
  if (!existsSync(fullPath)) {
    console.error(`FAIL: missing embedded file: ${rel}`);
    failures++;
    continue;
  }
  const st = statSync(fullPath);
  if (st.size === 0) {
    console.error(`FAIL: empty embedded file: ${rel}`);
    failures++;
    continue;
  }
  const actual = sha256File(fullPath);
  if (actual !== expected) {
    console.error(`FAIL: hash mismatch for ${rel}`);
    console.error(`  expected: ${expected}`);
    console.error(`  actual:   ${actual}`);
    failures++;
    continue;
  }
  checked++;
}

// index.html non-empty + non-placeholder check
const indexPath = join(embeddedDir, "index.html");
if (!existsSync(indexPath)) {
  console.error("FAIL: index.html missing in embedded dir");
  failures++;
} else {
  const idxStat = statSync(indexPath);
  if (idxStat.size === 0) {
    console.error("FAIL: index.html is empty");
    failures++;
  } else {
    // Check against placeholder if available
    const placeholderPath = join(dirname(embeddedDir), "..", "..", "..", "web-placeholder", "index.html");
    // Try a few candidate paths for the placeholder
    const candidates = [
      join(embeddedDir, "..", "..", "..", "..", "web-placeholder", "index.html"),
    ];
    for (const cand of candidates) {
      if (existsSync(cand)) {
        const placeholderHash = sha256File(cand);
        const indexHash = sha256File(indexPath);
        if (indexHash === placeholderHash) {
          console.error("FAIL: index.html matches the placeholder — bundle was not built");
          failures++;
        }
        break;
      }
    }
    checked++;
  }
}

if (failures > 0) {
  console.error(`\nEmbedded asset verification FAILED: ${failures} issue(s), ${checked} passed.`);
  process.exit(1);
}
console.log(`Embedded asset verification OK: ${checked} files checked, all hashes match.`);
process.exit(0);
