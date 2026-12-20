import { byId, canComplete, newLift, newRow, type Draft } from "./workout";
import { unitLabel } from "./units";
import type { Exercise, SetKind, TypedLoad, WeightUnit } from "./types";

/**
 * Deterministic natural-language parser for typed strength workouts.
 *
 * Examples that parse:
 *   bench press 100kg 3x5
 *   squat 140 3x5            (unitless weight, workout unit applies)
 *   bench: 100x5, 100x5
 *   seated cable row 5 reps for 3 sets @ 60kg
 *   push-ups 3x15
 *   pull-ups +10kg 3x8
 *
 * Safety rules (user control, no surprises):
 * - All-or-nothing: any error returns `draft: null`. A valid line never
 *   rescues an invalid one, and nothing is written anywhere by this module.
 * - Unknown exercises are rejected (with suggestions in the message); the
 *   parser never invents a custom exercise.
 * - Ambiguous exercises are rejected with the candidate names, e.g.
 *   "incline press", "leg curl", "rdl", "row". A few conventional defaults
 *   are accepted as aliases ("bench", "squat", "deadlift", "ohp", "bp").
 * - Ranges ("3x5-8", "100-110kg", "8 to 10 reps") are rejected: a completed
 *   row needs one exact weight and one exact rep count, so the parser never
 *   picks the bottom, top or middle of a range for the person.
 * - Weights are stored exactly as typed, in the unit typed (or the workout
 *   unit when none is given). Amounts are never converted.
 * - "3x5" means 3 sets of 5 reps. A unitless "100x5" (first number over 10)
 *   means 100 (workout unit) for 5 reps, one set. An explicit unit always
 *   disambiguates: "20kg x 5" is a weight, "5 x 20kg" is reps at a weight.
 * - Bare number lists are reps at the current weight ("100kg 5,5,5"). With
 *   no weight yet, a loaded exercise reads the first bare number of 10 or
 *   more as the weight ("bench 100 5,5") and anything unresolved at the end
 *   is an error rather than a guess.
 */

interface SetSpec {
  weight?: TypedLoad;
  reps: number;
  kind: SetKind;
}

interface LiftEntry {
  exercise: Exercise;
  specs: SetSpec[];
}

/* ── Exercise name index ──────────────────────────────────────────────── */

const ALIASES: Record<string, string[]> = {
  "barbell-bench-press": ["bench", "bench press", "bp", "bb bench", "bb bench press"],
  "barbell-back-squat": ["squat", "back squat", "barbell squat", "bb squat"],
  "barbell-front-squat": ["front squat", "bb front squat"],
  "kettlebell-front-squat": ["kb front squat"],
  "barbell-deadlift": ["deadlift", "dl"],
  "barbell-overhead-press": ["ohp", "overhead press", "military press", "bb overhead press"],
  "dumbbell-bench-press": ["db press", "dumbbell press", "db bench", "db bench press"],
  "seated-dumbbell-shoulder-press": ["db shoulder press", "dumbbell shoulder press", "db ohp"],
  "kettlebell-overhead-press": ["kb press", "kb overhead press"],
  "lat-pulldown": ["pulldown", "lat pull down"],
  "pull-up": ["pullup", "pull up"],
  "chin-up": ["chinup", "chin up"],
  "push-up": ["pushup", "push up"],
  "parallel-bar-dip": ["dip", "dips", "parallel bar dip"],
  "dumbbell-bicep-curl": ["bicep curl", "db curl", "dumbbell curl", "db bicep curl"],
  "cable-bicep-curl": ["cable curl"],
  "ez-bar-curl": ["ez curl"],
  "cable-triceps-pushdown": ["tricep pushdown", "triceps pushdown", "pushdown"],
  "ez-bar-skullcrusher": ["skullcrusher", "skull crusher"],
  "pec-deck-fly": ["pec deck"],
  "goblet-squat": ["goblet"],
  "bulgarian-split-squat": ["bulgarian"],
  "dumbbell-rdl": ["db rdl", "dumbbell rdl", "db romanian deadlift"],
  "barbell-rdl": ["bb rdl", "barbell rdl"],
  "single-leg-dumbbell-rdl": ["single leg rdl"],
  "trap-bar-deadlift": ["trap deadlift", "hex deadlift", "hex bar deadlift"],
  "kettlebell-swing": ["kb swing"],
  "seated-cable-row": ["cable row"],
  "barbell-bent-over-row": ["bent over row", "bb row"],
  "incline-dumbbell-press": ["incline db press", "incline dumbbell bench press"],
  "smith-machine-incline-press": ["smith incline bench press"],
  "close-grip-bench-press": ["close grip bench"],
  "arnold-press": ["arnold"],
  "landmine-press": ["landmine"],
  "face-pull": ["face pull"],
  "cable-crunch": ["crunch"],
  "cable-woodchop": ["woodchop"],
  "ab-wheel-rollout": ["ab wheel", "ab rollout"],
  "band-pull-apart": ["pull apart"],
  "cable-pull-through": ["pull through"],
  "t-bar-row": ["tbar row"],
  "dead-bug": ["deadbug"],
  "farmers-walk": ["farmer walk", "farmers walk"],
  "back-extension": ["back extension"],
};

