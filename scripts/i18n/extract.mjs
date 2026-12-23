/* Collects every translatable English message in the phone app into
 * src/i18n/source.json, the list translators work from.
 *
 *   node scripts/i18n/extract.mjs           rewrite src/i18n/source.json
 *   node scripts/i18n/extract.mjs --check   exit 1 if source.json is stale
 *   node scripts/i18n/extract.mjs --todo fr print fr's missing messages as JSON
 *
 * Messages come from two places:
 *  1. Calls in code: t("..."), t.ctx("context", "..."), t.rich("..."),
 *     t.richCtx("context", "..."), msg("..."), msg.ctx("context", "...").
 *  2. Data files listed in DATA_SOURCES, whose named properties hold display
 *     copy (exercise cues, nutrient definitions). They stay untouched; the
 *     screens pass those values through t(value).
 *
 * Each message is "core" (loads before the first paint) or "content" (long
 * copy that loads just after, see src/i18n/store.ts). */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SRC = path.join(ROOT, "src");
export const SOURCE_FILE = path.join(SRC, "i18n", "source.json");
export const LOCALES_DIR = path.join(SRC, "i18n", "locales");
const CONTEXT_SEPARATOR = "\u0004";

/** Not localized yet: the desktop/tablet shell renders in English. */
const EXCLUDED_DIRS = [path.join(SRC, "components", "desktop"), path.join(SRC, "i18n", "locales")];

/** Display copy kept in data files, harvested by property name. */
export const DATA_SOURCES = [
  { file: "src/lib/train/additionalExercises.ts", props: { name: "core", cues: "content" } },
  { file: "src/lib/train/catalog.ts", props: { name: "core", summary: "core", cues: "content" } },
  { file: "src/lib/train/exerciseMedia.ts", props: { steps: "content" } },
  { file: "src/data/nutrients.ts", props: { label: "core", definition: "content", derived: "content", referenceFormNote: "content", driFormNote: "content" } },
  { file: "src/data/micronutrientEducation.ts", props: { role: "content", lowIntake: "content", foodSources: "content" } },
  { file: "src/data/measuringGuides.ts", props: { tabLabel: "core", title: "core", subtitle: "core", body: "core" } },
  // DRI caveats and the notes shown when no DRI value applies (NutrientDetail shows them through t()).
  { file: "src/data/driTables.ts", props: { caveat: "content", energy: "content", protein: "content", totalFat: "content" } },
];

function walk(dir, out) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (EXCLUDED_DIRS.some((excluded) => full === excluded)) continue;
    const stat = fs.statSync(full);
    if (stat.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !name.endsWith(".d.ts")) out.push(full);
  }
  return out;
}

function literalText(node) {
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return null;
}

function calleeName(expr) {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.expression)) return `${expr.expression.text}.${expr.name.text}`;
  return null;
}

const CALLS = {
  t: { source: 0 },
  msg: { source: 0 },
  "t.rich": { source: 0 },
  "t.ctx": { context: 0, source: 1 },
  "msg.ctx": { context: 0, source: 1 },
  "t.richCtx": { context: 0, source: 1 },
};

