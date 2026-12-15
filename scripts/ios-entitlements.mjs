/**
 * Checks that a built Mike bundle is SIGNED with the entitlements its Xcode
 * target asks for (App.entitlements, MikeWidgets.entitlements).
 *
 * Why: builds 147–153 were archived with code signing disabled. Export then
 * re-signed the app with the distribution profile, but the targets' capability
 * entitlements were absent from the archived signature. The profile allowed
 * HealthKit, yet the binary did not claim it, so HealthKit refused the
 * permission request and "Connect Apple Health" did nothing. Sign in with
 * Apple and the widget's App Group were dropped the same way.
 *
 *   node scripts/ios-entitlements.mjs PATH.ipa|PATH.xcarchive|PATH.app
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

const SELF = fileURLToPath(import.meta.url);
const ROOT = resolve(dirname(SELF), "..");
const IOS_APP = join(ROOT, "native/ios/App");

/** Bundle folder name -> the entitlements file its target signs with. */
export const EXPECTED_ENTITLEMENT_FILES = {
  "App.app": join(IOS_APP, "App/App.entitlements"),
  "MikeWidgets.appex": join(IOS_APP, "MikeWidgets/MikeWidgets.entitlements"),
};

/** A plist file or plist text (XML or binary) as a plain object. */
export function readPlist(input, { isFile = true } = {}) {
  const json = isFile
    ? execFileSync("plutil", ["-convert", "json", "-o", "-", input], { encoding: "utf8" })
    : execFileSync("plutil", ["-convert", "json", "-o", "-", "-"], { input, encoding: "utf8" });
  return JSON.parse(json);
}

/** The entitlements baked into a bundle's code signature ({} when unsigned). */
export function signedEntitlements(bundlePath) {
  let raw;
  try {
    raw = execFileSync("codesign", ["-d", "--entitlements", ":-", bundlePath], {
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return {};
  }
  if (!raw || raw.length === 0) return {};
  return readPlist(raw, { isFile: false });
}

/** Keys the target asks for that the signature lacks or carries a different value for. */
export function missingEntitlements(expected, signed) {
  return Object.keys(expected)
    .filter((key) => !isDeepStrictEqual(signed[key], expected[key]))
    .sort();
}

function archivedApp(archivePath) {
  return join(archivePath, "Products/Applications/App.app");
}

function targetsIn(appPath) {
  return [
    [join(appPath, "PlugIns/MikeWidgets.appex"), EXPECTED_ENTITLEMENT_FILES["MikeWidgets.appex"]],
    [appPath, EXPECTED_ENTITLEMENT_FILES["App.app"]],
  ];
}

/** Sign inside out so export can carry both targets' entitlements forward. */
export function signArchiveEntitlements(archivePath) {
  const app = archivedApp(archivePath);
  for (const [bundle, file] of targetsIn(app)) {
    execFileSync("codesign", [
      "--force", "--sign", "-", "--entitlements", file, bundle,
    ], { stdio: "inherit" });
  }
}

/** Check both expected targets, including when the widget is missing. */
function checkApp(appPath) {
  const problems = [];
  for (const [bundle, file] of targetsIn(appPath)) {
    if (!existsSync(bundle)) {
      problems.push(`Missing ${basename(bundle)}`);
      continue;
    }
    const expected = readPlist(file);
    const missing = missingEntitlements(expected, signedEntitlements(bundle));
    if (missing.length) problems.push(`${basename(bundle)} is not signed with: ${missing.join(", ")}`);
  }
  return problems;
}

/** Check an .ipa, .xcarchive or .app. Throws with every problem found. */
export function verifySignedEntitlements(path) {
  const target = resolve(path);
  let scratch = null;
  try {
    let app;
    if (target.endsWith(".ipa")) {
      scratch = mkdtempSync(join(tmpdir(), "mike-ipa-"));
      execFileSync("ditto", ["-x", "-k", target, scratch]);
      app = join(scratch, "Payload", "App.app");
    } else if (target.endsWith(".xcarchive")) {
      app = archivedApp(target);
    } else if (extname(target) === ".app") {
      app = target;
    } else {
      throw new Error(`Expected an .ipa, .xcarchive or .app: ${target}`);
    }
    if (!existsSync(app)) throw new Error(`No App.app in ${target}`);
    const problems = checkApp(app);
    if (problems.length) {
      throw new Error(
        `${target}\n  ${problems.join("\n  ")}\n` +
          "HealthKit, Sign in with Apple and the App Group only work when the binary is signed with them.",
      );
    }
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  const path = process.argv[2];
  if (!path) {
    console.error("Usage: node scripts/ios-entitlements.mjs PATH.ipa|PATH.xcarchive|PATH.app");
    process.exit(2);
  }
  try {
    verifySignedEntitlements(path);
    console.log(`Signed entitlements match the Xcode targets: ${path}`);
  } catch (error) {
    console.error(String(error.message || error));
    process.exit(1);
  }
}
