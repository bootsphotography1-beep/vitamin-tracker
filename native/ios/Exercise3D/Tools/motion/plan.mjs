// How each lift is moved. Times are in seconds: `down` lets the load win, `up` beats it,
// `turn` is the pause at the far end and `rest` the one between two reps.
//
// load   free (the hands carry it), chest (it rides on the trunk) or fixed (a machine, a bar in
//        a rack, the floor: the hands may not move at all)
// blade  way of the shoulder blades from the stretch to the squeeze, in metres of the chest:
//        [towards the other side, up, forwards]
const KINDS = {
  squat: { law: 'squat', first: 'down', down: 1.75, turn: 0.18, up: 1.2, rest: 0.95, shape: 'squat', load: 'chest', sway: 1, lean: [3, 36], line: [1, 1] },
  machineSquat: { law: 'squat', first: 'down', down: 1.7, turn: 0.18, up: 1.2, rest: 0.75, load: 'fixed', breath: 1 },
  floor: { law: 'floor', first: 'up', brace: true, up: 1.35, turn: 0.45, down: 1.5, rest: 0.85, shape: 'pull', load: 'free', sway: 0.6, clear: true },
  hinge: { law: 'hinge', first: 'down', down: 1.9, turn: 0.18, up: 1.35, rest: 0.75, shape: 'pull', load: 'free', sway: 0.6, clear: true },
  hingeFree: { law: 'hinge', first: 'down', down: 1.9, turn: 0.2, up: 1.35, rest: 0.75, load: 'free', sway: 0.5, lead: 0.05 },
  lunge: { law: 'lunge', first: 'down', down: 1.4, turn: 0.2, up: 1.05, rest: 0.65, load: 'free', sway: 0.6 },
  bench: { law: 'press', first: 'down', down: 1.7, turn: 0.28, up: 1.2, rest: 0.8, shape: 'bench', load: 'free', blade: [0, -0.004, 0.012], lead: 0 },
  push: { law: 'press', first: 'down', down: 1.5, turn: 0.15, up: 1.0, rest: 0.6, load: 'fixed', blade: [0, 0, -0.018] },
  overhead: { law: 'press', first: 'up', brace: true, up: 1.2, turn: 0.4, down: 1.55, rest: 0.6, load: 'free', sway: 0.8, blade: [0, 0.012, 0] },
  machinePress: { law: 'press', first: 'up', up: 1.15, turn: 0.3, down: 1.6, rest: 0.45, load: 'fixed', blade: [0, 0, 0.012] },
  row: { law: 'pull', first: 'up', up: 0.95, turn: 0.35, down: 1.55, rest: 0.4, load: 'free', carry: 0, blade: [0.006, -0.004, -0.026], lead: 0.05 },
  cableRow: { law: 'pull', first: 'up', up: 0.95, turn: 0.35, down: 1.6, rest: 0.4, load: 'fixed', blade: [0.006, -0.004, -0.024], lead: 0.06 },
  pulldown: { law: 'pull', first: 'up', up: 1.0, turn: 0.3, down: 1.65, rest: 0.4, load: 'fixed', blade: [0, -0.03, -0.006], lead: 0.06 },
  pullup: { law: 'pull', first: 'up', up: 1.15, turn: 0.25, down: 1.7, rest: 0.55, load: 'fixed', feet: 'free', dangle: 0.08, blade: [0, -0.022, 0] },
  curl: { law: 'raise', first: 'up', up: 1.05, turn: 0.28, down: 1.7, rest: 0.4, load: 'free', sway: 1, against: 1.1, blade: [0, 0.004, 0.010] },
  pushdown: { law: 'pull', first: 'up', up: 0.85, turn: 0.35, down: 1.45, rest: 0.35, load: 'fixed', sway: 0.6, against: -0.5, blade: [0, -0.012, 0] },
  extension: { law: 'raise', first: 'up', up: 1.05, turn: 0.3, down: 1.6, rest: 0.35, load: 'fixed' },
  raise: { law: 'raise', first: 'up', up: 1.05, turn: 0.22, down: 1.65, rest: 0.4, load: 'free', sway: 1, against: 1, blade: [0.006, 0.036, 0] },
  fly: { law: 'raise', first: 'up', up: 1.15, turn: 0.35, down: 1.8, rest: 0.35, load: 'fixed', blade: [0, 0, 0.014] },
  legs: { law: 'raise', first: 'up', up: 1.05, turn: 0.35, down: 1.7, rest: 0.4, load: 'fixed' },
  bridge: { law: 'hinge', first: 'up', up: 1.05, turn: 0.55, down: 1.4, rest: 0.4, load: 'free', brace: true },
  calf: { law: 'raise', first: 'up', up: 0.8, turn: 0.45, down: 1.35, rest: 0.4, load: 'free', sway: 0.5 },
  core: { law: 'crunch', first: 'up', up: 1.1, turn: 0.3, down: 1.5, rest: 0.4, load: 'fixed' },
  hold: { kind: 'hold', up: 1.7, down: 2.1, rest: 0.4, load: 'fixed', breath: 2, grip: 0, idle: 1.6 },
  walk: { kind: 'walk', limit: 0.045, load: 'free' },
}

