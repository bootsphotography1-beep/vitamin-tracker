import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/** Fin's rule: user-visible copy never says "on this device". Comments are fine. */

const SRC = join(process.cwd(), "src");

function listSources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...listSources(path));
    else if (/\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}

/** Remove line and block comments, leaving string literals and JSX text intact. */
function stripComments(input: string): string {
  let out = "";
  let i = 0;
  // mode: code | single | double | template | line | block
  let mode = "code";
  // Brace depth stack for ${} inside template literals: entries are template brace depths.
  const templateDepths: number[] = [];
  let braceDepth = 0;
  while (i < input.length) {
    const ch = input[i]!;
    const next = input[i + 1] ?? "";
    if (mode === "code") {
      if (ch === "/" && next === "/") { mode = "line"; i += 2; continue; }
      if (ch === "/" && next === "*") { mode = "block"; i += 2; continue; }
      if (ch === "'") { mode = "single"; out += ch; i += 1; continue; }
      if (ch === '"' ) { mode = "double"; out += ch; i += 1; continue; }
      if (ch === "`") { mode = "template"; out += ch; i += 1; continue; }
      if (ch === "{") { braceDepth += 1; out += ch; i += 1; continue; }
      if (ch === "}") {
        out += ch; i += 1;
        if (templateDepths.length > 0 && braceDepth === templateDepths[templateDepths.length - 1]! + 1) {
          templateDepths.pop();
          braceDepth -= 1;
          mode = "template";
        } else {
          braceDepth -= 1;
        }
        continue;
      }
      out += ch; i += 1; continue;
    }
    if (mode === "line") {
      if (ch === "\n") { mode = "code"; out += ch; }
      i += 1; continue;
    }
    if (mode === "block") {
      if (ch === "*" && next === "/") { mode = "code"; i += 2; } else { i += 1; }
      continue;
    }
    if (mode === "single" || mode === "double") {
      out += ch;
      if (ch === "\\") { out += next; i += 2; continue; }
      if ((mode === "single" && ch === "'") || (mode === "double" && ch === '"')) mode = "code";
      i += 1; continue;
    }
    // template
    out += ch;
    if (ch === "\\") { out += next; i += 2; continue; }
    if (ch === "`") { mode = "code"; i += 1; continue; }
    if (ch === "$" && next === "{") {
      out += next;
      templateDepths.push(braceDepth);
      braceDepth += 1;
      mode = "code";
      i += 2; continue;
    }
    i += 1;
  }
  return out;
}

describe("copy: no “on this device” in user-visible strings", () => {
  it("finds no “on this device” (case-insensitive) in src string literals or JSX text, comments stripped", () => {
    const offenders: string[] = [];
    for (const file of listSources(SRC)) {
      const stripped = stripComments(readFileSync(file, "utf8"));
      const lines = stripped.split("\n");
      lines.forEach((line, index) => {
        if (/on this device/i.test(line)) {
          offenders.push(`${relative(process.cwd(), file)}:${index + 1}: ${line.trim()}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
