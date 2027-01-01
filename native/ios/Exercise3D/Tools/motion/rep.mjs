// Gives a clip a human rep. The clip is only used for its places (path.mjs); everything
// about time, bar path, trunk, breath and balance is made here, and the arms and legs are
// solved again afterwards, so hands and feet stay exactly on what they hold or stand on.
import { Matrix4, Vector3 } from 'three'
import { ARMS, JOINTS, LEGS, TORSO, X, Y, Z, about, arm, leg, mix, shift, v } from '../poser.mjs'
import { gait } from './gait.mjs'
import { Path, tidy } from './path.mjs'
import { stablePoles } from './orient.mjs'
import { planOf } from './plan.mjs'
import { TRUNK, clamp, clock, ease, lookup, signal } from './timing.mjs'

const SIDES = ['L', 'R'], UPPER = [...TORSO, ...ARMS], WHOLE = [...UPPER, ...LEGS], DEG = 180 / Math.PI
const both = (p, k) => p[k]('L').add(p[k]('R')).multiplyScalar(0.5)
const neck = (p) => p.at('chest', p.rest.neck())
export const leanOf = (p) => { const t = both(p, 'shoulder').sub(both(p, 'hip')); return Math.atan2(t.z, t.y) * DEG }
const midfoot = (p) => both(p, 'ankle').z + 0.085
const bell = (x, at, wide) => { const d = Math.abs(x - at) / wide; return d >= 1 ? 0 : (1 - d * d) ** 2 }

function legsTo(pose, feet, poles) {
  for (const s of SIDES) {
    const hip = pose.hip(s), goal = feet[s].ankle, long = hip.distanceTo(pose.knee(s)) + pose.knee(s).distanceTo(pose.ankle(s))
    if (hip.distanceTo(goal) > long * 0.9994) { // The hips sink rather than lift a foot.
      const by = goal.clone().sub(hip); by.setLength(by.length() - long * 0.9994)
      pose.move(WHOLE, shift(by))
    }
  }
  for (const s of SIDES) {
    pose.step(s, feet[s].ankle, poles[s])
    pose.joints[`foot${s}`] = feet[s].joint.clone()
  }
}

/** Puts both hands back on their goals. A straight arm lets the shoulder give a little. Returns how much. */
function handsTo(pose, goals, poles) {
  let most = 0
  for (const s of SIDES) {
    const from = pose.shoulder(s), goal = new Vector3().setFromMatrixPosition(goals[s])
    const long = from.distanceTo(pose.elbow(s)) + pose.elbow(s).distanceTo(pose.hand(s)), far = goal.clone().sub(from), over = far.length() - long * 0.9994
    if (over > 0) { pose.move(arm(s), shift(far.setLength(over))); most = Math.max(most, over) }
    pose.grab(s, goal, poles[s])
    pose.joints[`grip${s}`] = goals[s].clone()
  }
  return most
}
const elbowsOf = (p) => Object.fromEntries(SIDES.map((s) => [s, p.elbow(s).sub(p.shoulder(s).add(p.hand(s)).multiplyScalar(0.5)).add(v(s === 'L' ? -0.002 : 0.002, 0, -0.002))]))
const kneesOf = (p) => Object.fromEntries(SIDES.map((s) => [s, p.knee(s).sub(p.hip(s).add(p.ankle(s)).multiplyScalar(0.5)).add(p.at(`foot${s}`, v(0, 0, 1)).sub(p.at(`foot${s}`, v(0, 0, 0))).multiplyScalar(0.01))]))

/** Lowest and highest place of the load over the clip, and its place at both ends. */
function span(path) {
  const load = (k) => { const p = path.poses[k], bar = path.extra.find((x) => x.key === 'bar'); return bar ? v(...bar.data.subarray(3 * k, 3 * k + 3)) : both(p, 'hand') }
  const all = path.poses.map((_, k) => load(k)), y = all.map((p) => p.y), low = y.indexOf(Math.min(...y)), high = y.indexOf(Math.max(...y))
  const hips = path.poses.map((p) => both(p, 'hip').y), down = hips.indexOf(Math.min(...hips)), up = hips.indexOf(Math.max(...hips))
  return { low: all[low], high: all[high], poseLow: path.poses[low], poseHigh: path.poses[high], hipLow: hips[down], hipHigh: hips[up], poseDown: path.poses[down], poseUp: path.poses[up] }
}

