import { Fragment, type ReactNode } from "react";

/**
 * Mike's reply as safe React elements (never raw HTML): paragraphs with their
 * line breaks, "-"/"*" bullets, "1." numbered lists, ``` fenced code blocks
 * (whitespace kept, scrolls sideways; an unclosed fence while a reply streams
 * in still renders as code), `inline code` and **bold**.
 */

type Block =
  | { kind: "paragraph"; text: string }
  | { kind: "code"; text: string; lang: string }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; items: string[]; start: number };

const FENCE = /^\s*```\s*([\w+#.-]*)\s*$/;
const FENCE_OPEN = /^\s*```\s*([\w+#.-]*)\s*(.*)$/;
const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBERED = /^\s*(\d{1,3})[.)]\s+(.*)$/;

export function parseMikeMessage(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flushParagraph = () => {
    if (paragraph.length > 0) blocks.push({ kind: "paragraph", text: paragraph.join("\n") });
    paragraph = [];
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const fence = FENCE.exec(line) ?? (line.trimStart().startsWith("```") ? FENCE_OPEN.exec(line) : null);
    if (fence) {
      flushParagraph();
      const code: string[] = [];
      // Text on the opening fence line after the language is code too.
      if (fence[2]) code.push(fence[2]);
      index += 1;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index] ?? "")) {
        code.push(lines[index] ?? "");
        index += 1;
      }
      blocks.push({ kind: "code", text: code.join("\n"), lang: fence[1] ?? "" });
      continue;
    }
    if (line.trim() === "") {
      flushParagraph();
      continue;
    }
    const bullet = BULLET.exec(line);
    if (bullet) {
      flushParagraph();
      const last = blocks[blocks.length - 1];
      if (last?.kind === "ul") last.items.push(bullet[1] ?? "");
      else blocks.push({ kind: "ul", items: [bullet[1] ?? ""] });
      continue;
    }
    const numbered = NUMBERED.exec(line);
    if (numbered) {
      flushParagraph();
      const last = blocks[blocks.length - 1];
      if (last?.kind === "ol") last.items.push(numbered[2] ?? "");
      else blocks.push({ kind: "ol", items: [numbered[2] ?? ""], start: Number(numbered[1]) });
      continue;
    }
    paragraph.push(line);
  }
  flushParagraph();
  return blocks;
}

const INLINE = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;

function inline(text: string): ReactNode {
  const parts = text.split(INLINE);
  if (parts.length === 1) return text;
  return parts.map((part, index) => {
    if (part.length > 2 && part.startsWith("`") && part.endsWith("`")) {
      return <code key={index} className="mike-inline-code">{part.slice(1, -1)}</code>;
    }
    if (part.length > 4 && part.startsWith("**") && part.endsWith("**")) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    return <Fragment key={index}>{part}</Fragment>;
  });
}

export function MikeMessageText({ text, className }: { text: string; className?: string }) {
  const blocks = parseMikeMessage(text);
  // Plain prose (the usual coach reply) stays a single paragraph element, so
  // its text and whitespace are exactly what Mike wrote.
  if (blocks.length === 0) return <p className={className}>{text}</p>;
  if (blocks.length === 1 && blocks[0]!.kind === "paragraph") {
    return <p className={className}>{inline(blocks[0]!.text)}</p>;
  }
  return (
    <div className={`${className ?? ""} mike-rich`.trim()}>
      {blocks.map((block, index) => {
        switch (block.kind) {
          case "code":
            return (
              <pre key={index} className="mike-code-block" tabIndex={0}>
                <code {...(block.lang ? { "data-lang": block.lang } : {})}>{block.text}</code>
              </pre>
            );
          case "ul":
            return <ul key={index} className="mike-list">{block.items.map((item, i) => <li key={i}>{inline(item)}</li>)}</ul>;
          case "ol":
            return <ol key={index} className="mike-list" start={block.start}>{block.items.map((item, i) => <li key={i}>{inline(item)}</li>)}</ol>;
          default:
            return <p key={index} className="mike-paragraph">{inline(block.text)}</p>;
        }
      })}
    </div>
  );
}