/** Shorthands that genuinely name several catalog lifts: always ambiguous. */
const AMBIGUOUS_PHRASES: Record<string, string[]> = {
  "shoulder press": ["seated-dumbbell-shoulder-press", "barbell-overhead-press", "machine-shoulder-press"],
  "hamstring curl": ["seated-leg-curl", "lying-leg-curl"],
  "lateral raise": ["dumbbell-lateral-raise", "cable-lateral-raise", "machine-lateral-raise"],
};

const EXPANSIONS: Record<string, string> = {
  db: "dumbbell",
  bb: "barbell",
  kb: "kettlebell",
  bw: "bodyweight",
};

const UNIT_WORDS: Record<string, WeightUnit> = {
  kg: "kg", kgs: "kg", kilo: "kg", kilos: "kg", kilogram: "kg", kilograms: "kg",
  lb: "lb", lbs: "lb", pound: "lb", pounds: "lb",
};

interface IndexEntry {
  exercise: Exercise;
  phrases: string[];
  tokenSets: Set<string>[];
}

interface WorkoutIndex {
  entries: IndexEntry[];
  phraseMap: Map<string, string[]>;
  phrasesSorted: string[];
}

let indexCache: { key: string; index: WorkoutIndex } | null = null;

function expandToken(token: string): string {
  return EXPANSIONS[token] ?? token;
}

function singularToken(word: string): string {
  if (word.length <= 2) return word;
  if (["this", "plus", "yes", "gas"].includes(word)) return word;
  if (word.length > 3 && /ies$/.test(word)) return word.slice(0, -3) + "y";
  if (/((ss|ch|sh|x|z)es)$/.test(word)) return word.slice(0, -2);
  if (word.endsWith("s") && !word.endsWith("ss") && !word.endsWith("us")) return word.slice(0, -1);
  return word;
}

function normalizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/'/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map(singularToken);
}

function normalizePhrase(text: string): string {
  return normalizeWords(text).join(" ");
}

