// Carries walk on recorded steps: people carrying a weighted case, from the CMU database
// (gait.json, see SOURCES.md). The floor moves back under the lifter like a treadmill.
import fs from 'node:fs'
import { Matrix4, Vector3 } from 'three'
import { ARMS, LEGS, TORSO, X, Y, Z, about, arm, shift, v } from '../poser.mjs'

const WALKS = JSON.parse(fs.readFileSync(new URL('./gait.json', import.meta.url), 'utf8')), LEG = 0.873, SIDES = ['L', 'R']
const TAKES = ['123_05', '123_09'], STRIDES = 2, SOLE = [-0.118, 0.155]

/** A recorded value at a share of the stride, on a smooth line through its points. */
function read(list, phase, c) {
  const n = list.length, x = (((phase % 1) + 1) % 1) * n, i = Math.floor(x), t = x - i
  const [a, b, d, e] = [-1, 0, 1, 2].map((k) => (c == null ? list[(i + k + n) % n] : list[(i + k + n) % n][c]))
  return b + 0.5 * t * (d - a + t * (2 * a - 5 * b + 4 * d - e + t * (3 * (b - d) + e - a)))
}
/** The middle of the takes. `even` gives both sides the same step, half a stride apart. */
const take = (key, phase, c) => TAKES.reduce((sum, n) => sum + read(WALKS[n][key], phase, c), 0) / TAKES.length
const both = (key, phase, c, sign) => (take(key, phase, c) + sign * take(key, phase + 0.5, c)) / 2
const step = (s, key, phase, c) => (take(`${key}L`, phase + (s === 'L' ? 0 : 0.5), c) + (c === 0 ? -1 : 1) * take(`${key}R`, phase + (s === 'L' ? 0.5 : 0), c)) / 2
const swing = (key, phase) => both(key, phase, null, -1) // Left and right take turns, so the mean is nothing.
const flat = (() => { const x = TAKES.flatMap((n) => WALKS[n].footL).sort((a, b) => a - b); return x[Math.floor(x.length * 0.62)] })()