/** A curve without overshoot through [x, y] points. */
function curve(points) {
  const d = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]))
  const m = points.map((_, i) => (i === 0 ? d[0] : i === points.length - 1 ? d.at(-1) : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])))
  return (x) => {
    let i = 0
    while (i < points.length - 2 && x > points[i + 1][0]) i++
    const h = points[i + 1][0] - points[i][0], t = clamp((x - points[i][0]) / h), t2 = t * t, t3 = t2 * t
    return (2 * t3 - 3 * t2 + 1) * points[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (3 * t2 - 2 * t3) * points[i + 1][1] + (t3 - t2) * h * m[i + 1]
  }
}

/**
 * The body of a pull from the floor or a hinge, by height of the bar. The bar stays on one
 * line. Below the knees the knees do the work and the back keeps its angle; above them the
 * hips come through. Arms, back and legs have fixed lengths, so the bend of the knees and the
 * place of the shoulders over the bar decide the rest. Both are searched: the shins and
 * thighs may not be in the way of the bar, and the back may only rise.
 */
function hingeTable(o, { low, high, poseLow, poseHigh }) {
  const flat = (a, b) => Math.hypot(a.y - b.y, a.z - b.z), ends = [poseLow, poseHigh], y = (q) => mix(low.y, high.y, q)
  const spots = ends.map((p) => ({ hip: p.hip('R'), knee: p.knee('R'), ankle: p.ankle('R'), shoulder: both(p, 'shoulder'), hand: both(p, 'hand') }))
  const long = spots.map((s) => flat(s.hip, s.ankle)), arms = spots.map((s) => s.shoulder.distanceTo(s.hand)), backs = spots.map((s) => flat(s.shoulder, s.hip))
  const ahead = [o.over ?? spots[0].shoulder.z - low.z, spots[1].shoulder.z - o.line[1]], ankle = spots[1].ankle
  const thigh = flat(spots[0].hip, spots[0].knee), shin = flat(spots[0].knee, spots[0].ankle), wide = flat(spots[1].hip, spots[1].knee) + flat(spots[1].knee, spots[1].ankle)
  const past = clamp((spots[1].knee.y + 0.03 - low.y) / (high.y - low.y), 0.12, 0.85), handHeight = spots[0].hand.y - low.y
  const at = (q, legs, front) => {
    const bar = { y: y(q) + handHeight, z: mix(...o.line, q) }, arm = mix(...arms, q), over = front(q), back = mix(...backs, q)
    const s = { z: bar.z + over, y: bar.y + Math.sqrt(arm * arm - over * over) }, r = Math.min(legs(q), 0.9995 * wide)
    const dz = s.z - ankle.z, dy = s.y - ankle.y, d = Math.hypot(dz, dy), a = (r * r - back * back + d * d) / (2 * d), h = Math.sqrt(Math.max(0, r * r - a * a))
    const hip = { z: ankle.z + (a * dz - h * dy) / d, y: ankle.y + (a * dy + h * dz) / d }
    const miss = r + back < d ? d - r - back : 0
    const b = (r * r + shin * shin - thigh * thigh) / (2 * r), out = Math.sqrt(Math.max(0, shin * shin - b * b)), uz = (hip.z - ankle.z) / r, uy = (hip.y - ankle.y) / r
    const knee = { z: ankle.z + uz * b + uy * out, y: ankle.y + uy * b - uz * out }
    const [u, w] = bar.y < knee.y ? [ankle, knee] : [knee, hip], t = clamp((bar.y - u.y) / (w.y - u.y))
    const need = bar.y < knee.y ? mix(0.062, 0.076, t) : mix(0.076, 0.112, clamp(t / 0.45))
    return { q, way: [bar.y, s.z, s.y, hip.z, hip.y, knee.z, knee.y], lean: Math.atan2(s.z - hip.z, s.y - hip.y) * DEG, ahead: over, room: bar.z - need - (u.z + (w.z - u.z) * t), miss, knee: knee.z, hipz: hip.z }
  }
  const make = ([l1, l2, l3, f1, f2], n = 32) => {
    const legs = curve([[0, long[0]], [past / 2, mix(...long, l1)], [past, mix(...long, l2)], [(1 + past) / 2, mix(...long, l3)], [1, long[1]]])
    const front = curve([[0, ahead[0]], [past, f1], [(1 + past) / 2, mix(f1, ahead[1], f2)], [1, ahead[1]]])
    return Array.from({ length: n + 1 }, (_, i) => at((1 - Math.cos((Math.PI * i) / n)) / 2, legs, front))
  }
  const cost = (x) => {
    const r = make(x)
    // Straight arms hang down: until the knees the shoulders stay over the bar.
    let sum = 150 * (x[3] - Math.max(0.02, ahead[0])) ** 2
    r.forEach((n, i) => {
      if (o.clear) sum += 4000 * Math.max(0, -n.room - 0.002) ** 2
      sum += 1e5 * n.miss ** 2
      if (i) sum += 0.15 * Math.max(0, n.lean - r[i - 1].lean) ** 2 + 60 * Math.max(0, n.knee - r[i - 1].knee) ** 2 * 20
      if (i && n.q > 0.35) sum += 1500 * Math.max(0, r[i - 1].hipz - n.hipz) ** 2
      if (i > 1) sum += 0.004 * (n.lean - 2 * r[i - 1].lean + r[i - 2].lean) ** 2 + 60 * (n.knee - 2 * r[i - 1].knee + r[i - 2].knee) ** 2
    })
    return sum
  }
  let best = [0.45, 0.75, 0.9, Math.max(0.02, ahead[0]), 0.4], least = cost(best), step = [0.2, 0.1, 0.05, 0.03, 0.2]
  for (let round = 0; round < 60; round++) {
    let better = false
    for (let i = 0; i < 5; i++) for (const way of [-1, 1]) {
      const x = best.slice(); x[i] += way * step[i]
      if (x[0] <= 0 || x[1] <= x[0] || x[2] <= x[1] || x[2] >= (o.lock ?? 1) || x[4] < 0 || x[4] > 0.55 || x[3] < -0.02) continue
      const c = cost(x)
      if (c < least) [best, least, better] = [x, c, true]
    }
    if (!better) step = step.map((x) => x / 1.6)
  }
  // Counted by how far the whole body goes, not by the bar: just before lockout the bar hardly
  // rises any more while the hips still have a long way to come.
  const rows = make(best, 400), sums = [0]
  rows.slice(1).forEach((r, i) => sums.push(sums[i] + Math.hypot(...r.way.map((x, k) => x - rows[i].way[k]))))
  const even = (key) => Array.from({ length: 101 }, (_, i) => {
    const x = (i / 100) * sums.at(-1), k = Math.min(399, Math.max(0, sums.findIndex((y) => y >= x) - 1))
    return mix(rows[k][key], rows[k + 1][key], clamp((x - sums[k]) / (sums[k + 1] - sums[k])))
  })
  return { past, knee: even('knee'), hip: even('hipz'), q: even('q'), lean: even('lean'), ahead: even('ahead'), room: Math.min(...rows.map((r) => r.room)), best }
}
/** Hangs the trunk over a bar at `bar`: straight arms, shoulders `ahead` of it, back at `lean`. */
function bend(pose, was, { lean, ahead }, bar) {
  const load = both(was, 'hand'), from = both(was, 'shoulder'), arms = from.distanceTo(load)
  const to = v(from.x, bar.y + Math.sqrt(Math.max(0.01, arms * arms - ahead * ahead)), bar.z + ahead)
  pose.move(WHOLE, shift(to.clone().sub(from)))
  pose.move([...TORSO, ...LEGS], about(to, X, lean - leanOf(pose)))
}
const feetOf = (p) => Object.fromEntries(SIDES.map((s) => [s, { ankle: p.ankle(s), joint: p.joints[`foot${s}`].clone() }]))