/** Returns { messages: Map<key, {part, refs:Set, context?}>, problems: string[] }. */
export function extractMessages() {
  const messages = new Map();
  const problems = [];
  const add = (key, part, ref, context) => {
    const existing = messages.get(key);
    if (existing) {
      existing.refs.add(ref);
      if (part === "core") existing.part = "core";
    } else {
      messages.set(key, { part, refs: new Set([ref]), context });
    }
  };

  const dataFiles = new Map(DATA_SOURCES.map((source) => [path.join(ROOT, source.file), source]));
  for (const file of walk(SRC, [])) {
    const rel = path.relative(SRC, file).replace(/\\/g, "/");
    const text = fs.readFileSync(file, "utf8");
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const data = dataFiles.get(file);
    const visit = (node) => {
      if (ts.isCallExpression(node)) {
        const name = calleeName(node.expression);
        const spec = name ? CALLS[name] : undefined;
        if (spec) {
          const sourceArg = node.arguments[spec.source];
          const source = literalText(sourceArg);
          const context = spec.context === undefined ? undefined : literalText(node.arguments[spec.context]);
          const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
          if (source !== null && (spec.context === undefined || context !== null)) {
            if (source.trim()) add(context ? `${context}${CONTEXT_SEPARATOR}${source}` : source, "core", `${rel}:${line}`, context ?? undefined);
          } else if (sourceArg && (ts.isTemplateExpression(sourceArg) || ts.isBinaryExpression(sourceArg))) {
            problems.push(`${rel}:${line}: ${name}() needs one literal message; use {placeholders} instead of building the string`);
          } else if (name.startsWith("msg")) {
            problems.push(`${rel}:${line}: msg() only marks literal text`);
          }
        }
      }
      if (data && ts.isPropertyAssignment(node)) {
        const prop = ts.isIdentifier(node.name) || ts.isStringLiteral(node.name) ? node.name.text : null;
        const part = prop ? data.props[prop] : undefined;
        if (part) {
          const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
          const values = ts.isArrayLiteralExpression(node.initializer) ? node.initializer.elements : [node.initializer];
          for (const value of values) {
            const textValue = literalText(value);
            if (textValue && textValue.trim()) add(textValue, part, `${rel}:${line}`);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return { messages, problems };
}

/** The JSON written to src/i18n/source.json: sorted, with up to 3 references each. */
export function sourceDocument(messages) {
  const out = {};
  for (const key of [...messages.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    const entry = messages.get(key);
    const refs = [...entry.refs].sort();
    out[key] = { part: entry.part, refs: refs.slice(0, 3), ...(refs.length > 3 ? { more: refs.length - 3 } : {}), ...(entry.context ? { context: entry.context } : {}) };
  }
  return { $comment: "Generated by scripts/i18n/extract.mjs. Do not edit: run npm run i18n:extract.", messages: out };
}

export function readLocaleFiles() {
  const result = {};
  if (!fs.existsSync(LOCALES_DIR)) return result;
  for (const name of fs.readdirSync(LOCALES_DIR)) {
    const match = /^(.+?)(\.content)?\.json$/.exec(name);
    if (!match) continue;
    const code = match[1];
    result[code] ??= { core: {}, content: {} };
    result[code][match[2] ? "content" : "core"] = JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, name), "utf8"));
  }
  return result;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const { messages, problems } = extractMessages();
  const doc = sourceDocument(messages);
  const json = `${JSON.stringify(doc, null, 2)}\n`;
  if (args[0] === "--lint") {
    // Problems in the given files only (paths relative to src/), and how many messages they hold.
    const prefixes = args.slice(1).map((arg) => arg.replace(/\\/g, "/").replace(/^src\//, ""));
    const mine = (ref) => prefixes.length === 0 || prefixes.some((prefix) => ref.startsWith(prefix));
    const own = problems.filter(mine);
    const count = Object.values(doc.messages).filter((entry) => entry.refs.some(mine)).length;
    if (own.length) console.error(own.join("\n"));
    console.log(`${count} messages in ${prefixes.join(", ") || "src"}; ${own.length} problem(s)`);
    process.exit(own.length ? 1 : 0);
  }
  if (problems.length) {
    console.error(problems.join("\n"));
  }
  if (args[0] === "--check") {
    // Line endings may differ on a Windows checkout (core.autocrlf); compare the text.
    const current = fs.existsSync(SOURCE_FILE) ? fs.readFileSync(SOURCE_FILE, "utf8").replace(/\r\n/g, "\n") : "";
    if (current !== json) {
      console.error("src/i18n/source.json is stale: run npm run i18n:extract");
      process.exit(1);
    }
    process.exit(problems.length ? 1 : 0);
  } else if (args[0] === "--todo") {
    const code = args[1];
    const locale = readLocaleFiles()[code] ?? { core: {}, content: {} };
    const todo = {};
    for (const [key, entry] of Object.entries(doc.messages)) {
      if (!locale[entry.part][key]) todo[key] = entry;
    }
    process.stdout.write(`${JSON.stringify(todo, null, 2)}\n`);
  } else {
    fs.writeFileSync(SOURCE_FILE, json);
    const counts = Object.values(doc.messages).reduce((acc, entry) => ((acc[entry.part] = (acc[entry.part] ?? 0) + 1), acc), {});
    console.log(`${Object.keys(doc.messages).length} messages (${counts.core ?? 0} core, ${counts.content ?? 0} content) → src/i18n/source.json`);
    if (problems.length) process.exit(1);
  }
}
