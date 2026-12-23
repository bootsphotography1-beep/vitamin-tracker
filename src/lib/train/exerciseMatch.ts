import { exercises } from "./catalog";
import type { Exercise } from "./types";

const aliases = new Map(Object.entries({
  bench: "barbell-bench-press", "bench press": "barbell-bench-press", squat: "barbell-back-squat",
  "barbell squat": "barbell-back-squat", "back squat": "barbell-back-squat", deadlift: "barbell-deadlift",
  "romanian deadlift": "barbell-rdl", "overhead press": "barbell-overhead-press",
  "barbell row": "barbell-bent-over-row", "incline bench press": "incline-barbell-bench-press",
  "incline bench press dumbbell": "incline-dumbbell-press", "lat pulldown cable": "lat-pulldown",
  "shoulder press dumbbell": "seated-dumbbell-shoulder-press", "leg press machine": "leg-press",
  "leg extension machine": "leg-extension", "seated leg curl machine": "seated-leg-curl",
  "lying leg curl machine": "lying-leg-curl", "chest dip": "parallel-bar-dip",
  "pull up weighted": "pull-up", "weighted chin up": "chin-up",
  "chest dip weighted": "parallel-bar-dip", "triceps dip": "parallel-bar-dip",
  "triceps dip weighted": "parallel-bar-dip", "back extension weighted hyperextension": "back-extension",
  "hack squat machine": "hack-squat", "box squat barbell": "box-squat",
  "bulgarian split squat dumbbell": "bulgarian-split-squat", "push press": "barbell-push-press",
  "incline bench press smith machine": "smith-machine-incline-press",
  "chest fly machine": "pec-deck-fly", "butterfly pec deck": "pec-deck-fly",
  "rear delt reverse fly machine": "reverse-pec-deck", "cable fly crossovers": "cable-chest-fly",
  "seated shoulder press machine": "machine-shoulder-press",
  "shoulder press machine plates": "plate-loaded-shoulder-press",
  "iso lateral chest press machine": "plate-loaded-chest-press",
  "leg press horizontal machine": "selectorized-leg-press",
  "ez bar bicep curl": "ez-bar-curl", "seated incline curl dumbbell": "incline-dumbbell-curl",
  "straight arm lat pulldown cable": "straight-arm-pulldown",
  "single arm seated cable row": "single-arm-cable-row", "seated cable row v grip": "seated-cable-row",
  "dumbbell row": "one-arm-dumbbell-row", "triceps pushdown": "cable-triceps-pushdown",
}).map(([name, id]) => [key(name), id]));

function normalized(input: string) {
  return input.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim().replace(/\bdb\b/g, "dumbbell").replace(/\bbb\b/g, "barbell").replace(/\brdl\b/g, "romanian deadlift")
    .replace(/\b(push|pull|chin) ?ups?\b/g, "$1 up").replace(/\bbiceps\b/g, "bicep")
    .replace(/\b(curl|squat|raise|row|lunge|extension|dip)s\b/g, "$1");
}

function key(name: string) {
  // Some exporters put equipment in both the name and a parenthetical suffix.
  return [...new Set(normalized(name).split(" "))].sort().join(" ");
}

// Compare reordered words so “Bench Press (Barbell)” and “Barbell bench press” agree.
function distance(a: string, b: string) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const old = row[j];
      row[j] = Math.min(old + 1, row[j - 1] + 1, diagonal + Number(a[i - 1] !== b[j - 1]));
      diagonal = old;
    }
  }
  return row[b.length];
}

/** Exact names and known aliases win. A close tie or an unfamiliar variation stays unmatched. */
export function matchWorkoutExercise(name: string, catalog: readonly Exercise[] = exercises): Exercise | undefined {
  const query = key(name);
  if (!query) return;
  const exact = catalog.find(e => key(e.name) === query || key(e.id) === query);
  if (exact) return exact;
  const alias = aliases.get(query);
  if (alias) return catalog.find(e => e.id === alias);
  const limit = Math.min(2, Math.floor(query.length / 7));
  if (!limit || query.length > 100) return;
  let best = limit + 1;
  let match: Exercise | undefined;
  for (const exercise of catalog) {
    const candidate = key(exercise.name);
    if (Math.abs(query.length - candidate.length) > limit) continue;
    const d = distance(query, candidate);
    if (d < best) { best = d; match = exercise; }
    else if (d === best) match = undefined;
  }
  return match;
}