export function relive(id, clip) {
  const o = planOf(id), path = new Path(clip)
  if (o.kind === 'walk') return gait(id, clip, path, o, { breathe, finish, elbowsOf, pack })
  const ends = span(path)
  path.heights = path.poses.map((p, k) => { const bar = path.extra.find((x) => x.key === 'bar'); return bar ? bar.data[3 * k + 1] : both(p, 'hand').y })
  const cuts = o.cuts ?? path.strokes(o.find), rulers = cuts.map((c) => path.ruler(c, o.power))
  const strokes = cuts.map((_, i) => o.strokes?.[i % o.strokes.length] ?? { way: (i % 2 === 0) === (o.first === 'down') ? 'down' : 'up' })
    .map((s, i) => ({ way: s.way, law: s.law, seconds: s.seconds ?? o[s.way], hold: s.hold ?? (i % 2 ? o.rest : o.turn) }))
  const time = o.kind === 'hold' ? clock('raise', [{ way: 'up', seconds: o.up, hold: 0.2 }, { way: 'down', seconds: o.down, hold: o.rest }]) : clock(o.law, strokes)
  const table = o.shape === 'pull' ? hingeTable(o, ends) : null
  const report = { table, give: 0, frames: time.frames, strokes: cuts, seconds: strokes.map((s) => [s.way, s.seconds, s.hold]) }
  const seat = (m) => (o.kind === 'hold' ? (path.poses.length - 1) * 0 : rulers[m.stroke](m.p))
  const load = (f) => (f.bar ? v(...f.bar) : both(f.pose, 'hand'))

  function frame(t) {
    const now = time.at(t), base = path.sample(seat(now)), pose = base.pose, feet = feetOf(pose), knees = kneesOf(pose), elbows = elbowsOf(pose)
    const goals = Object.fromEntries(SIDES.map((s) => [s, pose.joints[`grip${s}`].clone()]))
    const was = pose.copy(), place = load(base)
    let bar = base.bar ? v(...base.bar) : null
    /** Carries the load along, by the same way for both hands. */
    const carry = (d) => { for (const s of SIDES) goals[s].premultiply(shift(d)); bar?.add(d) }

    // One arm is never quite as early as the other.
    if (o.split) {
      const late = path.sample(seat(time.at(t - o.split))).pose
      pose.graft(arm('L'), late, 'chest')
      goals.L = pose.joints.gripL.clone()
      elbows.L = elbowsOf(late).L
    }
    // The trunk and the shoulder blades start before the hands do.
    if (o.lead) {
      const soon = path.sample(seat(time.at(t + o.lead))).pose
      for (const n of TORSO) pose.joints[n] = soon.joints[n].clone()
      for (const s of SIDES) {
        pose.move(arm(s), shift(soon.shoulder(s).sub(was.shoulder(s))))
        pose.move(leg(s), shift(soon.hip(s).sub(was.hip(s))))
      }
    }
    if (o.feet === 'free' && o.dangle) { // Legs that hang follow the body.
      const late = path.sample(seat(time.at(t - o.dangle))).pose
      for (const s of SIDES) pose.graft(leg(s), late, 'pelvis')
    }

    const q = clamp((place.y - ends.low.y) / (ends.high.y - ends.low.y || 1))
    if (o.shape === 'squat') {
      const deep = o.byTime ? (now.way === 'down' ? now.p : 1 - now.p) : clamp((ends.hipHigh - both(was, 'hip').y) / (ends.hipHigh - ends.hipLow))
      const part = now.way === 'down' ? lookup(TRUNK.down, deep) : lookup(TRUNK.up, 1 - deep)
      const wide = now.hold == null ? 1 : now.way === 'down' ? 1 - ease(now.hold) : 1
      const turned = about(both(pose, 'hip'), X, mix(...o.lean, mix(lookup(TRUNK.up, 1 - deep), part, now.way === 'down' ? wide : 1)) - leanOf(pose))
      const old = pose.copy()
      pose.move(UPPER, turned)
      if (o.load === 'chest') { for (const s of SIDES) goals[s].premultiply(turned); bar?.applyMatrix4(turned) }
      else carry(both(pose, 'shoulder').sub(both(old, 'shoulder')))
      if (o.line) {
        const at = (bar ?? both(pose, 'hand')).z, to = midfoot(was) + (o.over ?? 0), by = v(0, 0, (to - at) * mix(o.line[0], o.line[1], deep))
        pose.move(WHOLE, shift(by)); carry(by)
      }
    }
    if (o.shape === 'pull') {
      const up = now.way === 'up' ? now.p : 1 - now.p, q = lookup(table.q, up)
      const to = v(place.x, mix(ends.low.y, ends.high.y, q), mix(...o.line, q)), by = to.clone().sub(place)
      carry(by)
      bend(pose, was, { lean: lookup(table.lean, up), ahead: lookup(table.ahead, up) }, both(was, 'hand').add(by))
    }
    if (o.shape === 'bench') {
      const [top, bottom] = [ends.high.z, ends.low.z]
      const to = now.way === 'up' ? mix(bottom, top, 1 - (1 - q) ** 1.65) : mix(top, bottom, (1 - q) ** 0.92)
      // The two ways meet at both ends, whatever the pause does.
      carry(v(0, 0, (to - place.z) * (o.curve ?? 1) * ease(q / 0.06) * ease((1 - q) / 0.06)))
    }
    if (o.shape === 'overhead') {
      const past = bell(q, 0.24, 0.42), through = ease((q - 0.6) / 0.4), waist = pose.waist()
      pose.move(['chest', ...ARMS], about(waist, X, -5.5 * past + 1.5 * through))
      pose.move(['head'], about(waist, X, -5.5 * past + 1.5 * through)).move(['head'], about(neck(pose), X, -4 * past + 3 * through))
      pose.move(WHOLE, shift(v(0, 0, 0.012 * past)))
      carry(v(0, 0, -0.35 * Math.max(0, place.z - mix(ends.low.z, ends.high.z, q))))
    }
    if (o.trunk) pose.move(o.trunkOnly ? ['chest', 'head', ...ARMS] : UPPER, about(o.trunkOnly ? pose.waist() : both(pose, 'hip'), X, o.trunk * signal('reverse-fly', 'lean', now)))

    balance(pose, now, o, carry)
    blades(pose, was, now, t, o)
    idle(pose, t / time.seconds, o)
    breathe(pose, o, breath(now, o, strokes))
    regrip(goals, now, o, strokes)

    return { ...base, pose, bar: bar?.toArray(), feet, knees, goals, elbows }
  }

  /** What the body did under the load in the recordings: it leans against it and shifts its weight. */
  function balance(pose, now, o, carry) {
    if (!o.sway) return
    const kind = o.shape === 'squat' || o.shape === 'pull' || o.law === 'squat' ? 'squat' : 'raise', m = o.first === 'down' || kind === 'squat' ? now : now
    const k = o.sway * (kind === 'squat' ? 0.5 : 0.8), old = both(pose, 'shoulder')
    const aside = clamp(signal(kind, 'aside', m), -0.02, 0.02) * k, tilt = clamp(signal(kind, 'tilt', m), -2, 2) * k * 0.6
    const back = (o.against ?? 0) * (kind === 'raise' ? signal('raise', 'lean', m) : 0)
    pose.move(WHOLE, shift(v(aside, 0, 0)))
    pose.move(UPPER, about(both(pose, 'hip'), Z, -tilt)).move(UPPER, about(both(pose, 'hip'), X, back))
    pose.move(['head'], about(neck(pose), Z, 0.7 * tilt)).move(['head'], about(neck(pose), X, -0.6 * back))
    if (o.load !== 'fixed') carry(both(pose, 'shoulder').sub(old).multiplyScalar(o.carry ?? 1))
  }

  /** Nobody stands like a statue: the trunk is always finding its balance a little. */
  function idle(pose, turn, o) {
    const k = o.idle ?? (o.feet === 'free' || !o.sway ? 0.5 : 1), a = 2 * Math.PI * turn
    const x = 0.3 * Math.sin(a + 0.7) + 0.2 * Math.sin(2 * a + 2.1) + 0.12 * Math.sin(3 * a), z = 0.28 * Math.sin(a + 2.9) + 0.16 * Math.sin(2 * a + 0.4)
    const w = pose.waist()
    pose.move(['chest', 'head', ...ARMS], about(w, X, k * x).multiply(about(w, Z, k * z)))
    pose.move(['head'], about(neck(pose), X, -1.3 * k * x).multiply(about(neck(pose), Z, -1.2 * k * z)).multiply(about(neck(pose), Y, k * (0.8 * Math.sin(a) + 0.4 * Math.sin(2 * a + 1)))))
    if (o.kind === 'hold') pose.move(TORSO.concat(ARMS), shift(v(0, 0.0035 * Math.sin(a) + 0.0015 * Math.sin(3 * a), 0)))
  }

  /** Shoulder blades: they reach at the stretch and set first when the pull or press begins. */
  function blades(pose, was, now, t, o) {
    if (!o.blade) return
    const early = time.at(t + 0.07), out = (m) => { const p = m.stroke % 2 ? 1 - m.p : m.p; return p }
    const p = out(early), chest = pose.joints.chest
    const way = v(...o.blade).transformDirection(chest).setLength(v(...o.blade).length() * (p - 0.35))
    for (const s of SIDES) if (!o.one || o.one === s) pose.move(arm(s), shift(v(way.x * (s === 'L' ? 1 : -1), way.y, way.z)))
  }

  /** The hands settle on the handle in the pause between two reps, and give a little under the turn. */
  function regrip(goals, now, o, all) {
    if (o.grip === 0) return
    const last = now.stroke === all.length - 1 && now.hold != null ? now.hold : null
    const deg = (o.grip ?? 1) * (last != null ? 3.2 * Math.sin(Math.PI * ease(last)) ** 2 : now.hold == null ? 1.6 * Math.sin(Math.PI * now.t) ** 2 * (now.way === 'up' ? -1 : 1) : 0)
    for (const s of SIDES) {
      const at = new Vector3().setFromMatrixPosition(goals[s]), axis = X.clone().transformDirection(goals[s])
      goals[s].premultiply(about(at, axis, deg * (axis.x < 0 ? -1 : 1)))
    }
  }

  const keys = Array.from({ length: time.frames }, (_, i) => frame(i / 30))
  round(keys, o.round ?? 1.6, path.pivots)
  finish(keys, o, report)
  keys.push(keys[0])
  return pack(clip, keys, time.frames, report)
}

