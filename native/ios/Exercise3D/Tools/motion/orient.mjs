// Bake continuous local turns into the clip. This runs only in pack.mjs.
import { Matrix4, Quaternion } from 'three'
import { turn } from '../page/skinner.js'
import { JOINTS, TORSO, v } from '../poser.mjs'
import { chains, degrees, rotations, shortest, split, twistLimits, wrap } from './rotation.mjs'
import { pivots } from './path.mjs'

// Keep the hint in the plane perpendicular to reach. Close to lockout the
// projected elbow/knee can shrink to zero. Carry the neighbouring bend plane
// into this frame, with more weight on samples that actually have leverage.
export function stablePoles(samples, root, middle, end) {
  const lines = samples.map((p) => end(p).sub(root(p)).normalize())
  const bends = samples.map((p, i) => middle(p).sub(root(p)).projectOnPlane(lines[i]))
  return lines.map((axis, i) => {
    const n = lines.length
    const hint = v()
    for (let k = -5; k <= 5; k++) {
      const j = (i + k + 5 * n) % n
      const q = new Quaternion().setFromUnitVectors(lines[j], axis)
      hint.addScaledVector(bends[j].clone().applyQuaternion(q), Math.exp((-k * k) / 8))
    }
    if (hint.lengthSq() < 1e-10) {
      const guide = Math.abs(axis.z) < 0.9 ? v(0, 0, 1) : v(1, 0, 0)
      return guide.projectOnPlane(axis).normalize()
    }
    return hint.normalize()
  })
}

// Average symmetric pairs about the pivot in SO(3). The duplicate closing
// sample must not get double weight.
export function smoothKeys(poses) {
  const n = poses.length - 1,
    axes = pivots(poses[0].rest)
  for (const name of JOINTS.filter((x) => !TORSO.includes(x) && !x.startsWith('grip'))) {
    const pivot = axes[name]
    const samples = poses.map((p) => ({ q: turn(p.joints[name]), at: p.at(name, pivot) }))
    for (let k = 0; k <= n; k++) {
      let { q, at } = samples[k % n],
        sum = 1
      for (let j = 1; j <= 6; j++) {
        const a = samples[(k - j + 6 * n) % n],
          b = samples[(k + j) % n]
        const w = 2 * Math.exp((-j * j) / 8)
        sum += w
        q = shortest(q, shortest(a.q, b.q, 0.5), w / sum)
        at = at.clone().lerp(a.at.clone().lerp(b.at, 0.5), w / sum)
      }
      poses[k].joints[name] = matrix(q, at, pivot)
    }
  }
}
function matrix(q, at, pivot) {
  return new Matrix4().makeRotationFromQuaternion(q).setPosition(at.clone().sub(pivot.clone().applyQuaternion(q)))
}

// Ease into the last few degrees of available roll, independently of swing.
function rollTarget(x, limit) {
  const r = Math.abs(x),
    edge = limit - 4
  return r < edge ? x : Math.sign(x) * (edge + 3 * Math.tanh((r - edge) / 3))
}
function orient(p, chain, axes) {
  const { s, bind, segments } = chain
  const q = (n) => turn(p.joints[n])
  for (const name of ['shoulder', 'hip', 'knee', 'elbow']) {
    const [parent, child, axis] = segments[name]
    const base = q(parent)
    const { swing, angle } = split(base.clone().invert().multiply(q(child)), axis)
    const target = rollTarget(angle, twistLimits[name])
    if (target === angle) continue
    const next = base.multiply(swing).multiply(new Quaternion().setFromAxisAngle(axis, target / degrees))
    p.joints[child] = matrix(next, p.at(child, axes[child]), axes[child])
  }
  // The palm belongs to the handle. Transfer excess axial hand roll up the
  // radius/ulna instead of rotating the hand off the equipment.
  const [distal, grip, handAxis] = segments.wrist
  const fore = segments.elbow[2]
  const hand = q(grip).multiply(bind.clone().invert())
  const tip = q(distal)
  for (let i = 0; i < 3; i++) {
    const x = split(tip.clone().invert().multiply(hand), handAxis).angle
    const by = x - rollTarget(x, twistLimits.wrist)
    if (Math.abs(by) < 0.001) break
    tip.multiply(new Quaternion().setFromAxisAngle(fore, by / degrees))
  }
  const base = q('fore0' + s)
  const mid = 'fore1' + s
  p.joints[mid] = matrix(shortest(base, tip, 0.5), p.at(mid, axes[mid]), axes[mid])
  p.joints[distal] = matrix(tip, p.at(distal, axes[distal]), axes[distal])
}

