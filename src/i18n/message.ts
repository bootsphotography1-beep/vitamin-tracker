/* A small ICU MessageFormat subset, enough for app copy:
 *
 *   "Hi {name}"                                    plain arguments
 *   "{count, plural, one {# food} other {# foods}}" plurals, with =0 / =1 exact cases
 *   "{kind, select, meal {Meal} other {Food}}"      selects
 *
 * Plural categories come from Intl.PluralRules for the active language, so
 * French "one" covers 0 and 1, Japanese only has "other", and so on; a missing
 * category falls back to "other". There is no apostrophe quoting: English copy
 * is full of apostrophes ("Mike's"), so braces are the only special characters.
 *
 * Values are inserted as String(value). Callers that want a localized number
 * (grouping, decimal comma) format it first with ./format.ts, except `#` inside
 * a plural, which is formatted for the language (English keeps plain digits so
 * the source copy renders exactly as it always has). */

export type MessageValue = string | number | boolean | null | undefined;
export type MessageValues = Readonly<Record<string, MessageValue>>;

type Node =
  | string
  | { kind: "arg"; name: string }
  | { kind: "pound" }
  | { kind: "plural"; name: string; options: Map<string, Node[]> }
  | { kind: "select"; name: string; options: Map<string, Node[]> };

export class MessageSyntaxError extends Error {}

/** Parses a message into nodes. Throws MessageSyntaxError on unbalanced or malformed braces. */
export function parseMessage(source: string): Node[] {
  let index = 0;

  const parseNodes = (inPlural: boolean, closing: boolean): Node[] => {
    const nodes: Node[] = [];
    let text = "";
    const flush = () => {
      if (text) nodes.push(text);
      text = "";
    };
    while (index < source.length) {
      const ch = source[index];
      if (ch === "}") {
        if (!closing) throw new MessageSyntaxError(`Unexpected } at ${index}`);
        flush();
        return nodes;
      }
      if (ch === "{") {
        flush();
        index++;
        nodes.push(parseArgument());
        continue;
      }
      if (ch === "#" && inPlural) {
        flush();
        nodes.push({ kind: "pound" });
        index++;
        continue;
      }
      text += ch;
      index++;
    }
    if (closing) throw new MessageSyntaxError("Missing }");
    flush();
    return nodes;
  };

  const skipSpace = () => {
    while (index < source.length && /\s/.test(source[index])) index++;
  };

  const readWord = (): string => {
    skipSpace();
    const start = index;
    while (index < source.length && !/[\s,{}]/.test(source[index])) index++;
    return source.slice(start, index);
  };

  const parseArgument = (): Node => {
    const name = readWord();
    if (!name) throw new MessageSyntaxError(`Empty argument at ${index}`);
    skipSpace();
    if (source[index] === "}") {
      index++;
      return { kind: "arg", name };
    }
    if (source[index] !== ",") throw new MessageSyntaxError(`Expected , or } after ${name}`);
    index++;
    const type = readWord();
    if (type !== "plural" && type !== "select") throw new MessageSyntaxError(`Unknown argument type ${type}`);
    skipSpace();
    if (source[index] !== ",") throw new MessageSyntaxError(`Expected , after ${type}`);
    index++;
    const options = new Map<string, Node[]>();
    for (;;) {
      skipSpace();
      if (source[index] === "}") {
        index++;
        break;
      }
      const selector = readWord();
      if (!selector) throw new MessageSyntaxError(`Expected a ${type} option at ${index}`);
      skipSpace();
      if (source[index] !== "{") throw new MessageSyntaxError(`Expected { after ${selector}`);
      index++;
      options.set(selector, parseNodes(type === "plural", true));
      index++; // the option's closing brace
    }
    if (!options.has("other")) throw new MessageSyntaxError(`${type} for ${name} needs an "other" option`);
    return { kind: type, name, options };
  };

  const nodes = parseNodes(false, false);
  return nodes;
}

const pluralRulesCache = new Map<string, Intl.PluralRules>();
const numberFormatCache = new Map<string, Intl.NumberFormat>();

function pluralCategory(tag: string, value: number): string {
  let rules = pluralRulesCache.get(tag);
  if (!rules) {
    try {
      rules = new Intl.PluralRules(tag);
    } catch {
      rules = new Intl.PluralRules("en-US");
    }
    pluralRulesCache.set(tag, rules);
  }
  return rules.select(value);
}

function formatPound(tag: string, value: number): string {
  if (tag === "en-US" || tag.startsWith("en")) return String(value);
  let format = numberFormatCache.get(tag);
  if (!format) {
    try {
      format = new Intl.NumberFormat(tag, { maximumFractionDigits: 2, useGrouping: false });
    } catch {
      format = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2, useGrouping: false });
    }
    numberFormatCache.set(tag, format);
  }
  return format.format(value);
}

function render(nodes: Node[], values: MessageValues, tag: string, pound: number | null): string {
  let out = "";
  for (const node of nodes) {
    if (typeof node === "string") {
      out += node;
    } else if (node.kind === "arg") {
      const value = values[node.name];
      out += value == null ? "" : String(value);
    } else if (node.kind === "pound") {
      out += pound == null ? "#" : formatPound(tag, pound);
    } else if (node.kind === "plural") {
      const raw = values[node.name];
      const count = typeof raw === "number" ? raw : Number(raw);
      const exact = node.options.get(`=${count}`);
      const branch = exact ?? node.options.get(Number.isFinite(count) ? pluralCategory(tag, count) : "other") ?? node.options.get("other")!;
      out += render(branch, values, tag, Number.isFinite(count) ? count : null);
    } else {
      const raw = values[node.name];
      const branch = node.options.get(String(raw)) ?? node.options.get("other")!;
      out += render(branch, values, tag, pound);
    }
  }
  return out;
}

const compiled = new Map<string, Node[] | null>();

/** Formats `message` with `values` for the Intl tag. Returns null if the message does not parse. */
export function formatMessage(message: string, values: MessageValues | undefined, tag: string): string | null {
  // Fast path: nothing to substitute.
  if (!message.includes("{")) return message;
  let nodes = compiled.get(message);
  if (nodes === undefined) {
    try {
      nodes = parseMessage(message);
    } catch {
      nodes = null;
    }
    if (compiled.size > 4000) compiled.clear();
    compiled.set(message, nodes);
  }
  if (nodes === null) return null;
  return render(nodes, values ?? {}, tag, null);
}

/** Every argument name a message uses (plain, plural or select), for catalogue checks. */
export function messageArguments(message: string): Set<string> {
  const names = new Set<string>();
  const walk = (nodes: Node[]) => {
    for (const node of nodes) {
      if (typeof node === "string" || node.kind === "pound") continue;
      names.add(node.name);
      if (node.kind === "plural" || node.kind === "select") node.options.forEach(walk);
    }
  };
  walk(parseMessage(message));
  return names;
}

/** The rich-text tags a message uses ("<b>Sign in</b>" → b), for catalogue checks. */
export function messageTags(message: string): string[] {
  return [...message.matchAll(/<([a-zA-Z][\w-]*)>/g)].map((match) => match[1]).sort();
}