/** Round over time, over the seam of the loop. */
function calm(list, wide) {
  const n = list.length, reach = Math.ceil(3 * wide), w = Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * wide * wide))), sum = w.reduce((a, b) => a + b)
  return list.map((_, i) => w.reduce((s, x, j) => s + x * list[(i + j - reach + 2 * n) % n], 0) / sum)
}
/** Nothing with a mass turns a corner: rounds the way of every joint, goal and piece of equipment a little. */
function round(keys, wide, pivots) {
  const smooth = (list) => list[0].map((_, c) => calm(list.map((x) => x[c]), wide)), was = keys.map((k) => k)
  const matrices = (get, set, pivot) => {
    const by = smooth(was.map((k) => get(k).elements.slice()))
    return keys.map((_, i) => { const m = new Matrix4(); m.elements = by.map((c) => c[i]); return tidy(m, pivot) }).map((m, i) => [i, m, set])
  }
  const jobs = JOINTS.flatMap((n) => matrices((k) => k.pose.joints[n], (k, m) => { k.pose.joints[n] = m }, pivots[n]))
  for (const s of SIDES) {
    jobs.push(...matrices((k) => k.goals[s], (k, m) => { k.goals[s] = m }, v(0, 0, 0)))
    jobs.push(...matrices((k) => k.feet[s].joint, (k, m) => { k.feet[s] = { joint: m, ankle: pivots[`foot${s}`].clone().applyMatrix4(m) } }, pivots[`foot${s}`]))
    for (const name of ['knees', 'elbows']) {
      const by = smooth(was.map((k) => k[name][s].toArray()))
      keys.forEach((_, i) => jobs.push([i, v(...by.map((c) => c[i])), (k, m) => { k[name][s] = m }]))
    }
  }
  for (const [i, m, set] of jobs) set(keys[i], m)
  for (const name of ['bar', 'parts', 'rigid']) if (keys[0][name]) {
    const by = smooth(was.map((k) => k[name]))
    keys.forEach((k, i) => {
      const x = by.map((c) => c[i])
      if (name === 'rigid') for (let q = 3; q < x.length; q += 7) { const l = Math.hypot(...x.slice(q, q + 4)); for (let c = q; c < q + 4; c++) x[c] /= l }
      k[name] = x
    })
  }
}
/**
 * Solves the legs, then the arms. A limb that is nearly straight would snap open and shut, as
 * its joint moves far for the last few millimetres of reach. The bend of the joint is made
 * calm over time, and the hips or the shoulder blade take up those millimetres.
 */
