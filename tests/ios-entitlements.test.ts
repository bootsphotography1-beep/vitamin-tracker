import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error -- plain .mjs release helper without type declarations
import { EXPECTED_ENTITLEMENT_FILES, missingEntitlements, readPlist } from "../scripts/ios-entitlements.mjs";

/* The unsigned archive omitted the targets' capability entitlements, so
 * export had none to carry over and HealthKit refused Mike's request. */

const builtWithoutSigning = {
  "application-identifier": "DB7Z964WPV.com.bootsphotography.Mike",
  "beta-reports-active": true,
  "com.apple.developer.team-identifier": "DB7Z964WPV",
  "get-task-allow": false,
};

describe("missingEntitlements", () => {
  it.skipIf(process.platform !== "darwin")("flags every target entitlement missing from build 153", () => {
    const app = readPlist(EXPECTED_ENTITLEMENT_FILES["App.app"]);
    expect(missingEntitlements(app, builtWithoutSigning)).toEqual([
      "com.apple.developer.applesignin",
      "com.apple.developer.healthkit",
      "com.apple.security.application-groups",
    ]);
    const widget = readPlist(EXPECTED_ENTITLEMENT_FILES["MikeWidgets.appex"]);
    expect(missingEntitlements(widget, builtWithoutSigning)).toEqual(["com.apple.security.application-groups"]);
  });

  it.skipIf(process.platform !== "darwin")("passes when the signature also carries the profile's own keys", () => {
    const app = readPlist(EXPECTED_ENTITLEMENT_FILES["App.app"]);
    expect(missingEntitlements(app, { ...builtWithoutSigning, ...app })).toEqual([]);
  });

  it("flags a value that differs, such as HealthKit switched off", () => {
    expect(missingEntitlements({ "com.apple.developer.healthkit": true }, { "com.apple.developer.healthkit": false }))
      .toEqual(["com.apple.developer.healthkit"]);
  });

  it.skipIf(process.platform !== "darwin")("checks that the app target asks for HealthKit", () => {
    expect(readPlist(EXPECTED_ENTITLEMENT_FILES["App.app"])["com.apple.developer.healthkit"]).toBe(true);
  });
});

describe.skipIf(process.platform !== "darwin")("ios-entitlements CLI", () => {
  it("rejects a renamed app missing both its entitlement and its widget", () => {
    const dir = mkdtempSync(join(tmpdir(), "mike-ent-test-"));
    try {
      const app = join(dir, "Mike-renamed.app");
      mkdirSync(app);
      expect(() => execFileSync(process.execPath, ["scripts/ios-entitlements.mjs", app], { stdio: "pipe" }))
        .toThrow(/Missing MikeWidgets\.appex[\s\S]*com\.apple\.developer\.healthkit/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
