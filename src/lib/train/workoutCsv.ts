import type { WorkoutSource } from "./exportGuides";
import type { SetKind, TypedLoad, WeightUnit } from "./types";

export interface CsvProblem {
  /** Physical line where the record begins, including the header. */
  line: number;
  reason: "header" | "columns" | "date" | "exercise" | "reps" | "weight" | "unit" | "duplicate";
}

export interface ParsedWorkoutSet {
  date: string;
  start: string;
  end: string;
  title: string;
  exercise: string;
  load: TypedLoad | null;
  reps: number;
  kind: SetKind;
  note: string;
  workoutNote: string;
  workoutNumber: string;
  assumedUnit: boolean;
  supersetId?: string;
  rir?: number;
}

/** Quote-aware scanner for comma, tab and Strong's semicolon exports. */
function* records(text: string) {
  const input = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trimEnd();
  const header = input.slice(0, input.indexOf("\n") < 0 ? input.length : input.indexOf("\n"));
  const delimiter = [",", ";", "\t"].sort((a, b) => header.split(b).length - header.split(a).length)[0];
  let line = 1, start = 1, field = "", quoted = false, invalid = false, closed = false;
  let fields: string[] = [];
  for (let i = 0; i <= input.length; i++) {
    const c = input[i] ?? "\n";
    if (c === "\n") line++;
    if (quoted && i < input.length) {
      if (c !== '"') field += c;
      else if (input[i + 1] === '"') { field += c; i++; }
      else { quoted = false; closed = true; }
    } else if (c === delimiter || c === "\n") {
      fields.push(field.trim());
      field = "";
      closed = false;
      if (c === "\n") {
        if (fields.some(Boolean) || quoted) yield { line: start, fields, invalid: invalid || quoted };
        fields = [];
        invalid = false;
        start = line;
      }
    } else if (c === '"' && !field.trim() && !closed) {
      field = "";
      quoted = true;
    } else {
      if (closed && c.trim()) invalid = true;
      field += c;
    }
  }
}

// Keep the source calendar date even for offset timestamps. No locale-dependent Date.parse.
function timestamp(raw: string, order: "MDY" | "DMY") {
  const parts = raw.match(/^(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{1,2} [a-z]+ \d{4})(?:,?[ T]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(am|pm|z|[+-]\d{2}:?\d{2})?)?$/i);
  if (!parts) return;
  const [a, b, c] = parts[1].split(/[-./ ]/);
  let year = +c, day = +a, month = +b;
  if (a.length === 4) { year = +a; day = +c; }
  else if (Number.isNaN(month)) {
    month = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ").indexOf(b.slice(0, 3).toLowerCase()) + 1;
  } else if (month > 12 || (day <= 12 && order === "MDY")) [month, day] = [day, month];
  const suffix = parts[5]?.toUpperCase() ?? "";
  let hour = Number(parts[2] ?? 0);
  const minute = Number(parts[3] ?? 0), second = Number(parts[4] ?? 0);
  if (suffix === "AM" || suffix === "PM") {
    if (hour < 1 || hour > 12) return;
    hour = hour % 12 + (suffix === "PM" ? 12 : 0);
  }
  const value = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (year < 1900 || year > 9998 || value.getUTCMonth() !== month - 1 || value.getUTCDate() !== day ||
    hour > 23 || minute > 59 || second > 59) return;
  const date = value.toISOString().slice(0, 10);
  const instant = /^[+-]|^Z/.test(suffix)
    ? Date.parse(value.toISOString().slice(0, 19) + suffix)
    : new Date(year, month - 1, day, hour, minute, second).getTime();
  if (Number.isFinite(instant)) return { date, instant };
}

function duration(raw: string) {
  const clock = raw.match(/^(\d+):([0-5]\d):([0-5]\d)$/);
  const units = raw.match(/^(?:(\d+)h\s*)?(?:(\d+)m\s*)?(?:(\d+)s)?$/i);
  const parts = clock ?? units;
  const seconds = parts ? Number(parts[1] || 0) * 3600 + Number(parts[2] || 0) * 60 + Number(parts[3] || 0) : Number(raw);
  return seconds > 0 && seconds <= 86400 ? seconds : 0;
}

function setKind(value: string): SetKind {
  switch (value.toLowerCase().replace(/[- _]/g, "")) {
    case "w": case "warmup": return "warmup";
    case "d": case "drop": case "dropset": return "drop";
    case "f": case "failure": return "failure";
    case "myoreps": return "myo-reps";
    case "restpause": return "rest-pause";
    default: return "working";
  }
}