function finish(keys, o, report) {
  for (const s of SIDES) {
    for (const [root, mid, end, name] of [['hip', 'knee', 'ankle', 'knees'], ['shoulder', 'elbow', 'hand', 'elbows']]) {
      const hints = stablePoles(keys, (k) => k.pose[root](s), (k) => k.pose[mid](s), (k) => k.pose[end](s))
      keys.forEach((k, i) => {
        const axis = k.pose[end](s).sub(k.pose[root](s)).normalize()
        const projected = k[name][s].clone().projectOnPlane(axis)
        const weight = ease((projected.length() - 0.012) / 0.04)
        if (weight < 1) k[name][s] = hints[i].lerp(projected.normalize(), weight).normalize()
      })
    }
  }
  const soft = (root, joint, end, goal, side, move) => {
    const rows = keys.map((k) => {
      const a = k.pose[root](side), m = k.pose[joint](side), e = k.pose[end](side), u = a.distanceTo(m), l = m.distanceTo(e), to = goal(k)
      const far = to.clone().sub(a), d = Math.min(far.length(), (u + l) * 0.9992)
      return { a, u, l, far, d, bend: Math.PI - Math.acos(clamp((u * u + l * l - d * d) / (2 * u * l), -1, 1)) }
    })
    const calmer = calm(rows.map((r) => r.bend), 2.2)
    rows.forEach((r, i) => {
      const near = 1 - ease((r.bend * DEG - 25) / 45), bend = mix(r.bend, calmer[i], near), d = Math.sqrt(r.u * r.u + r.l * r.l + 2 * r.u * r.l * Math.cos(bend))
      move(keys[i], r.far.clone().setLength(1).multiplyScalar(r.far.length() - d))
    })
  }
  if (o.feet !== 'free') {
    const by = keys.map(() => [])
    for (const s of SIDES) soft('hip', 'knee', 'ankle', (k) => k.feet[s].ankle, s, (k, d) => by[keys.indexOf(k)].push(d))
    keys.forEach((k, i) => {
      // The leg that asks for more has more to say; the other one bends a little.
      const weight = by[i].reduce((sum, d) => sum + d.y * d.y, 1e-12), y = by[i].reduce((sum, d) => sum + d.y ** 3, 0) / weight
      k.pose.move(WHOLE, shift(v(0, y, 0)))
      legsTo(k.pose, k.feet, k.knees)
      report.sink = Math.max(report.sink ?? 0, Math.abs(y))
    })
  }
  for (const s of SIDES) soft('shoulder', 'elbow', 'hand', (k) => new Vector3().setFromMatrixPosition(k.goals[s]), s, (k, d) => {
    k.pose.move(arm(s), shift(d)); report.give = Math.max(report.give, d.length())
  })
  for (const k of keys) report.give = Math.max(report.give, handsTo(k.pose, k.goals, k.elbows))
}