/** Lowercased parse text: punctuation kept only where the grammar needs it. */
function normalizeSegment(raw: string): string {
  let s = raw.toLowerCase();
  s = s.replace(/[’‘`´]/g, "'").replace(/'/g, "");
  s = s.replace(/[×✕✖*]/g, "x");
  s = s.replace(/[–—]/g, "-");
  s = s.replace(/[^a-z0-9\s.,:+@()/-]/g, " ");
  // Hyphenated names read as separate words ("push-up" → "push up"); digit
  // hyphens stay so ranges like "5-8" are still caught below.
  s = s.replace(/([a-z])-([a-z])/g, "$1 $2");
  // Decimal comma before a unit: "62,5kg" → "62.5kg" (reps lists keep commas).
  s = s.replace(/(\d),(\d{1,2})(?=\s*(?:kg|kgs|kilos?|kilograms?|lbs?|pounds?)\b)/g, "$1.$2");
  s = s.replace(/\s+/g, " ").trim();
  // Singularise standalone words so "squats"/"curls"/"sets" match "squat"/"curl"/"set".
  return s.replace(/[a-z]+/g, singularToken);
}

function getIndex(): WorkoutIndex {
  const key = [...byId.keys()].join(",");
  if (indexCache?.key === key) return indexCache.index;

  const entries: IndexEntry[] = [];
  const phraseMap = new Map<string, string[]>();
  const addPhrase = (phrase: string, id: string) => {
    if (!phrase) return;
    const ids = phraseMap.get(phrase) ?? [];
    if (!ids.includes(id)) ids.push(id);
    phraseMap.set(phrase, ids);
  };

  for (const exercise of byId.values()) {
    const phrases = new Set<string>();
    const add = (raw: string) => {
      const phrase = normalizePhrase(raw);
      if (phrase) phrases.add(phrase);
    };
    add(exercise.name);
    add(exercise.id.replace(/-/g, " "));
    for (const alias of ALIASES[exercise.id] ?? []) add(alias);
    for (const phrase of phrases) addPhrase(phrase, exercise.id);
    const tokenSets = [...phrases].map((p) => new Set(p.split(" ").map(expandToken)));
    entries.push({ exercise, phrases: [...phrases], tokenSets });
  }
  for (const [phrase, ids] of Object.entries(AMBIGUOUS_PHRASES)) {
    const normalized = normalizePhrase(phrase);
    for (const id of ids) if (byId.has(id)) addPhrase(normalized, id);
  }

  const index: WorkoutIndex = {
    entries,
    phraseMap,
    phrasesSorted: [...phraseMap.keys()].sort((a, b) => b.length - a.length || (a < b ? -1 : 1)),
  };
  indexCache = { key, index };
  return index;
}

/* ── Suggestions ──────────────────────────────────────────────────────── */

function levenshtein(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

const SUGGEST_STOPWORDS = new Set([
  "kg", "kgs", "kilo", "kilos", "kilogram", "kilograms", "lb", "lbs", "pound", "pounds",
  "set", "sets", "rep", "reps", "x", "at", "for", "of", "and", "the", "a", "an",
  "each", "per", "across", "warmup", "did", "done", "completed",
]);

function suggestionTokens(text: string): string[] {
  return normalizeSegment(text)
    .split(" ")
    .filter((w) => /^[a-z][a-z-]*$/.test(w) && !SUGGEST_STOPWORDS.has(w))
    .map((w) => w.split("-").join(" "))
    .flatMap((w) => w.split(" "))
    .filter(Boolean)
    .map((w) => singularToken(expandToken(w)))
    .filter((w) => !SUGGEST_STOPWORDS.has(w));
}

export function suggestExercises(text: string): string[] {
  if (typeof text !== "string") return [];
  const tokens = suggestionTokens(text);
  if (!tokens.length) return [];
  const phrase = tokens.join(" ");
  const { entries } = getIndex();

  const scored: { name: string; tier: number; order: number }[] = [];
  entries.forEach((entry, order) => {
    let tier: number | undefined;
    const consider = (t: number) => { tier = tier === undefined ? t : Math.min(tier, t); };
    for (const p of entry.phrases) {
      const pTokens = p.split(" ");
      if (p === phrase) consider(0);
      else if (p.startsWith(phrase + " ") || phrase.startsWith(p + " ")) consider(1);
      else if (tokens.every((t) => pTokens.includes(t) || pTokens.includes(expandToken(t)))) consider(2);
      else if (p.includes(phrase)) consider(3);
      else if (tokens.every((t) => t.length >= 2 && pTokens.some((pt) => pt.startsWith(t) || expandToken(pt).startsWith(t)))) consider(4);
      else if (tokens.every((t) => t.length >= 4 && pTokens.some((pt) => levenshtein(t, pt) <= (t.length >= 7 ? 2 : 1)))) consider(5);
    }
    if (tier !== undefined) scored.push({ name: entry.exercise.name, tier, order });
  });

  return scored
    .sort((a, b) => a.tier - b.tier || a.order - b.order)
    .slice(0, 8)
    .map((s) => s.name);
}

/* ── Remainder tokenizer ──────────────────────────────────────────────── */

type Tok =
  | { k: "num"; v: number; raw: string; unit?: WeightUnit }
  | { k: "unit"; unit: WeightUnit }
  | { k: "word"; w: string }
  | { k: "sep"; c: "@" | "+" };

const UNIT_RE = /^(kilograms?|kilos?|kgs?|pounds?|lbs?|lb|kg)/;

function matchUnitAt(s: string, at: number): { unit: WeightUnit; len: number } | undefined {
  const m = UNIT_RE.exec(s.slice(at));
  if (!m) return undefined;
  const after = s[at + m[0].length];
  const afterNext = s[at + m[0].length + 1];
  if (after !== undefined && /[a-z]/.test(after) && !(after === "x" && afterNext !== undefined && /\d/.test(afterNext))) {
    return undefined;
  }
  const word = m[0];
  const unit = UNIT_WORDS[word] ?? (word.startsWith("k") ? "kg" : "lb");
  return { unit, len: word.length };
}

function tokenizeRemainder(s: string, errors: string[], label: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch) || ch === "," || ch === ":" || (ch === "." && !/\d/.test(s[i + 1] ?? "")) || ch === "-") { i++; continue; }
    if (ch === "@" || ch === "+") { toks.push({ k: "sep", c: ch }); i++; continue; }
    if (/\d/.test(ch) || (ch === "." && i + 1 < s.length && /\d/.test(s[i + 1]))) {
      const m = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?|^\d+(?:\.\d+)?|^\.\d+/.exec(s.slice(i));
      if (!m) { i++; continue; }
      const raw = m[0];
      const value = parseFloat(raw.replace(/,/g, ""));
      let j = i + raw.length;
      let k = j;
      while (k < s.length && s[k] === " ") k++;
      const unitMatch = matchUnitAt(s, k);
      let unit: WeightUnit | undefined;
      if (unitMatch) {
        unit = unitMatch.unit;
        j = k + unitMatch.len;
      } else if (j < s.length && /[a-z]/.test(s[j]) && s[j] !== "x") {
        const letters = /^[a-z]+/.exec(s.slice(j))![0];
        errors.push(`${label}: unknown unit "${letters}" after ${raw} — use kg or lbs`);
        j += letters.length;
      }
      toks.push({ k: "num", v: value, raw, unit });
      i = j;
      continue;
    }
    if (/[a-z]/.test(ch)) {
      const m = /^[a-z]+(?:-[a-z]+)*/.exec(s.slice(i))!;
      const w = m[0];
      i += w.length;
      const unit = UNIT_WORDS[w];
      if (unit) toks.push({ k: "unit", unit });
      else toks.push({ k: "word", w });
      continue;
    }
    errors.push(`${label}: couldn't understand "${ch}"`);
    i++;
  }
  return toks;
}

/* ── Set-spec scanner ─────────────────────────────────────────────────── */

interface ScanResult {
  specs: SetSpec[];
  errors: string[];
}

function parseSetSpecs(
  exercise: Exercise,
  remainder: string,
  defaultUnit: WeightUnit,
  initialWeight?: TypedLoad,
): ScanResult {
  const label = exercise.name;
  const errors: string[] = [];
  const bodyweight = exercise.loadKind === "bodyweight";
  const bodyweightPlus = exercise.loadKind === "bodyweight-plus";

  if (/\d+(?:\.\d+)?\s*(?:-)\s*\d+/.test(remainder) || /\d+(?:\.\d+)?\s+to\s+\d+/.test(remainder)) {
    return { specs: [], errors: [`${label}: ranges aren't exact — type one weight and one rep count per set`] };
  }
  if (/-\s*\.?\d/.test(remainder)) return { specs: [], errors: [label + ": enter positive values."] };
  if (/\.\.\./.test(remainder)) {
    return { specs: [], errors: [`${label}: that looks unfinished — finish the sets or remove the trailing dots`] };
  }

  const toks = tokenizeRemainder(remainder, errors, label);
  if (errors.length) return { specs: [], errors };

  const specs: SetSpec[] = [];
  let currentWeight: TypedLoad | undefined = initialWeight ? { ...initialWeight } : undefined;
  let lastWeightOnlyAssignAt = -1;
  let pendingKind: SetKind | undefined;
  let pendingUnit: WeightUnit | undefined;
  let pendingPlus = false;
  let expectWeight = false;
  let bodyweightErrorDone = false;

  const wordAt = (idx: number, ...words: string[]): boolean => {
    const t = toks[idx];
    return !!t && t.k === "word" && words.includes(t.w);
  };
  const sepAt = (idx: number, c: "@" | "+"): boolean => {
    const t = toks[idx];
    return !!t && t.k === "sep" && t.c === c;
  };

  function makeWeight(amount: number, unit?: WeightUnit): TypedLoad | undefined {
    if (bodyweight) {
      if (!bodyweightErrorDone) {
        errors.push(`${label} is bodyweight, so it needs no weight — remove the weight or pick a weighted exercise`);
        bodyweightErrorDone = true;
      }
      return undefined;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      errors.push(`${label}: weight must be more than 0 (got ${amount})`);
      return undefined;
    }
    return { amount, unit: unit ?? defaultUnit };
  }

  function emit(weight: TypedLoad | undefined, repsRaw: number): void {
    if (!Number.isInteger(repsRaw) || repsRaw < 1 || repsRaw > 999) {
      errors.push(`${label}: reps must be a whole number from 1 to 999 (got ${repsRaw})`);
      return;
    }
    specs.push({ weight: weight ? { ...weight } : undefined, reps: repsRaw, kind: pendingKind ?? "working" });
  }

  function emitScheme(weight: TypedLoad | undefined, setsRaw: number, repsRaw: number): void {
    if (!Number.isInteger(setsRaw) || setsRaw < 1 || setsRaw > 50) {
      errors.push(`${label}: sets must be a whole number from 1 to 50 (got ${setsRaw})`);
      return;
    }
    for (let n = 0; n < setsRaw; n++) emit(weight, repsRaw);
  }

  function consumeUnitToken(j: number, existing?: WeightUnit): { unit?: WeightUnit; j: number } {
    const t = toks[j];
    if (t?.k === "unit") {
      if (existing && existing !== t.unit) errors.push(`${label}: two different units on one weight`);
      return { unit: existing ?? t.unit, j: j + 1 };
    }
    return { unit: existing, j };
  }

  function assignWeightOnly(amount: number, unit?: WeightUnit): void {
    const w = makeWeight(amount, unit);
    if (w) {
      currentWeight = w;
      lastWeightOnlyAssignAt = specs.length;
    }
  }

  /** An "@100kg" / "at 100kg" straight after a pattern belongs to those sets. */
  function consumeTrailingWeight(start: number): void {
    let j = pos;
    let glue = false;
    if (sepAt(j, "@") || wordAt(j, "at", "for")) { glue = true; j++; }
    if (!glue || toks[j]?.k !== "num") return;
    const nt = toks[j] as Extract<Tok, { k: "num" }>;
    const taken = consumeUnitToken(j + 1, nt.unit);
    const w = makeWeight(nt.v, taken.unit);
    pos = taken.j;
    const emitted = specs.slice(start);
    if (!emitted.length || !w) return;
    if (emitted.every((s) => !s.weight)) {
      for (const s of emitted) s.weight = { ...w };
      currentWeight = w;
      lastWeightOnlyAssignAt = -1;
    } else if (emitted.every((s) => s.weight && s.weight.amount === w.amount && s.weight.unit === w.unit)) {
      currentWeight = w;
      lastWeightOnlyAssignAt = -1;
    } else {
      errors.push(`${label}: two different weights for the same sets`);
      currentWeight = w;
      lastWeightOnlyAssignAt = -1;
    }
  }

  function clearPending(): void {
    pendingKind = undefined;
    pendingPlus = false;
    pendingUnit = undefined;
  }

  function handleBareSeq(seq: Extract<Tok, { k: "num" }>[], pf: boolean): void {
    if (bodyweight) {
      for (const n of seq) emit(undefined, n.v);
      return;
    }
    const first = seq[0];
    if (pf || !Number.isInteger(first.v)) {
      if (seq.length === 1) {
        assignWeightOnly(first.v, undefined);
        return;
      }
      const w = makeWeight(first.v, undefined);
      for (const n of seq.slice(1)) emit(w, n.v);
      if (w) { currentWeight = w; lastWeightOnlyAssignAt = -1; }
      return;
    }
    if (seq.some((n) => !Number.isInteger(n.v))) {
      errors.push(`${label}: reps must be whole numbers`);
      return;
    }
    if (currentWeight) {
      if (seq.length >= 2 && seq[0].v > 50 && seq[1].v <= 30) {
        const w = makeWeight(seq[0].v, undefined);
        for (const n of seq.slice(1)) emit(w, n.v);
        if (w) { currentWeight = w; lastWeightOnlyAssignAt = -1; }
        return;
      }
      if (seq.length === 1 && seq[0].v > 100 && !bodyweightPlus) {
        errors.push(`${label}: "${seq[0].raw}" could be a weight or reps — add a unit or write the reps plainly`);
        return;
      }
      for (const n of seq) emit(currentWeight, n.v);
      return;
    }
    if (bodyweightPlus) {
      for (const n of seq) emit(undefined, n.v);
      return;
    }
    // Loaded exercise, no weight yet: a leading number of 10+ with reps after
    // it is the weight; anything else stays weightless and is rejected below
    // unless a later "@weight" or trailing weight resolves it.
    if (seq.length >= 2 && seq[0].v >= 10) {
      const w = makeWeight(seq[0].v, undefined);
      for (const n of seq.slice(1)) emit(w, n.v);
      if (w) { currentWeight = w; lastWeightOnlyAssignAt = -1; }
      return;
    }
    for (const n of seq) emit(undefined, n.v);
  }

  let pos = 0;
  while (pos < toks.length) {
    const t = toks[pos];

    if (t.k === "sep" && t.c === "+") { pendingPlus = true; pos++; continue; }
    if (t.k === "sep" && t.c === "@") { expectWeight = true; pos++; continue; }

    if (expectWeight) {
      if (t.k !== "num") {
        errors.push(`${label}: "@" must be followed by a weight`);
        expectWeight = false;
        continue;
      }
      const taken = consumeUnitToken(pos + 1, t.unit ?? pendingUnit);
      pendingUnit = undefined;
      pendingPlus = false;
      assignWeightOnly(t.v, taken.unit);
      pos = taken.j;
      expectWeight = false;
      continue;
    }

    if (t.k === "unit") {
      if (pendingUnit) errors.push(`${label}: two units in a row`);
      pendingUnit = t.unit;
      pos++;
      continue;
    }

    if (t.k === "word") {
      const w = t.w;
      if (w === "warmup" || w === "warm-up" || w === "warm") { pendingKind = "warmup"; pos++; continue; }
      if (w === "bw" || w === "bodyweight") { pos++; continue; }
      if (w === "and" || w === "then" || w === "also") { pos++; continue; }
      if (["at", "for", "of", "per", "each", "across"].includes(w)) {
        const nt = toks[pos + 1];
        if (nt?.k === "num" || nt?.k === "unit") { pos++; continue; }
        errors.push(`${label}: unexpected "${w}"`);
        pos++;
        continue;
      }
      if (w === "x") {
        const nt = toks[pos + 1];
        if (nt?.k === "num") {
          if (nt.unit || pendingUnit) errors.push(`${label}: reps can't have a unit`);
          else emit(currentWeight, nt.v);
          pos += 2;
          clearPending();
          continue;
        }
        errors.push(`${label}: incomplete "x" — add reps after x`);
        pos++;
        continue;
      }
      if (w === "set" || w === "sets" || w === "rep" || w === "reps") {
        errors.push(`${label}: unexpected "${w}"`);
        pos++;
        continue;
      }
      errors.push(`${label}: couldn't understand "${w}"`);
      pos++;
      continue;
    }

    // Number token: pick a pattern by what follows it.
    if (t.k !== "num") continue;
    const n1 = t;
    const pu = pendingUnit;
    pendingUnit = undefined;
    const pf = pendingPlus;
    pendingPlus = false;
    const u1 = n1.unit ?? pu;

    // "<n> sets of <m> [reps]"
    if (wordAt(pos + 1, "set", "sets")) {
      if (u1) {
        errors.push(`${label}: a weight can't come before "sets" like that`);
        pos += 2;
        clearPending();
        continue;
      }
      let j = pos + 2;
      while (wordAt(j, "of", "for", "at", "x", "per", "across")) j++;
      const n2 = toks[j];
      if (n2?.k !== "num") {
        errors.push(`${label}: "${n1.raw} sets" needs a rep count after it`);
        pos = j;
        clearPending();
        continue;
      }
      if (n2.unit) errors.push(`${label}: reps can't have a unit`);
      j++;
      if (wordAt(j, "rep", "reps")) j++;
      pos = j;
      const start = specs.length;
      emitScheme(currentWeight, n1.v, n2.v);
      consumeTrailingWeight(start);
      clearPending();
      continue;
    }

    // "<m> reps ..."
    if (wordAt(pos + 1, "rep", "reps")) {
      if (u1) {
        errors.push(`${label}: reps can't have a unit`);
        pos += 2;
        clearPending();
        continue;
      }
      let j = pos + 2;
      let k = j;
      if (sepAt(k, "@") || wordAt(k, "for", "across", "x")) k++;
      if (toks[k]?.k === "num" && wordAt(k + 1, "set", "sets")) {
        const count = (toks[k] as Extract<Tok, { k: "num" }>).v;
        pos = k + 2;
        const start = specs.length;
        emitScheme(currentWeight, count, n1.v);
        consumeTrailingWeight(start);
        clearPending();
        continue;
      }
      let glue = false;
      k = j;
      if (sepAt(k, "@") || wordAt(k, "at", "for")) { glue = true; k++; }
      if (glue && toks[k]?.k === "num") {
        const wt = toks[k] as Extract<Tok, { k: "num" }>;
        const taken = consumeUnitToken(k + 1, wt.unit);
        const w = makeWeight(wt.v, taken.unit);
        const start = specs.length;
        emit(w, n1.v);
        if (w) { currentWeight = w; lastWeightOnlyAssignAt = -1; }
        pos = taken.j;
        void start;
        clearPending();
        continue;
      }
      pos = j;
      const start = specs.length;
      emit(currentWeight, n1.v);
      consumeTrailingWeight(start);
      clearPending();
      continue;
    }

    // "<a> x <b> ..."
    if (wordAt(pos + 1, "x")) {
      const n2 = toks[pos + 2];
      if (n2?.k !== "num") {
        errors.push(`${label}: incomplete "${n1.raw}x" — add a number after x`);
        pos += 2;
        clearPending();
        continue;
      }
      const u2 = n2.unit;
      let j = pos + 3;
      if (wordAt(j, "set", "sets") && !u1 && !u2) {
        j++;
        pos = j;
        const start = specs.length;
        emitScheme(currentWeight, n2.v, n1.v);
        consumeTrailingWeight(start);
        clearPending();
        continue;
      }
      if (wordAt(j, "rep", "reps")) j++;
      pos = j;
      const start = specs.length;
      if (u1 && u2) {
        errors.push(`${label}: "${n1.raw}x${n2.raw}" has a unit on both sides`);
      } else if (u1) {
        const w = makeWeight(n1.v, u1);
        emit(w, n2.v);
        if (w) { currentWeight = w; lastWeightOnlyAssignAt = -1; }
      } else if (u2) {
        const w = makeWeight(n2.v, u2);
        emit(w, n1.v);
        if (w) { currentWeight = w; lastWeightOnlyAssignAt = -1; }
      } else if (pf) {
        const w = makeWeight(n1.v, undefined);
        emit(w, n2.v);
        if (w) { currentWeight = w; lastWeightOnlyAssignAt = -1; }
      } else if (Number.isInteger(n1.v) && n1.v >= 1 && n1.v <= 10) {
        emitScheme(currentWeight, n1.v, n2.v);
      } else if (n1.v > 0) {
        const w = makeWeight(n1.v, undefined);
        emit(w, n2.v);
        if (w) { currentWeight = w; lastWeightOnlyAssignAt = -1; }
      }
      consumeTrailingWeight(start);
      clearPending();
      continue;
    }

    // "<weight><unit> ..."
    if (u1) {
      const n2 = toks[pos + 1];
      const followsScheme = n2?.k === "num" && (wordAt(pos + 2, "x") || wordAt(pos + 2, "set", "sets"));
      if (n2?.k === "num" && !followsScheme) {
        if (n2.unit) {
          errors.push(`${label}: two weights in a row (${n1.raw} and ${n2.raw})`);
          pos += 2;
          clearPending();
          continue;
        }
        let j = pos + 2;
        if (wordAt(j, "rep", "reps")) j++;
        pos = j;
        const w = makeWeight(n1.v, u1);
        const start = specs.length;
        emit(w, n2.v);
        if (w) { currentWeight = w; lastWeightOnlyAssignAt = -1; }
        consumeTrailingWeight(start);
        clearPending();
        continue;
      }
      pos++;
      assignWeightOnly(n1.v, u1);
      continue;
    }

    // Bare number(s). A big bare number right before a scheme is its weight.
    const n2 = toks[pos + 1];
    const nextStartsPattern = n2?.k === "num" && !n2.unit && toks[pos + 2]?.k !== "unit" &&
      (wordAt(pos + 2, "x") || wordAt(pos + 2, "set", "sets") || wordAt(pos + 2, "rep", "reps"));
    if (nextStartsPattern && !bodyweight && (pf || n1.v > 30)) {
      pos++;
      assignWeightOnly(n1.v, undefined);
      continue;
    }
    const seq: Extract<Tok, { k: "num" }>[] = [n1];
    let j = pos + 1;
    while (j < toks.length) {
      const cand = toks[j];
      if (cand.k !== "num" || cand.unit || toks[j + 1]?.k === "unit") break;
      if (wordAt(j + 1, "x") || wordAt(j + 1, "set", "sets") || wordAt(j + 1, "rep", "reps")) break;
      seq.push(cand);
      j++;
    }
    pos = j;
    const start = specs.length;
    handleBareSeq(seq, pf);
    consumeTrailingWeight(start);
    clearPending();
  }

  if (pendingUnit) errors.push(`${label}: a unit with no number after it`);
  if (expectWeight) errors.push(`${label}: "@" must be followed by a weight`);
  if (pendingKind) errors.push(`${label}: "warmup" with no set after it`);
  if (pendingPlus) errors.push(`${label}: "+" with no weight after it`);

  if (!specs.length) {
    errors.push(`${label}: no sets found — add reps, for example "3x5"`);
    return { specs, errors };
  }
  if (specs.length > 100) errors.push(`${label}: too many sets in one exercise`);

  // A trailing lone weight either completes weightless sets before it
  // ("bench 3x5 100kg") or is dangling and rejected ("bench 100x5 90kg" is
  // already complete, so a second weight with no reps is an error).
  if (lastWeightOnlyAssignAt === specs.length) {
    if (specs.some((s) => !s.weight) && currentWeight) {
      for (const s of specs) if (!s.weight) s.weight = { ...currentWeight };
    } else if (!bodyweight) {
      errors.push(`${label}: a weight at the end has no reps or sets after it`);
    }
  }

  if (!bodyweight && !bodyweightPlus && specs.some((s) => !s.weight)) {
    errors.push(`${label}: add a weight, for example "${label.toLowerCase()} 100${unitLabel(defaultUnit)} 3x5"`);
  }

  return { specs, errors };
}

/* ── Segment handling ─────────────────────────────────────────────────── */

interface ParseCtx {
  index: WorkoutIndex;
  unit: WeightUnit;
  entries: LiftEntry[];
  errors: string[];
  lastEntry: LiftEntry | null;
}

function boundaryAfter(seg: string, end: number): boolean {
  if (end >= seg.length) return true;
  return !/[a-z]/.test(seg[end]);
}

function matchPhrasePrefix(seg: string, ctx: ParseCtx): { exercise: Exercise; rest: string } | { ambiguous: string[] } | null {
  for (const phrase of ctx.index.phrasesSorted) {
    if (seg === phrase || (seg.startsWith(phrase) && boundaryAfter(seg, phrase.length))) {
      const ids = ctx.index.phraseMap.get(phrase)!;
      if (ids.length > 1) {
        return { ambiguous: ids.map((id) => byId.get(id)?.name ?? id) };
      }
      const exercise = byId.get(ids[0]);
      if (!exercise) return null;
      return { exercise, rest: seg.slice(phrase.length) };
    }
  }
  return null;
}

function headTokens(seg: string): { head: string; headEnd: number } {
  const found = seg.search(/[0-9:@]/);
  const headEnd = found === -1 ? seg.length : found;
  return { head: seg.slice(0, headEnd).trim(), headEnd };
}

function ambiguousMessage(what: string, names: string[]): string {
  const shown = names.slice(0, 5).join(", ") + (names.length > 5 ? `, and ${names.length - 5} more` : "");
  return `"${what}" could be ${shown} — add a qualifier (for example dumbbell, barbell, cable or machine)`;
}

function processSingleSegment(ctx: ParseCtx, rawSeg: string): void {
  let seg = rawSeg.replace(/^[\s,:;-]+/, "").replace(/[\s,:;-]+$/, "").trim();
  seg = seg.replace(/^\d{1,3}[.)]\s+/, "");
  while (/^(did|done|completed|complete|finished|finish|and|then)\s+/.test(seg)) {
    seg = seg.replace(/^(did|done|completed|complete|finished|finish|and|then)\s+/, "");
  }
  let warmupPrefix = false;
  while (/^(warmup|warm up)\s+/.test(seg)) {
    seg = seg.replace(/^(warmup|warm up)\s+/, "");
    warmupPrefix = true;
  }
  if (!seg) return;

  const finish = (exercise: Exercise, remainder: string, initialWeight?: TypedLoad) => {
    const { specs, errors } = parseSetSpecs(exercise, warmupPrefix ? `warmup${remainder}` : remainder, ctx.unit, initialWeight);
    if (errors.length) {
      ctx.errors.push(...errors);
      ctx.lastEntry = null;
      return;
    }
    const entry: LiftEntry = { exercise, specs };
    ctx.entries.push(entry);
    ctx.lastEntry = entry;
  };

  const prefix = matchPhrasePrefix(seg, ctx);
  if (prefix) {
    if ("ambiguous" in prefix) {
      ctx.errors.push(ambiguousMessage(seg.split(/\s|:/)[0], prefix.ambiguous));
      ctx.lastEntry = null;
      return;
    }
    finish(prefix.exercise, prefix.rest);
    return;
  }

  const { head, headEnd } = headTokens(seg);
  const digitStart = /[0-9]/.test(seg[0]) || seg[0] === "+" || seg[0] === "@" ||
    (seg[0] === "x" && (/\d/.test(seg[1] ?? "") || seg[1] === " "));

  if (digitStart || !head) {
    if (!ctx.lastEntry) {
      ctx.errors.push(`Sets with no exercise: "${seg.slice(0, 60)}" — name the exercise first`);
      return;
    }
    const target = ctx.lastEntry;
    const lastWeight = [...target.specs].reverse().find((s) => s.weight)?.weight;
    const { specs, errors } = parseSetSpecs(target.exercise, warmupPrefix ? `warmup ${seg}` : seg, ctx.unit, lastWeight ? { ...lastWeight } : undefined);
    if (errors.length) {
      ctx.errors.push(...errors);
      ctx.lastEntry = null;
      return;
    }
    target.specs.push(...specs);
    return;
  }

  const tokens = head.split(/\s+/).filter((w) => w && !["the", "a", "an"].includes(w)).map(expandToken);
  const matches = ctx.index.entries.filter((entry) =>
    entry.tokenSets.some((set) => tokens.every((t) => set.has(t))),
  );

  if (matches.length === 1) {
    finish(matches[0].exercise, seg.slice(headEnd));
    return;
  }
  if (matches.length > 1) {
    ctx.errors.push(ambiguousMessage(head, matches.map((m) => m.exercise.name)));
    ctx.lastEntry = null;
    return;
  }

  const suggestions = suggestExercises(head).slice(0, 3);
  ctx.errors.push(
    `Unknown exercise "${head}"${suggestions.length ? ` — did you mean ${suggestions.join(", ")}?` : " — check the spelling"}`,
  );
  ctx.lastEntry = null;
}