// Budget more of the same rep for the steepest part of the IK path. A
// uniform increment in bar height can still snap an almost straight elbow.
// Redistribute time over a cyclic neighbourhood and keep every track in sync.
function times(states, press) {
  const n = states.length - 1
  const rate = states.slice(0, n).map(({ q, twists }, i) => {
    const next = states[i + 1]
    let step = 0,
      roll = 0
    for (const name in q) step = Math.max(step, q[name].angleTo(next.q[name]) * degrees)
    for (const name in twists) roll = Math.max(roll, Math.abs(wrap(twists[name] - next.twists[name])))
    // Both ends drive the cervical chain. A steady gaze can mask a
    // fast turn at its base, particularly on a loaded hip hinge.
    const head = q.head.angleTo(next.q.head) * degrees
    const chest = q.chest.angleTo(next.q.chest) * degrees
    return Math.max(step / (press ? 6.6 : 9.1), roll / 4.3, head / 5.5, chest / 5.8)
  })
  if (Math.max(...rate) <= 1) return null
  // Pad local peaks on both sides to avoid a sudden change in speed.
  const demand = rate.map((x, i) => {
    for (let j = -5; j <= 5; j++) x = Math.max(x, rate[(i + j + n) % n] * Math.exp((-j * j) / 18))
    return x
  })
  let low = 0,
    high = 1
  for (let j = 0; j < 24; j++) {
    const base = (low + high) / 2
    if (demand.reduce((sum, x) => sum + Math.max(x, base), 0) > n) high = base
    else low = base
  }
  const sums = [0]
  for (const x of demand) sums.push(sums.at(-1) + Math.max(x, high))
  let i = 0
  return states.map((_, k) => {
    const t = (k * sums[n]) / n
    while (i < n - 1 && sums[i + 1] < t) i++
    return [i, (t - sums[i]) / (sums[i + 1] - sums[i])]
  })
}
export function orientClip(id, poses, arrays, palm) {
  const rest = poses[0].rest,
    axes = pivots(rest),
    skeleton = chains(rest, palm)
  for (const pose of poses) {
    for (const chain of skeleton) orient(pose, chain, axes)
  }
  const states = poses.map((p) => rotations(p, skeleton))
  const schedule = times(states, /overhead-press|push-press|arnold-press|military-press/.test(id))
  if (!schedule) return
  const old = poses.map((p) => p.copy())
  for (const [k, [i, t]] of schedule.entries()) {
    for (const name of JOINTS) {
      const a = old[i].joints[name],
        b = old[i + 1].joints[name]
      if (TORSO.includes(name)) {
        // Chest includes a small nonrigid breathing scale.
        poses[k].joints[name].elements = a.elements.map((x, j) => x + (b.elements[j] - x) * t)
        continue
      }
      const pivot = axes[name]
      const at = old[i].at(name, pivot).lerp(old[i + 1].at(name, pivot), t)
      poses[k].joints[name] = matrix(shortest(turn(a), turn(b), t), at, pivot)
    }
  }
  for (const name of ['bar', 'rigid', 'parts']) {
    const a = arrays[name]
    if (!a?.length) continue
    const src = a.slice(),
      width = a.length / poses.length
    for (const [k, [i, t]] of schedule.entries()) {
      for (let j = 0; j < width; j++) a[k * width + j] = src[i * width + j] * (1 - t) + src[(i + 1) * width + j] * t
      if (name === 'rigid')
        for (let j = 3; j < width; j += 7) {
          shortest(
            new Quaternion().fromArray(src, i * width + j),
            new Quaternion().fromArray(src, (i + 1) * width + j),
            t,
          ).toArray(a, k * width + j)
        }
    }
  }
}
