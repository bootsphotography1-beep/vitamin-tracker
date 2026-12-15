#!/usr/bin/env node
/**
 * Mike iOS release: archive and upload to App Store Connect without ever reusing a build number.
 *
 *   node scripts/ios-release.mjs --next            print the next build number (max in ASC + 1); changes nothing
 *   node scripts/ios-release.mjs --bump            set CURRENT_PROJECT_VERSION in the Xcode project to max + 1
 *   node scripts/ios-release.mjs --archive-upload  bump, archive, sign in entitlements, export (signed), check, upload
 *   node scripts/ios-release.mjs --verify PATH      check an .ipa/.xcarchive/.app is signed with its entitlements
 *
 * Credentials come from the environment, never from the repo:
 *   ASC_KEY_ID, ASC_ISSUER_ID   and the key at ~/.appstoreconnect/private_keys/AuthKey_<ASC_KEY_ID>.p8
 *   (or ASC_KEY_PATH). ASC_APP_ID defaults to the Mike app. The web bundle must already be built and synced
 *   (npm run build in native/ with the VITE_* variables, then npx cap sync ios).
 *
 * Retries: an upload that fails with a 5xx may still have landed. Before any retry the script asks ASC for the
 * build number; if it is there (any state) the upload is treated as done and is not repeated (ITMS-90189).
 */
import { createPrivateKey, sign } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { signArchiveEntitlements, verifySignedEntitlements } from "./ios-entitlements.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PBX = join(ROOT, "native/ios/App/App.xcodeproj/project.pbxproj");
const IOS = join(ROOT, "native/ios/App");
const BUNDLE_ID = "com.bootsphotography.Mike";
const APP_ID = process.env.ASC_APP_ID || "6836115165";
const TEAM = "DB7Z964WPV";
const KEY_ID = process.env.ASC_KEY_ID;
const ISSUER = process.env.ASC_ISSUER_ID;
const mode = process.argv[2] || "--next";

if (mode === "--verify") {
  if (!process.argv[3]) { console.error("Usage: node scripts/ios-release.mjs --verify PATH"); process.exit(2); }
  try { verifySignedEntitlements(process.argv[3]); } catch (error) { console.error(error.message); process.exit(1); }
  console.log(`Signed entitlements match the Xcode targets: ${process.argv[3]}`);
  process.exit(0);
}

function need(name, v) {
  if (!v) { console.error(`Missing ${name}. See the header of scripts/ios-release.mjs.`); process.exit(2); }
}
need("ASC_KEY_ID", KEY_ID);
need("ASC_ISSUER_ID", ISSUER);
const keyPath = process.env.ASC_KEY_PATH || join(homedir(), ".appstoreconnect/private_keys", `AuthKey_${KEY_ID}.p8`);
if (!existsSync(keyPath)) { console.error(`No API key file at ${keyPath}`); process.exit(2); }
const key = createPrivateKey(readFileSync(keyPath));
const b64 = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");

function jwt() {
  const now = Math.floor(Date.now() / 1000);
  const h = b64({ alg: "ES256", kid: KEY_ID, typ: "JWT" });
  const p = b64({ iss: ISSUER, iat: now, exp: now + 1100, aud: "appstoreconnect-v1" });
  return `${h}.${p}.${sign("sha256", Buffer.from(`${h}.${p}`), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}
async function asc(path) {
  const r = await fetch(`https://api.appstoreconnect.apple.com${path}`, { headers: { Authorization: `Bearer ${jwt()}` } });
  if (!r.ok) throw new Error(`ASC ${r.status} for ${path}`);
  return r.json();
}

/** Every build number ASC knows for the app, in any processing state. */
async function knownBuilds() {
  const out = [];
  let url = `/v1/builds?filter[app]=${APP_ID}&fields[builds]=version,processingState&limit=200`;
  while (url) {
    const j = await asc(url);
    for (const b of j.data) out.push({ version: Number(b.attributes.version), state: b.attributes.processingState });
    url = j.links?.next ? j.links.next.replace("https://api.appstoreconnect.apple.com", "") : null;
  }
  return out;
}
const maxBuild = async () => Math.max(0, ...(await knownBuilds()).map((b) => b.version).filter(Number.isFinite));
async function buildExists(n) { return (await knownBuilds()).some((b) => b.version === n); }

