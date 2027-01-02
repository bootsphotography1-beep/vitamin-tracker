import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const app = "native/ios/App/App/";
const files = ["Info.plist", ...readdirSync(app).filter(name => name.endsWith(".lproj") && name !== "Base.lproj" && name !== "en.lproj").map(name => name + "/InfoPlist.strings")];

// Meal photos go to cloud AI once allowed, so the iPhone prompts must say so in every language.
it("the camera and photo prompts name the cloud AI and never say meal photos stay on the iPhone", () => {
  expect(files).toHaveLength(14);
  for (const file of files) {
    const source = readFileSync(app + file, "utf8");
    for (const key of ["NSCameraUsageDescription", "NSPhotoLibraryUsageDescription"]) {
      const text = source.match(new RegExp(key + "(?:</key>\\s*<string>|\" = \")([^<\"]*)"))?.[1];
      expect(text, file + " " + key).toContain("Google Gemini");
      expect(text, file + " " + key).not.toContain("Apple Vision");
      expect(text, file + " " + key).not.toContain("not uploaded");
    }
  }
});
