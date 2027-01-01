// The load follows the S-curve. For secondary motion (brace, balance and
// regripping), the phase comes from recordings or published bar speeds.
// See measured.json and SOURCES.md.
import fs from 'node:fs'

export const MEASURED = JSON.parse(fs.readFileSync(new URL('./measured.json', import.meta.url), 'utf8'))
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
// cubic-bezier(.65, 0, .35, 1). Invert time, not the vertical coordinate.
export function ease(time) {
  const x = clamp(time)
  let u = x
  for (let i = 0; i < 6; i++) {
    const dx = u * (1.95 + u * (-2.85 + 1.9 * u)) - x
    u -= dx / (1.95 - 5.7 * u * (1 - u))
  }
  return u * u * (3 - 2 * u)
}
export const lookup = (list, t) => {
  const at = clamp(t) * (list.length - 1), i = Math.min(Math.floor(at), list.length - 2)
  return list[i] + (list[i + 1] - list[i]) * (at - i)
}

const STEPS = 200
/** Turns a speed curve into progress from 0 to 1 that starts and ends at rest. */
function progress(speed) {
  const sum = [0]
  for (let i = 0; i < STEPS; i++) {
    const t = (i + 0.5) / STEPS
    sum.push(sum[i] + Math.max(0.02, speed(t)) * ease(t / 0.3) * ease((1 - t) / 0.32))
  }
  return sum.map((x) => x / sum[STEPS])
}

/** The median of several recordings, without the standing still around the movement. */
function recorded(names, way) {
  const curves = names.map((n) => {
    const p = MEASURED[n][way], fine = Array.from({ length: 401 }, (_, i) => lookup(p, i / 400))
    const a = fine.findLastIndex((x) => x < 0.015), b = fine.findIndex((x) => x > 0.985)
    return (t) => (lookup(fine, (a + (b - a) * t) / 400) - fine[a]) / (fine[b] - fine[a])
  })
  const middle = (t) => curves.map((c) => c(t)).sort((x, y) => x - y).reduce((s, x, i, l) => s + (i === (l.length - 1) >> 1 || i === l.length >> 1 ? x / (l.length % 2 ? 1 : 2) : 0), 0)
  return progress((t) => { const w = 0.05; return (middle(clamp(t + w)) - middle(clamp(t - w))) / (clamp(t + w) - clamp(t - w)) })
}
const LOADED = ['loaded-squat/S02-fresh', 'loaded-squat/S05-fresh', 'loaded-squat/S08-fresh']
const both = (name) => [`${name}/Sub1`, `${name}/Sub6`]
const bump = (t, at, wide) => Math.exp(-(((t - at) / wide) ** 2))

/** Progress curves by name: `down` lets the load win, `up` beats it. */
export const LAWS = {
  squat: { down: recorded(['loaded-squat/S08-fresh', ...both('squat')], 'out'), up: recorded(LOADED, 'back') },
  lunge: { down: recorded(both('lunge'), 'out'), up: recorded(both('lunge'), 'back') },
  side: { down: recorded(both('side-squat'), 'out'), up: recorded(both('side-squat'), 'back') },
  hinge: { down: recorded(both('hinge'), 'out'), up: recorded(both('hinge'), 'back') },
  raise: { down: recorded(both('raise'), 'back'), up: recorded(both('raise'), 'out') },
  crunch: { down: recorded(['crunch/Sub1'], 'back'), up: recorded(['crunch/Sub1'], 'out') },
  // The bar speeds up off the chest, slows in the sticking region and speeds up again before lockout.
  press: { down: recorded(both('raise'), 'back'), up: progress((t) => Math.sin(Math.PI * t ** 0.8) ** 0.8 - 0.34 * bump(t, 0.47, 0.13)) },
  // A pull starts fast and dies out as the shoulder blades meet.
  pull: { down: recorded(both('raise'), 'back'), up: progress((t) => Math.sin(Math.PI * t ** 0.72) ** 1.1) },
  // Slow off the floor, fastest past the knee.
  floor: { down: recorded(both('hinge'), 'out'), up: progress((t) => Math.sin(Math.PI * t ** 1.12) ** 0.85 - 0.16 * bump(t, 0.36, 0.12)) },
  // The legs throw the bar up, the arms only finish.
  drive: { down: recorded(both('squat'), 'out'), up: progress((t) => Math.sin(Math.PI * t ** 0.95) ** 0.8) },
  // Thrown, then only gravity: a swing's bell is weightless at the top.
  swing: { down: progress((t) => Math.sin(Math.PI * t ** 1.25)), up: progress((t) => Math.sin(Math.PI * t ** 0.8)) },
}