function setBuildNumber(n) {
  const s = readFileSync(PBX, "utf8");
  const t = s.replace(/CURRENT_PROJECT_VERSION = \d+;/g, `CURRENT_PROJECT_VERSION = ${n};`);
  if (s === t) console.log(`CURRENT_PROJECT_VERSION already ${n}`);
  writeFileSync(PBX, t);
}
function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: "inherit", ...opts });
  if (r.status !== 0) throw new Error(`${cmd} exited ${r.status}`);
}

const max = await maxBuild();
const next = max + 1;
console.log(`Highest build in App Store Connect: ${max}. Next: ${next}.`);
if (mode === "--next") process.exit(0);

setBuildNumber(next);
console.log(`CURRENT_PROJECT_VERSION set to ${next}.`);
if (mode === "--bump") process.exit(0);
if (mode !== "--archive-upload") { console.error(`Unknown mode ${mode}`); process.exit(2); }

const work = join(tmpdir(), `mike-release-${next}`);
mkdirSync(work, { recursive: true });
const archive = join(work, "Mike.xcarchive");
run("xcodebuild", ["archive", "-project", join(IOS, "App.xcodeproj"), "-scheme", "App", "-configuration", "Release",
  "-destination", "generic/platform=iOS", "-archivePath", archive, "CODE_SIGNING_ALLOWED=NO", "CODE_SIGNING_REQUIRED=NO", "CODE_SIGN_IDENTITY="]);
// The archive is built unsigned (this Mac has distribution profiles only), and
// export copies capability entitlements from the archived signature. The
// unsigned archive omitted HealthKit, Sign in with Apple and the
// App Group, so Apple Health could never connect. Sign each bundle locally
// with its target's .entitlements (extensions first, then the app); export
// then re-signs with the distribution profile and keeps them.
signArchiveEntitlements(archive);
verifySignedEntitlements(archive);
const plist = join(work, "Export.plist");
writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>method</key><string>app-store-connect</string><key>destination</key><string>export</string><key>teamID</key><string>${TEAM}</string><key>signingStyle</key><string>automatic</string><key>uploadSymbols</key><true/></dict></plist>`);
run("xcodebuild", ["-exportArchive", "-archivePath", archive, "-exportOptionsPlist", plist, "-exportPath", join(work, "export"), "-allowProvisioningUpdates"]);
const ipa = join(work, "export/Mike.ipa");
verifySignedEntitlements(ipa);
console.log(`Signed entitlements match the Xcode targets: ${ipa}`);

for (let attempt = 1; attempt <= 3; attempt += 1) {
  if (await buildExists(next)) { console.log(`Build ${next} is already in App Store Connect; not uploading again.`); break; }
  const r = spawnSync("xcrun", ["altool", "--upload-package", ipa, "--type", "ios", "--apiKey", KEY_ID, "--apiIssuer", ISSUER,
    "--apple-id", APP_ID, "--bundle-id", BUNDLE_ID, "--bundle-version", String(next), "--bundle-short-version-string", "1.0"], { encoding: "utf8" });
  process.stdout.write((r.stdout || "") + (r.stderr || ""));
  if (r.status === 0 && /UPLOAD SUCCEEDED/.test(r.stdout || "")) { console.log(`Uploaded build ${next}.`); break; }
  // A 5xx can mean the upload landed anyway: look in ASC before deciding to retry.
  console.log(`Upload attempt ${attempt} failed; waiting 60 s, then checking App Store Connect before any retry.`);
  await new Promise((z) => setTimeout(z, 60_000));
  if (attempt === 3 && !(await buildExists(next))) { console.error(`Build ${next} did not arrive after 3 attempts.`); process.exit(1); }
}
console.log(`Done. Build ${next}: wait for processing, then add it to the TestFlight group.`);