function splitPieces(seg: string, ctx: ParseCtx): string[] {
  const matches: { start: number; end: number }[] = [];
  for (const phrase of ctx.index.phrasesSorted) {
    let from = 0;
    for (;;) {
      const start = seg.indexOf(phrase, from);
      if (start === -1) break;
      from = start + phrase.length;
      const end = start + phrase.length;
      if (!boundaryAfter(seg, end)) continue;
      let p = start - 1;
      while (p >= 0 && seg[p] === " ") p--;
      let prevOk = p < 0 || seg[p] === "," || seg[p] === ";";
      if (!prevOk) {
        const wordEnd = p + 1;
        let w = p;
        while (w >= 0 && /[a-z]/.test(seg[w])) w--;
        const word = seg.slice(w + 1, wordEnd);
        if (word === "and" || word === "then") {
          let q = w;
          while (q >= 0 && seg[q] === " ") q--;
          prevOk = q < 0 || seg[q] === ",";
        }
      }
      if (prevOk) matches.push({ start, end });
      if (phrase.length === 0) break;
    }
  }
  matches.sort((a, b) => a.start - b.start || b.end - a.end);
  const accepted: { start: number; end: number }[] = [];
  let coveredUntil = -1;
  for (const m of matches) {
    if (m.start >= coveredUntil) {
      accepted.push(m);
      coveredUntil = m.end;
    }
  }
  const splitPoints = accepted.map((m) => m.start).filter((s) => s > 0);
  if (!splitPoints.length) return [seg];
  const pieces: string[] = [];
  let prev = 0;
  for (const point of splitPoints) {
    pieces.push(seg.slice(prev, point));
    prev = point;
  }
  pieces.push(seg.slice(prev));
  return pieces.filter((p) => p.trim().length > 0);
}