/** How far the trunk has gone when the hips have gone `p` of their way, as people do it. */
function trunkOf(name, way) {
  const list = both(name).map((n) => MEASURED[n]), points = 41
  return Array.from({ length: points }, (_, i) => {
    const p = i / (points - 1)
    return list.reduce((sum, m) => {
      const lean = m.lean[way], at = m[way].findIndex((x) => x >= p), k = at < 0 ? lean.length - 1 : at
      const from = Math.max(0, k - 1), part = k === from ? 0 : (p - m[way][from]) / (m[way][k] - m[way][from] || 1)
      const now = lean[from] + (lean[k] - lean[from]) * clamp(part), up = m.lean.out[0], low = m.lean.out.at(-1)
      const x = (now - up) / (low - up)
      // The recordings stop before the lifter stands quite straight again.
      return sum + (way === 'out' ? x : x - ease((p - 0.6) / 0.4) * ((lean.at(-1) - up) / (low - up))) / list.length
    }, 0)
  })
}
export const TRUNK = { down: trunkOf('squat', 'out'), up: trunkOf('squat', 'back') }

/** A rep-locked signal of a recording, in its own unit, relative to the start of the rep. */
export function signal(name, key, moment) {
  const list = both(name).map((n) => MEASURED[n][key]).filter(Boolean), { stroke, t, hold } = moment
  return list.reduce((sum, m) => {
    const zero = m.out[0]
    const x = stroke % 2 === 0
      ? hold == null ? lookup(m.out, t) : m.out.at(-1) + (m.back[0] - m.out.at(-1)) * ease(hold)
      : hold == null ? lookup(m.back, t) : m.back.at(-1) + (zero - m.back.at(-1)) * ease(hold)
    return sum + (x - zero) / list.length
  }, 0)
}

const SETTLE = 0.012 // The last bit of every stroke is spent settling into the pause.
/**
 * The times of one loop. `strokes` are { way: 'down' | 'up', seconds, hold } in order; the last
 * hold is the rest between two reps. The loop starts a third into that rest.
 */
export function clock(law, strokes) {
  const total = strokes.reduce((s, x) => s + x.seconds + x.hold, 0), last = strokes.at(-1).hold, begin = last * 0.66
  const frames = Math.round(total * 30), stretch = frames / 30 / total
  return {
    frames, seconds: frames / 30,
    /** Which stroke is on, how far through it is, and the progress `p` of its load. */
    at(time) {
      let x = ((time / stretch - begin) % total + total) % total
      for (const [i, s] of strokes.entries()) {
        const table = (s.law ? LAWS[s.law] : LAWS[law])[s.way], late = s.seconds * 0.72, sink = (y) => SETTLE * ease((y - late) / (s.seconds - late + Math.min(0.35, s.hold * 0.8) + 1e-6))
        if (x < s.seconds) return { stroke: i, way: s.way, t: lookup(table, x / s.seconds), hold: null, p: (1 - SETTLE) * ease(x / s.seconds) + sink(x) }
        x -= s.seconds
        if (x < s.hold) return { stroke: i, way: s.way, t: 1, hold: x / s.hold, p: 1 - SETTLE + sink(s.seconds + x) }
        x -= s.hold
      }
      return { stroke: strokes.length - 1, way: strokes.at(-1).way, t: 1, hold: 1, p: 1 }
    },
  }
}