const use = (kind, more) => ({ ...KINDS[kind], ...more })
/** By the name of the movement in icons.json. */
export const PLAN = {
  // Squats
  'barbell-squat': use('squat', { lean: [6, 38], over: -0.018 }),
  'front-squat': use('squat', { lean: [0, 22], line: [0.5, 0.5], over: 0.04 }),
  'dumbbell-goblet-squat': use('squat', { lean: [-1, 22], line: null, rest: 0.8 }),
  'bodyweight-squat': use('squat', { lean: [0, 34], line: null, load: 'free', down: 1.45, up: 1.0, rest: 0.7 }),
  'barbell-box-squats': use('squat', { over: -0.018, lean: [6, 42], line: [1, 0], down: 1.9, turn: 0.6 }),
  'kettlebell-front-squat': use('squat', { lean: [0, 20], line: null }),
  'machine-hack-squat': use('machineSquat'),
  'smith-machine-squat': use('machineSquat'),
  'machine-leg-press': use('machineSquat', { rest: 0.6 }),
  'machine-horizontal-leg-press': use('machineSquat', { rest: 0.55 }),
  'sissy-squat': use('hingeFree', { law: 'squat', lead: 0, load: 'fixed' }),
  'cossack-squat': use('lunge', { law: 'side', down: 1.5, turn: 0.35, up: 1.15, rest: 0.4, strokes: SIDEWAYS(1.5, 0.35, 1.15, 0.4) }),
  // Pulls from the floor and hinges
  'barbell-deadlift': use('floor', { line: [0.067, 0.066] }),
  'sumo-deadlift': use('floor', { clear: false, lock: 0.93, line: [0.049, 0.052], down: 1.7 }),
  'trap-bar-deadlift': use('floor', { line: [0.0, -0.015], clear: false }),
  'barbell-rack-pull': use('floor', { round: 2, line: [0.09, 0.07], over: 0.02, up: 1.05, down: 1.25 }),
  'kettlebell-deadlift': use('floor', { round: 2.2, line: [0.09, 0.12], clear: false, up: 1.15 }),
  'barbell-romanian-deadlift': use('hinge', { line: [-0.013, 0.022] }),
  'dumbbell-romanian-deadlift': use('hinge', { line: [0.03, 0.05], clear: false }),
  'smith-machine-romanian-deadlift': use('hingeFree', { load: 'fixed', sway: 0, lead: 0 }),
  'good-mornings': use('squat', { law: 'hinge', down: 1.9, up: 1.35, lean: [3, 64], line: [1, 0.7], byTime: true }),
  'single-leg-dumbbell-romanian-deadlift': use('hingeFree', { sway: 1, lead: 0 }),
  'cable-pull-through': use('hingeFree', { first: 'up', up: 1.15, turn: 0.45, down: 1.7, rest: 0.35, load: 'fixed', sway: 0 }),
  'kettlebell-swing': use('hingeFree', { limit: 0.025, law: 'swing', first: 'up', up: 0.91, turn: 0, down: 0.95, rest: 0, lead: 0, sway: 0, load: 'fixed', brace: false, grip: 0, round: 0.9 }),
  'machine-45-degree-back-extension': use('hingeFree', { sway: 0, load: 'free', lead: 0 }),
  'reverse-hyperextension': use('legs', { law: 'hinge', feet: 'free', up: 1.55, down: 1.95 }),
  // Split stances
  'dumbbell-bulgarian-split-squat': use('lunge', { down: 1.6 }),
  'dumbbell-split-squat': use('lunge', { down: 1.6 }),
  'dumbbell-walking-lunges': use('lunge', { feet: 'path', sway: 0, cuts: [[0, 21], [21, 39], [39, 60], [60, 78]], strokes: [['up', 0.95, 0], ['down', 0.9, 0.12], ['up', 0.95, 0], ['down', 0.9, 0.12]].map(STROKE) }),
  'dumbbell-reverse-lunge': use('lunge', { strokes: SIDEWAYS(1.62, 0.15, 1.32, 0.4) }),
  'curtsy-lunge': use('lunge', { strokes: SIDEWAYS(1.62, 0.15, 1.32, 0.4) }),
  'dumbbell-lateral-lunge': use('lunge', { law: 'side', strokes: SIDEWAYS(1.52, 0.18, 1.2, 0.4) }),
  'dumbbell-step-up-high': use('lunge', { limit: 0.019, law: 'hinge', power: 1, cuts: [[2, 47], [47, 82]], strokes: [['up', 4.3, 0.35], ['down', 4.3, 0.35]].map(STROKE) }),
  // Presses
  'barbell-bench-press': use('bench'),
  'barbell-incline-bench-press': use('bench', { curve: 0.8 }),
  'barbell-close-grip-bench-press': use('bench', { curve: 0.9 }),
  'dumbbell-bench-press': use('bench', { curve: 0.5, split: 0.025, turn: 0.2 }),
  'dumbbell-incline-bench-press': use('bench', { curve: 0.5, split: 0.025, turn: 0.2 }),
  'floor-press': use('bench', { curve: 0.4, split: 0.02, turn: 0.4 }),
  'smith-machine-bench-press': use('bench', { shape: null, load: 'fixed' }),
  'smith-machine-incline-bench-press': use('bench', { shape: null, load: 'fixed' }),
  'push-up': use('push'), 'diamond-push-ups': use('push'), 'incline-push-up': use('push'), 'pike-push-up': use('push', { down: 1.6 }),
  'parallel-bar-dips': use('push', { feet: 'free', dangle: 0.05, down: 1.6, up: 1.1, blade: [0, 0.012, 0] }),
  'assisted-dip': use('push', { feet: 'path', down: 1.6, up: 1.1, blade: [0, 0.010, 0] }),
  'bench-dips': use('push', { down: 1.6, blade: [0, 0.012, 0] }),
  'barbell-overhead-press': use('overhead', { shape: 'overhead' }),
  'barbell-push-press': use('overhead', { round: 2.15, sway: 0, blade: null, cuts: [[4, 23], [23, 44], [74, 92]], strokes: [{ way: 'down', seconds: 0.55, hold: 0.03, law: 'swing' }, { way: 'up', seconds: 0.8, hold: 0.5, law: 'drive' }, { way: 'down', seconds: 1.4, hold: 0.8 }] }),
  'dumbbell-seated-overhead-press': use('overhead', { sway: 0, split: 0.025 }),
  'arnold-press': use('overhead', { split: 0.025 }),
  'single-arm-kettlebell-military-press-to-side': use('overhead', { sway: 1 }),
  'half-kneeling-landmine-press': use('overhead', { sway: 0, load: 'fixed', one: 'L' }),
  'selectorized-overhead-press-machine': use('machinePress', { blade: [0, 0.010, 0] }),
  'machine-plate-loaded-front-military-press': use('machinePress', { blade: [0, 0.010, 0] }),
  'machine-chest-press': use('machinePress'), 'incline-machine-chest-press': use('machinePress'),
  'band-chest-press': use('machinePress', { sway: 0.6, against: -0.6 }),
  'cable-pallof-press': use('machinePress', { law: 'raise', up: 1.2, turn: 0.8, down: 1.4, sway: 0.7 }),
  'pallof-press': use('machinePress', { law: 'raise', up: 1.2, turn: 0.8, down: 1.4, sway: 0.7 }),
  // Pulls
  'barbell-bent-over-row': use('row', { trunk: 0.65, load: 'free', sway: 0 }),
  'smith-machine-bent-over-row': use('row', { trunk: 0.4, load: 'fixed' }),
  'dumbbell-single-arm-row': use('row', { one: 'L' }), 'kettlebell-single-arm-row': use('row', { one: 'L' }),
  'chest-supported-dumbbell-row': use('row', { split: 0.02 }), 'chest-supported-t-bar-row': use('cableRow', { lead: 0 }),
  'machine-neutral-row': use('cableRow'), 'hammer-strength-iso-lateral-row': use('cableRow'),
  'machine-seated-cable-row': use('cableRow', { up: 1.1 }), 'cable-single-arm-neutral-grip-row': use('cableRow', { one: 'L' }),
  'seated-band-row': use('cableRow'), 'cable-rope-face-pulls': use('cableRow', { turn: 0.45, sway: 0.5, against: -0.4 }),
  'inverted-row': use('cableRow', { lead: 0, up: 1.05 }),
  'renegade-row': use('row', { load: 'fixed', lead: 0, blade: null, first: 'up', strokes: ACROSS(0.95, 0.3, 1.35, 0.3) }),
  'lat-pulldown': use('pulldown'), 'neutral-grip-lat-pulldown': use('pulldown'), 'single-arm-lat-pulldown': use('pulldown', { one: 'L' }),
  'lever-lateral-wide-pulldown': use('pulldown'), 'straight-arm-lat-pulldown': use('pulldown', { round: 1.9, sway: 0.5, blade: [0, -0.02, 0] }),
  'pull-ups': use('pullup'), 'chin-ups': use('pullup'), 'machine-assisted-pull-up': use('pullup', { feet: 'path', dangle: 0 }),
  // Arms
  'dumbbell-curl': use('curl', { split: 0.03 }), 'dumbbell-hammer-curl': use('curl', { split: 0.03 }),
  'dumbbell-incline-curl': use('curl', { sway: 0, split: 0.03 }), 'ez-bar-curl': use('curl'), 'cable-bar-curl': use('curl', { load: 'fixed' }),
  'reverse-ez-bar-curl': use('curl', { load: 'fixed' }), 'band-curl': use('curl', { load: 'fixed' }),
  'ez-bar-preacher-curl': use('curl', { sway: 0 }), 'spider-curl': use('curl', { sway: 0, load: 'fixed' }), 'dumbbell-concentration-curl': use('curl', { sway: 0, one: 'L' }),
  'cable-bar-pushdown': use('pushdown'), 'cable-rope-pushdown': use('pushdown'), 'band-triceps-pushdown': use('pushdown'),
  'machine-dips': use('pushdown', { sway: 0, up: 1.0, down: 1.5 }),
  'cable-rope-overhead-tricep-extension': use('extension', { sway: 0.5 }), 'dumbbell-seated-overhead-tricep-extension': use('extension', { load: 'free' }),
  'ez-bar-skullcrusher': use('extension', { first: 'down', load: 'free', down: 1.6, turn: 0.18, up: 1.1, rest: 0.55 }),
  'dumbbell-tricep-kickback': use('extension', { load: 'free', turn: 0.4, split: 0.02 }),
  // Shoulders and flys
  'dumbbell-lateral-raise': use('raise', { split: 0.03 }), 'cable-low-single-arm-lateral-raise': use('raise', { sway: 0.7, load: 'fixed', one: 'L' }),
  'band-lateral-raise': use('raise', { load: 'fixed' }), 'machine-lateral-raise': use('raise', { load: 'fixed', sway: 0, blade: [0.004, 0.024, 0] }),
  'cable-pec-fly': use('fly', { sway: 0.4 }), 'machine-pec-fly': use('fly'),
  'dumbbell-chest-fly': use('fly', { first: 'down', load: 'free', down: 1.9, turn: 0.2, up: 1.3, rest: 0.5, split: 0.02, blade: [0, 0, -0.012] }),
  'reverse-pec-deck': use('fly', { blade: [0.008, 0, -0.022] }), 'band-pull-apart': use('fly', { sway: 0.5, blade: [0.010, 0, -0.024], turn: 0.5 }),
  'dumbbell-rear-delt-fly': use('fly', { load: 'free', carry: 0, trunk: 0.35, split: 0.02, blade: [0.006, 0, -0.022] }),
  // Legs on machines, bridges, calves
  'seated-leg-curl': use('legs'), 'lying-leg-curl': use('legs'), 'band-leg-curl': use('legs', { up: 1.25 }), 'machine-leg-extension': use('legs'),
  'single-leg-extension': use('legs'), 'standing-cable-leg-curl': use('legs', { sway: 0.4 }),
  'cable-kickback': use('legs', { law: 'hinge', lead: 0 }), 'machine-hip-adduction': use('legs'), 'machine-hip-abduction': use('legs'),
  'towel-slide-leg-curl': use('legs', { law: 'hinge', up: 1.4, down: 1.9 }),
  'nordic-hamstring-curl': use('hingeFree', { law: 'hinge', down: 2.5, turn: 0.2, up: 1.5, rest: 0.6, load: 'fixed', sway: 0, lead: 0 }),
  'reverse-nordic': use('hingeFree', { law: 'hinge', down: 2.1, turn: 0.2, up: 1.5, rest: 0.6, load: 'free', sway: 0, lead: 0 }),
  'barbell-hip-thrust': use('bridge'), 'machine-hip-thrust': use('bridge', { load: 'fixed' }), 'glute-bridge': use('bridge', { load: 'fixed' }), 'dumbbell-hip-thrust': use('bridge', { load: 'fixed' }),
  'standing-calf-raise-machine': use('calf', { load: 'fixed', sway: 0 }), 'machine-seated-calf-raise': use('calf', { load: 'fixed', sway: 0 }),
  'calf-press': use('calf', { load: 'fixed', sway: 0 }), 'dumbbell-single-leg-calf-raise': use('calf'), 'dumbbell-standing-calf-raise': use('calf'),
  // Trunk
  'kneeling-cable-crunch': use('core', { up: 1.68, down: 1.94 }), 'hanging-leg-raise': use('core', { limit: 0.014, law: 'raise', feet: 'free', up: 1.65, down: 2.1 }), 'reverse-crunch': use('core', { feet: 'free' }),
  'lying-straight-leg-raise': use('core', { law: 'raise', feet: 'free', up: 1.3, down: 1.9 }),
  'ab-wheel-rollout': use('core', { law: 'hinge', first: 'down', down: 2.0, turn: 0.2, up: 1.5, rest: 0.45 }),
  'standing-high-to-low-cable-chop': use('core', { limit: 0.014, law: 'pull', up: 1.36, turn: 0.35, down: 1.6, lead: 0.05 }),
  'bodyweight-russian-twist': use('core', { up: 0.85, turn: 0.18, down: 0.85, rest: 0.18, strokes: [['up', 0.85, 0.18], ['up', 0.85, 0.18]].map(STROKE) }),
  'dead-bug': use('core', { law: 'raise', first: 'down', feet: 'free', strokes: SIDEWAYS(1.5, 0.3, 1.2, 0.25) }),
  'bird-dog': use('core', { law: 'raise', feet: 'path', strokes: ACROSS(1.2, 0.5, 1.4, 0.25) }),
  'copenhagen-plank': use('core', { law: 'raise', up: 1.1, turn: 0.6, down: 1.5 }),
  'mountain-climber': use('core', { limit: 0.026, law: 'swing', feet: 'path', strokes: [['up', 0.8, 0.05], ['up', 0.8, 0.05]].map(STROKE) }),
  'front-plank-on-elbows': use('hold'), 'elbow-side-plank': use('hold'), 'wall-sit': use('hold'), 'hollow-body-hold': use('hold', { feet: 'free' }),
  // Loaded walks
  'dumbbell-farmer-carry': use('walk'), 'trap-bar-carry': use('walk', { bar: true }), 'kettlebell-suitcase-carry': use('walk', { one: 'L' }),
  'overhead-carry': use('walk', { stiff: true }), 'front-rack-carry': use('walk', { stiff: true }),
}
function STROKE([way, seconds, hold]) { return { way, seconds, hold } }
/** Down and up, once for each side. */
function SIDEWAYS(down, turn, up, rest) { return [{ way: 'down', seconds: down, hold: turn }, { way: 'up', seconds: up, hold: rest }] }
function ACROSS(up, turn, down, rest) { return [{ way: 'up', seconds: up, hold: turn }, { way: 'down', seconds: down, hold: rest }] }

export function planOf(id) {
  const plan = PLAN[id]
  if (!plan) throw new Error(`motion/plan.mjs does not say how to move "${id}"`)
  return plan
}
