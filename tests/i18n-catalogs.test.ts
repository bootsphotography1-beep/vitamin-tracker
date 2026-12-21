/* Every shipped language carries every message, in the right bundle, with the
 * same placeholders and rich-text tags as the English source; and
 * src/i18n/source.json matches the code (npm run i18n:extract). */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LOCALE_CODES } from "../src/i18n/locales";
import { formatMessage, messageArguments, messageTags, parseMessage } from "../src/i18n/message";
// @ts-ignore The extractor is a plain .mjs build script without types.
import { extractMessages, sourceDocument } from "../scripts/i18n/extract.mjs";

type SourceEntry = { part: "core" | "content"; refs: string[]; context?: string };
const ROOT = path.resolve(__dirname, "..");
const LOCALES_DIR = path.join(ROOT, "src/i18n/locales");
const source = JSON.parse(fs.readFileSync(path.join(ROOT, "src/i18n/source.json"), "utf8")) as { messages: Record<string, SourceEntry> };
const sourceKeys = Object.keys(source.messages);
const englishText = (key: string) => key.slice(key.indexOf("\u0004") + 1);

function readBundle(code: string, part: "core" | "content"): Record<string, string> {
  const file = path.join(LOCALES_DIR, part === "core" ? `${code}.json` : `${code}.content.json`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

describe("source.json", () => {
  it("matches the messages in the code", () => {
    const { messages, problems } = extractMessages();
    expect(problems).toEqual([]);
    const fresh = sourceDocument(messages) as { messages: Record<string, SourceEntry> };
    expect(Object.keys(fresh.messages)).toEqual(sourceKeys);
    for (const key of sourceKeys) expect(fresh.messages[key].part, key).toBe(source.messages[key].part);
  }, 120_000);

  it("only holds messages that parse", () => {
    for (const key of sourceKeys) expect(() => parseMessage(englishText(key)), key).not.toThrow();
  });
});

describe.each(LOCALE_CODES.filter((code) => code !== "en"))("%s catalogue", (code) => {
  const core = readBundle(code, "core");
  const content = readBundle(code, "content");

  it("has every message in the right bundle, and nothing else", () => {
    const missing = sourceKeys.filter((key) => !(key in (source.messages[key].part === "core" ? core : content)));
    const extra = [...Object.keys(core).filter((key) => source.messages[key]?.part !== "core"), ...Object.keys(content).filter((key) => source.messages[key]?.part !== "content")];
    expect(missing).toEqual([]);
    expect(extra).toEqual([]);
  });

  it("keeps placeholders and tags, and every translation parses", () => {
    const problems: string[] = [];
    for (const [key, value] of [...Object.entries(core), ...Object.entries(content)]) {
      if (!source.messages[key]) continue;
      if (typeof value !== "string" || !value.trim()) {
        problems.push(`empty: ${key}`);
        continue;
      }
      try {
        parseMessage(value);
      } catch {
        problems.push(`does not parse: ${key} → ${value}`);
        continue;
      }
      const english = englishText(key);
      const want = [...messageArguments(english)].sort().join(",");
      const got = [...messageArguments(value)].sort().join(",");
      if (want !== got) problems.push(`placeholders {${want}} vs {${got}}: ${key} → ${value}`);
      if (messageTags(english).join(",") !== messageTags(value).join(",")) problems.push(`tags: ${key} → ${value}`);
      if (formatMessage(value, Object.fromEntries([...messageArguments(value)].map((name) => [name, 2])), code) === null) problems.push(`does not format: ${key}`);
    }
    expect(problems).toEqual([]);
  });
});