/** Parse strength rows only. Timed/distance rows without reps are reported, never turned into invented sets. */
export function parseWorkoutCsv(source: WorkoutSource, text: string, defaultUnit: WeightUnit, dateOrder: "MDY" | "DMY" = "MDY") {
  const problems: CsvProblem[] = [];
  const sets: ParsedWorkoutSet[] = [];
  const rows = records(text);
  const header = rows.next().value;
  const columns = header?.fields.map(s => s.toLowerCase().replace(/[^a-z0-9#]/g, "")) ?? [];
  const date = source === "hevy" ? "starttime" : "date";
  const exercise = source === "hevy" ? "exercisetitle" : source === "strong" ? "exercisename" : "exercise";
  if (!header || header.invalid || ![date, exercise, "reps"].every(k => columns.includes(k))) {
    problems.push({ line: header?.line ?? 1, reason: "header" });
    return { sets, problems };
  }
  const weight = columns.find(k => /^weight(kgs?|lbs?)?$/.test(k));
  if (!weight && columns.some(k => k.startsWith("weight") && k !== "weightunit")) {
    problems.push({ line: header.line, reason: "unit" });
    return { sets, problems };
  }
  const seen = new Set<string>();
  let previousHevyBlock: string | undefined;
  for (const { line, fields, invalid } of rows) {
    const skip = (reason: CsvProblem["reason"]) => problems.push({ line, reason });
    if (invalid || fields.length > columns.length) { skip("columns"); continue; }
    const field = (key: string) => fields[columns.indexOf(key)] ?? "";
    const start = timestamp(field(date), dateOrder);
    const end = field("endtime") ? timestamp(field("endtime"), dateOrder) : undefined;
    if (!start || (field("endtime") && (!end || end.instant < start.instant))) { skip("date"); continue; }
    const name = field(exercise);
    if (!name) { skip("exercise"); continue; }
    // Hevy numbers sets within an exercise block. A later block of the same
    // lift can legitimately repeat its indices, loads and reps.
    if (source === "hevy") {
      const block = JSON.stringify([start.instant, field("title"), name, field("supersetid")]);
      if (block !== previousHevyBlock) seen.clear();
      previousHevyBlock = block;
    }
    const reps = Number(field("reps"));
    if (!Number.isSafeInteger(reps) || reps <= 0 || reps > 999 || !/^\d+(?:\.0+)?$/.test(field("reps"))) { skip("reps"); continue; }
    const raw = weight ? field(weight).replace(",", ".") : "";
    const amount = Number(raw);
    if (raw && (!/^(?:\d+\.?\d*|\.\d+)$/.test(raw) || !Number.isFinite(amount) || amount > 100000)) {
      skip("weight"); continue;
    }
    const explicit = (field("weightunit") || field("unit") || weight?.slice(6) || "").toLowerCase();
    if (explicit && !/^(kg|lb)s?$/.test(explicit)) { skip("unit"); continue; }
    const unit = explicit ? explicit.startsWith("kg") ? "kg" : "lb" : defaultUnit;
    const title = field("title") || field("workoutname") || field("workout");
    const workoutNumber = field("workout#");
    const index = field("setindex") || field("setorder");
    const kind = setKind(field("settype") || index);
    // FitNotes has no ordinal. Equal consecutive sets there are legitimate.
    if (/^\d+$/.test(index)) {
      const id = JSON.stringify([start.instant, title, workoutNumber, name, index, kind, amount, unit, reps]);
      if (seen.has(id)) { skip("duplicate"); continue; }
      seen.add(id);
    }
    const rpe = Number(field("rpe"));
    sets.push({
      rir: rpe >= 1 && rpe <= 10 ? 10 - rpe : undefined,
      supersetId: field("supersetid") || undefined,
      date: start.date, start: new Date(start.instant).toISOString(),
      end: new Date(end?.instant ?? start.instant + duration(field("duration") || field("workoutduration")) * 1000).toISOString(),
      title, exercise: name, workoutNumber, reps, kind, load: amount ? { amount, unit } : null,
      assumedUnit: amount > 0 && !explicit, note: field("exercisenotes") || field("notes") || field("comment"),
      workoutNote: field("workoutnotes") || field("description"),
    });
  }
  return { sets, problems };
}
