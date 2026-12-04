// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/* M2-R5-DB · static shape check of migration 005 (meal reminders). No database is involved: the SQL is parsed.
 * Production push failed with `column "id" named in key does not exist`: a table-level unique/primary key named a
 * column the table does not have. This test asserts, for every table in the file, that each column named in a
 * table-level PRIMARY KEY / UNIQUE / FOREIGN KEY (local side) and each unique index exists on that table, and that a
 * foreign key's referenced columns, when the referenced table is defined in the same file, form a key of that table
 * (PostgreSQL rejects a foreign key onto columns that are not unique). The parser is deliberately small: it reads
 * `create table public.<name> ( ... )` bodies at paren depth, strips `--` comments, and ignores function bodies. */

const MIGRATION = "supabase/migrations/202611160005_meal_reminders.sql";

interface ParsedTable {
  name: string;
  columns: Set<string>;
  keys: string[][];
  foreignKeys: Array<{ local: string[]; refTable: string; refColumns: string[] }>;
}

function stripLineComments(sql: string): string {
  return sql
    .split("\n")
    .map((line) => {
      const at = line.indexOf("--");
      return at >= 0 ? line.slice(0, at) : line;
    })
    .join("\n");
}

/** Split on commas that are not inside parentheses. */
function splitTopLevel(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of body) {
    if (ch === "(") depth += 1;
    if (ch === ")") depth -= 1;
    if (ch === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function columnList(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim().replace(/\s+(asc|desc)$/i, ""))
    .filter(Boolean);
}

/** The body between the parentheses that open at `openIndex`, honouring nesting. */
function parenBody(sql: string, openIndex: number): string {
  let depth = 0;
  for (let i = openIndex; i < sql.length; i += 1) {
    if (sql[i] === "(") depth += 1;
    if (sql[i] === ")") {
      depth -= 1;
      if (depth === 0) return sql.slice(openIndex + 1, i);
    }
  }
  throw new Error("unbalanced parentheses in migration");
}

function parseTables(sql: string): Map<string, ParsedTable> {
  const tables = new Map<string, ParsedTable>();
  const header = /create table (?:if not exists )?public\.(\w+)\s*\(/gi;
  let match: RegExpExecArray | null;
  while ((match = header.exec(sql)) !== null) {
    const name = match[1];
    const body = parenBody(sql, match.index + match[0].length - 1);
    const table: ParsedTable = { name, columns: new Set(), keys: [], foreignKeys: [] };
    for (const raw of splitTopLevel(body)) {
      // An optional `constraint <name>` prefix does not change what the item is.
      const item = raw.replace(/^constraint\s+\w+\s+/i, "");
      let m = /^(?:primary key|unique)\s*\(([^)]*)\)/i.exec(item);
      if (m) {
        table.keys.push(columnList(m[1]));
        continue;
      }
      m = /^foreign key\s*\(([^)]*)\)\s*references\s+(?:public\.)?(\w+)\s*\(([^)]*)\)/i.exec(item);
      if (m) {
        table.foreignKeys.push({ local: columnList(m[1]), refTable: m[2], refColumns: columnList(m[3]) });
        continue;
      }
      if (/^check\s*\(/i.test(item)) continue;
      // Anything else is a column definition: its first word is the column name.
      const column = /^(\w+)\s/.exec(raw);
      if (column) table.columns.add(column[1].toLowerCase());
    }
    tables.set(name, table);
  }
  return tables;
}

/** Problems found in the table-level keys of `sql`, as readable strings. Empty when the file is consistent. */
function shapeProblems(sql: string): string[] {
  const tables = parseTables(sql);
  const problems: string[] = [];
  const indexRe = /create (?:unique )?index (?:if not exists )?\w+\s+on public\.(\w+)\s*\(([^)]*)\)/gi;
  const indexes: Array<{ table: string; columns: string[] }> = [];
  let m: RegExpExecArray | null;
  while ((m = indexRe.exec(sql)) !== null) {
    if (/create unique index/i.test(m[0])) indexes.push({ table: m[1], columns: columnList(m[2]) });
  }

  for (const table of tables.values()) {
    const has = (column: string) => table.columns.has(column.toLowerCase());
    for (const key of table.keys) {
      for (const column of key) {
        if (!has(column)) problems.push(`${table.name}: key (${key.join(", ")}) names "${column}", which is not a column of ${table.name}`);
      }
    }
    for (const fk of table.foreignKeys) {
      for (const column of fk.local) {
        if (!has(column)) problems.push(`${table.name}: foreign key names "${column}", which is not a column of ${table.name}`);
      }
      const target = tables.get(fk.refTable);
      if (!target) continue; // defined outside this file (for example auth.users)
      for (const column of fk.refColumns) {
        if (!target.columns.has(column.toLowerCase())) {
          problems.push(`${table.name}: references ${fk.refTable}(${fk.refColumns.join(", ")}) but "${column}" is not a column of ${fk.refTable}`);
        }
      }
      const wanted = [...fk.refColumns].sort().join(",");
      const isKey = target.keys.some((key) => [...key].sort().join(",") === wanted);
      if (!isKey) problems.push(`${table.name}: references ${fk.refTable}(${fk.refColumns.join(", ")}), which is not a primary key or unique key of ${fk.refTable}`);
    }
  }

  for (const index of indexes) {
    const table = tables.get(index.table);
    if (!table) continue;
    for (const column of index.columns) {
      if (!table.columns.has(column.toLowerCase())) problems.push(`${index.table}: unique index names "${column}", which is not a column of ${index.table}`);
    }
  }
  return problems;
}

describe("migration 005 · table-level keys name real columns", () => {
  const sql = stripLineComments(readFileSync(join(process.cwd(), MIGRATION), "utf8"));

  it("parses every table the migration creates (the check is not vacuous)", () => {
    const tables = parseTables(sql);
    expect([...tables.keys()].sort()).toEqual(
      [
        "education_entries",
        "reminder_consent_policies",
        "reminder_meals",
        "reminder_occurrence_actions",
        "reminder_occurrences",
        "reminder_outbox",
        "reminder_outbox_attempts",
        "reminder_plans",
        "reminder_preferences",
        "reminder_schedules",
        "timing_constraints",
      ].sort(),
    );
    expect(tables.get("reminder_outbox")?.keys.length).toBeGreaterThan(0);
    expect(tables.get("reminder_outbox")?.foreignKeys.length).toBe(2);
  });

  it("every column named in a table-level PRIMARY KEY, UNIQUE, FOREIGN KEY or unique index exists on its table", () => {
    expect(shapeProblems(sql)).toEqual([]);
  });

  it("reminder_preferences is keyed by owner_id alone (the stale (owner_id, id) constraint is gone)", () => {
    expect(sql).not.toMatch(/reminder_preferences_owner_id_id_key/);
    const preferences = parseTables(sql).get("reminder_preferences");
    expect(preferences?.columns.has("id")).toBe(false);
    expect(preferences?.keys).toEqual([]); // its primary key is inline on owner_id
  });

  it("the checker does catch the production failure (a key naming a missing column)", () => {
    const broken = `
      create table public.demo (
        owner_id uuid primary key,
        constraint demo_owner_id_id_key unique (owner_id, id)
      );`;
    expect(shapeProblems(broken)).toEqual([expect.stringContaining('names "id"')]);
  });
});