export function gait(id, clip, path, o, { breathe, finish, elbowsOf, pack }) {
  const seconds = TAKES.reduce((sum, n) => sum + WALKS[n].seconds, 0) / TAKES.length, frames = Math.round(seconds * 30) * STRIDES
  const base = path.sample(0), middle = (k) => (p) => p[k]('L').add(p[k]('R')).multiplyScalar(0.5), hip = middle('hip'), top = middle('shoulder')
  // The middle of the walk of the source: straight up, both sides alike.
  const stand = base.pose, home = path.poses.reduce((sum, p) => sum.add(hip(p)), v(0, 0, 0)).divideScalar(path.poses.length).setX(0)
  const lowest = Math.min(...Array.from({ length: 48 }, (_, i) => take('hips', i / 48, 1)))

  const foot = (s, phase) => {
    const pitch = -(step(s, 'foot', phase) - flat) * 0.8, lift = Math.max(0, pitch - 3) * 0.72 + Math.min(0, pitch + 3)
    const ankle = v((s === 'L' ? -1 : 1) * 0.095 + 0.35 * LEG * (step(s, 'ankle', phase, 0) - (s === 'L' ? 1 : 1) * widths), LEG * step(s, 'ankle', phase, 1), home.z + LEG * (step(s, 'ankle', phase, 2) - both('hips', phase, 2, 1)))
    if (s === 'R') ankle.x = 0.095 - 0.35 * LEG * (step('L', 'ankle', phase + 0.5, 0) - widths)
    return { ankle, pitch: lift }
  }
  const widths = Array.from({ length: 48 }, (_, i) => step('L', 'ankle', i / 48, 0)).reduce((a, b) => a + b) / 48
  const under = (f) => { const a = (f.pitch * Math.PI) / 180; return Math.min(...SOLE.map((z) => f.ankle.y - 0.085 * Math.cos(a) - (z + 0.066) * Math.sin(a))) }
  // How far the recorded foot is off the floor while it stands on it: the feet are not of one size.
  const gaps = Array.from({ length: 48 }, (_, i) => under(foot('L', i / 48))).sort((a, b) => a - b), floor = gaps[14]
  const report = { give: 0, frames, strokes: 'recorded steps' }

  const keys = Array.from({ length: frames }, (_, i) => {
    const turn = i / frames, phase = turn * STRIDES, pose = stand.copy(), start = hip(pose)
    const to = v(LEG * both('hips', phase, 0, -1) * 0.8, home.y - 0.012 + LEG * (both('hips', phase, 1, 1) - lowest), home.z + 0.4 * LEG * both('hips', phase, 2, 1))
    pose.move([...TORSO, ...ARMS, ...LEGS], shift(to.clone().sub(start)))
    const level = pose.hip('L').sub(pose.hip('R')), was = { yaw: Math.atan2(level.z, -level.x), roll: Math.atan2(level.y, -level.x) }
    pose.move(['pelvis', ...LEGS], about(to, Y, swing('yaw', phase) * 0.8 + (was.yaw * 180) / Math.PI).multiply(about(to, Z, -0.45 * swing('roll', phase) + (was.roll * 180) / Math.PI)))
    // The chest turns against the hips and stays level under the load.
    const waist = pose.waist(), line = pose.shoulder('L').sub(pose.shoulder('R')), square = (Math.atan2(line.z, -line.x) * 180) / Math.PI, even = (Math.atan2(line.y, -line.x) * 180) / Math.PI
    const load = o.one ? 2.2 : 0
    pose.move(['chest', 'head', ...ARMS], about(waist, Y, square * (o.one ? 0.4 : 1) + swing('chestYaw', phase) * (o.stiff ? 0.35 : 0.7)).multiply(about(waist, Z, (o.one ? 0 : even) - load + 0.5 * swing('side', phase))).multiply(about(waist, X, 0.6 * (both('lean', phase, null, 1) - leanMean))))
    pose.move(['head'], about(pose.at('chest', pose.rest.neck()), Y, -0.8 * swing('chestYaw', phase) * (o.stiff ? 0.35 : 0.7)).multiply(about(pose.at('chest', pose.rest.neck()), Z, load * 0.8)))
    const a = 2 * Math.PI * turn
    breathe(pose, { breath: 0.9 }, 0.5 - 0.5 * Math.cos(a))

    const feet = {}, knees = {}
    for (const s of SIDES) {
      const f = foot(s, phase), gap = under(f) - floor
      f.ankle.y += -floor - gap + Math.sqrt(Math.max(0, gap) ** 2 + 0.003 ** 2) - 0.003 // On the floor, or above it.
      const p = pose.copy().plant(s, f.ankle, f.pitch), away = s === 'L' ? -1 : 1
      const out = about(f.ankle, Y, away * 6).multiply(p.joints[`foot${s}`])
      feet[s] = { ankle: f.ankle, joint: out }
      knees[s] = v(away * 0.1, 0, 1)
    }
    return { ...base, pose, bar: base.bar?.slice(), feet, knees }
  })

  // The hands hang from the shoulders with the load below them; a heavy load is slow to follow.
  const mean = (list) => list.reduce((sum, x) => sum.add(x), v(0, 0, 0)).divideScalar(list.length)
  const rest = Object.fromEntries(SIDES.map((s) => [s, mean(keys.map((k) => k.pose.shoulder(s)))]))
  const from = Object.fromEntries(SIDES.map((s) => [s, stand.hand(s).sub(stand.shoulder(s)).add(rest[s])]))
  if (o.bar) for (const s of SIDES) { const m = from.L.clone().sub(from.R).multiplyScalar(0.5); m.set(m.x, 0, 0); from[s] = from.L.clone().add(from.R).multiplyScalar(0.5).setX(0).addScaledVector(m, s === 'L' ? 1 : -1) }
  keys.forEach((k, i) => {
    const late = keys[(i - 3 + frames) % frames].pose
    k.goals = {}
    const moved = Object.fromEntries(SIDES.map((s) => { const now = k.pose.shoulder(s).sub(rest[s]), then = late.shoulder(s).sub(rest[s]); return [s, v(0.7 * then.x, o.stiff ? now.y : now.y, 0.55 * then.z)] }))
    if (o.bar) moved.L = moved.R = moved.L.clone().add(moved.R).multiplyScalar(0.5)
    for (const s of SIDES) {
      const free = o.one && s !== o.one
      const goal = from[s].clone().add(moved[s]), grip = stand.joints[`grip${s}`].clone()
      if (free) { // The free arm swings as arms do.
        const deg = 13 * Math.sin(2 * Math.PI * ((i / frames) * STRIDES - 0.02)) * (s === 'R' ? 1 : -1)
        const by = about(k.pose.shoulder(s), X, -deg), at = goal.clone().applyMatrix4(by)
        goal.copy(at).add(v(0, 0.012 * Math.abs(deg / 13), 0)); grip.premultiply(new Matrix4().makeRotationAxis(X, (-deg * Math.PI) / 180))
      }
      k.goals[s] = new Matrix4().copy(grip).setPosition(goal)
    }
    k.elbows = elbowsOf(stand)
    if (k.bar) { const d = moved.L.clone(); k.bar = v(...base.bar).add(from.L.clone().add(from.R).multiplyScalar(0.5)).sub(stand.hand('L').add(stand.hand('R')).multiplyScalar(0.5)).add(d).toArray() }
  })
  finish(keys, o, report)
  keys.push(keys[0])
  return pack(clip, keys, frames, report)
}
const leanMean = Array.from({ length: 48 }, (_, i) => take('lean', i / 48)).reduce((a, b) => a + b) / 48