/** From 0, breathed out, to 1, full. Heavy lifts hold the breath through the turn. */
function breath(now, o, strokes) {
  const last = strokes.length - 1
  if (o.kind === 'hold') return now.stroke === 0 ? now.p : now.hold == null ? 1 - now.p : 0
  if (o.first === 'down' || o.brace) {
    if (now.stroke === last && now.hold != null) return ease(now.hold / 0.9) // In at the top.
    if (now.way === 'up' && now.stroke === last) return 1 - ease((now.t - 0.55) / 0.45) // Out past the hard part.
    if (o.first === 'up' && now.stroke === last) return 1 - 0.75 * ease(now.t)
    return 1
  }
  // Lighter work: out on the way up, in on the way down.
  return now.way === 'up' ? (now.hold == null ? 1 - ease(now.t) : 0) : now.hold == null ? ease(now.t * 1.05) : 1
}

export function breathe(pose, o, full) {
  const k = (o.breath ?? 1) * (full - 0.4)
  const at = v(0, 1.24, -0.03), wide = new Matrix4().makeTranslation(at).multiply(new Matrix4().makeScale(1 + 0.011 * k, 1, 1 + 0.028 * k)).multiply(new Matrix4().makeTranslation(at.clone().negate()))
  pose.joints.chest.multiply(wide)
  const up = Y.clone().transformDirection(pose.joints.chest).multiplyScalar(0.007 * k)
  pose.move(ARMS, shift(up)).move(['head'], shift(up.clone().multiplyScalar(0.6)))
  pose.move(['head'], about(neck(pose), X, -0.9 * k))
}

export function pack(clip, keys, frames, report) {
  const flat = (k) => (keys[0][k] ? Float32Array.from(keys.flatMap((f) => f[k])) : undefined)
  return {
    header: clip.header, report,
    arrays: {
      ...clip.arrays,
      depth: Float32Array.from({ length: frames }, (_, i) => i / frames),
      pose: Float32Array.from(keys.flatMap(({ pose }) => JOINTS.flatMap((n) => { const e = pose.joints[n].elements; return [0, 1, 2].flatMap((r) => [e[r], e[4 + r], e[8 + r], e[12 + r]]) }))),
      bar: flat('bar'), parts: flat('parts'), rigid: flat('rigid'),
    },
  }
}
