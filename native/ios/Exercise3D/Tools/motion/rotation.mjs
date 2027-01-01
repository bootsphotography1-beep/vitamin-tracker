// Axial rotations live in the parent's frame. The bind axis is the actual
// segment of this rig, not world down. Angles are in degrees.
import { Quaternion, Matrix4 } from 'three'
import { BODIES, v, JOINTS } from '../poser.mjs'
import { turn } from '../page/skinner.js'

export const degrees = 180 / Math.PI
export const twistLimits = { shoulder: 90, hip: 45, elbow: 20, knee: 20, wrist: 10 }
export const stepLimit = 10,
  rollStepLimit = 5
// The rig represents pronation with two roll bones. Also check their
// combined excursion from the supinated bind pose (85 + 80 degrees).
export const forearmLimit = 165
export const wrap = (a) => ((((a + 180) % 360) + 360) % 360) - 180
export function shortest(a, b, t) {
  const end = a.dot(b) < 0 ? new Quaternion(-b.x, -b.y, -b.z, -b.w) : b
  return a.clone().slerp(end, t).normalize()
}

// q = swing * twist. Project the imaginary part onto the rest axis.
// At exactly 180 degrees of swing the split is undefined. Use the supplied
// reference roll there, leaving the complete half-turn in the swing.
export function split(q, axis, fallback = 0) {
  const d = q.x * axis.x + q.y * axis.y + q.z * axis.z
  const angle = Math.hypot(d, q.w) < 1e-7 ? fallback : wrap(2 * Math.atan2(d, q.w) * degrees)
  const twist = new Quaternion().setFromAxisAngle(axis, angle / degrees)
  return { angle, swing: q.clone().multiply(twist.conjugate()) }
}

export function chains(rest, palm) {
  const female = rest === BODIES.female
  return ['L', 'R'].map((s) => {
    const sign = s === 'L' ? -1 : 1
    const wrist = female ? v(0.184, 0.541, 0).multiplyScalar(1.71) : v(0.212, 0.52, -0.004).multiplyScalar(1.82)
    wrist.x *= sign
    const along = v(sign * (palm ? 0.38 : female ? 0.43 : 0.35), -1, palm ? 0.12 : 0.1).normalize()
    const across = along
      .clone()
      .cross(v(0, 0, palm ? -1 : 1))
      .normalize()
    const bind = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(across, along, across.clone().cross(along)))
    const fore = wrist.sub(rest.elbow(s)).normalize()
    return {
      s,
      bind,
      segments: {
        shoulder: ['chest', 'upper' + s, rest.elbow(s).sub(rest.shoulder(s)).normalize()],
        hip: ['pelvis', 'thigh' + s, rest.knee(s).sub(rest.hip(s)).normalize()],
        knee: ['thigh' + s, 'shin' + s, rest.ankle(s).sub(rest.knee(s)).normalize()],
        elbow: ['upper' + s, 'fore0' + s, fore],
        wrist: ['fore2' + s, 'grip' + s, along],
      },
    }
  })
}

export function rotations(p, skeleton) {
  const q = Object.fromEntries(JOINTS.map((n) => [n, turn(p.joints[n])]))
  const twists = {},
    forearms = {}
  for (const { s, bind, segments } of skeleton) {
    q['grip' + s].multiply(bind.clone().invert())
    for (const [name, [parent, child, axis]] of Object.entries(segments)) {
      const joint = name + s
      q[joint] = q[parent].clone().invert().multiply(q[child])
      twists[joint] = split(q[joint], axis).angle
    }
    for (const i of [1, 2])
      q['roll' + i + s] = q['fore' + (i - 1) + s]
        .clone()
        .invert()
        .multiply(q['fore' + i + s])
    forearms[s] = split(q['roll1' + s].clone().multiply(q['roll2' + s]), segments.elbow[2]).angle
  }
  return { q, twists, forearms }
}
export function compare(prev, curr, hit) {
  for (const [s, angle] of Object.entries(curr.forearms)) {
    if (Math.abs(angle) > forearmLimit) hit('twist/forearm' + s, Math.abs(angle) - forearmLimit)
  }
  for (const [name, q] of Object.entries(curr.q)) {
    const delta = q.angleTo(prev.q[name]) * degrees
    if (!Number.isFinite(delta)) throw Error('invalid rotation ' + name)
    if (delta > stepLimit) hit('jump/' + name, delta - stepLimit)
  }
  for (const [name, angle] of Object.entries(curr.twists)) {
    const limit = twistLimits[name.slice(0, -1)]
    const step = Math.abs(wrap(angle - prev.twists[name]))
    if (Math.abs(angle) > limit) hit('twist/' + name, Math.abs(angle) - limit)
    if (step > rollStepLimit) hit('rollStep/' + name, step - rollStepLimit)
  }
}