function processSegment(ctx: ParseCtx, seg: string): void {
  for (const piece of splitPieces(seg, ctx)) processSingleSegment(ctx, piece);
}

/* ── Public API ───────────────────────────────────────────────────────── */

function uid(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  return c?.randomUUID ? c.randomUUID() : `typed-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatWeight(amount: number): string {
  return String(Math.round(amount * 1000) / 1000);
}

export function parseTypedWorkout(text: string, unit: WeightUnit): { draft: Draft | null; errors: string[] } {
  if (unit !== "kg" && unit !== "lb") {
    return { draft: null, errors: ["Choose kg or lbs for this workout first"] };
  }
  if (typeof text !== "string" || !text.trim()) {
    return { draft: null, errors: ['Type a workout first — for example "bench press 100kg 3x5"'] };
  }

  if (text.length > 500) return { draft: null, errors: ["Use 500 characters or fewer."] };
  const ctx: ParseCtx = { index: getIndex(), unit, entries: [], errors: [], lastEntry: null };
  for (const raw of text.split(/\r\n|\r|\n|;|·/)) {
    const seg = normalizeSegment(raw);
    if (seg) processSegment(ctx, seg);
  }

  if (ctx.errors.length) return { draft: null, errors: ctx.errors };
  if (!ctx.entries.length) {
    return { draft: null, errors: ['No exercises found — type one per line, for example "bench press 100kg 3x5"'] };
  }

  if (ctx.entries.reduce((n, entry) => n + entry.specs.length, 0) > 100) {
    return { draft: null, errors: ["Log up to 100 sets at a time."] };
  }
  const now = Date.now();
  const doneAt = new Date(now).toISOString();
  const errors: string[] = [];

  const lifts = ctx.entries.map((entry) => {
    const lift = newLift(entry.exercise.id);
    lift.rows = entry.specs.map((spec) => {
      const row = newRow(90);
      row.kind = spec.kind;
      row.weight = spec.weight ? formatWeight(spec.weight.amount) : "";
      row.reps = String(spec.reps);
      row.done = doneAt;
      if (spec.weight && spec.weight.unit !== unit) row.unit = spec.weight.unit;
      if (!canComplete(row, entry.exercise, row.unit ?? unit)) {
        const loadText = spec.weight ? ` ${formatWeight(spec.weight.amount)} ${unitLabel(spec.weight.unit)}` : "";
        errors.push(`${entry.exercise.name}: ${loadText.trim()} for ${spec.reps} reps can't be saved — check the weight and reps`);
      }
      return row;
    });
    lift.slot.sets = lift.rows.length;
    return lift;
  });

  if (errors.length) return { draft: null, errors };

  return {
    draft: { id: uid(), name: "Workout", start: now, unit, lifts },
    errors: [],
  };
}
