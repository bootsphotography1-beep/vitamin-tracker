// Pack-time thoracic and cervical chain. The skull is the last link.
import { Matrix4, Quaternion } from 'three'
import { BODIES, X, Y, v, smooth } from '../poser.mjs'
import { turn } from '../page/skinner.js'
import { degrees } from '../motion/rotation.mjs'

export const cervical = ['thoracic', 'lowerCervical', 'upperCervical']
export const pressFamily = new Set([
  'barbell-overhead-press',
  'barbell-push-press',
  'dumbbell-seated-overhead-press',
  'arnold-press',
])
const ramp = (a, b, x) => smooth(Math.min(1, Math.max(0, (x - a) / (b - a))))

// Each level inherits the position of its pivot from its parent. Never
// translate the skull independently to manufacture clearance for the bar.
function link(parent, pivot, q) {
  const at = pivot.clone().applyMatrix4(parent)
  return new Matrix4().makeRotationFromQuaternion(q).setPosition(at.sub(pivot.clone().applyQuaternion(q)))
}
export function pressChain(chest, body, height, barbell) {
  const neck = body.neck()
  const base = turn(chest)
  const up = Y.clone().applyQuaternion(base)
  const pitch = Math.atan2(up.z, up.y)
  const pass = Math.exp(-(((height - 0.22) / 0.15) ** 2)) * (barbell ? 1 : 0.22)
  // Unwind the small upper-back extension as the bar passes the brow.
  // Keep a little of the bench angle when seated. Distribute the rest
  // of the gaze correction above C7, with a small counterturn at the skull.
  const extension = (-1.15 * pass) / degrees
  const gaze = new Quaternion().setFromAxisAngle(X, 0.15 * pitch)
  const bend = (by) => new Quaternion().setFromAxisAngle(X, by)
  const thoracic = link(chest, neck.clone().addScaledVector(Y, -0.12), base.clone().multiply(bend(extension)))
  const lower = link(
    thoracic,
    neck.clone().addScaledVector(Y, -0.055),
    base
      .clone()
      .slerp(gaze, 0.26)
      .multiply(bend(1.45 * extension)),
  )
  const upper = link(
    lower,
    neck.clone().addScaledVector(Y, 0.004),
    base
      .clone()
      .slerp(gaze, 0.68)
      .multiply(bend(0.7 * extension)),
  )
  const head = link(upper, neck.clone().addScaledVector(Y, 0.064), gaze)
  return [thoracic, lower, upper, head]
}

export function neckFrames(joint, sex, id) {
  const chest = joint('chest'),
    body = BODIES[sex]
  if (pressFamily.has(id)) {
    const height =
      ['L', 'R'].reduce(
        (sum, s) => sum + joint('grip' + s).elements[13] - body.shoulder(s).applyMatrix4(joint('upper' + s)).y,
        0,
      ) / 2
    return pressChain(chest, body, height, id.startsWith('barbell'))
  }
  // Retain the gaze and contact points of supported and prone exercises,
  // interpolating the intermediate transforms around the neck pivot.
  const head = joint('head'),
    neck = body.neck()
  return [0.05, 0.32, 0.7]
    .map((t) => {
      const q = turn(chest).slerp(turn(head), t)
      const at = neck.clone().applyMatrix4(chest).lerp(neck.clone().applyMatrix4(head), t)
      return new Matrix4().makeRotationFromQuaternion(q).setPosition(at.sub(neck.clone().applyQuaternion(q)))
    })
    .concat(head)
}

// Cross-fade up the trapezius, neck and skull. Attenuate shoulder
// influence towards the spine so a shrug cannot pull the nape sideways.
export function neckSkin(sections, names, sex) {
  const { spans, bones, bind } = sections
  const data = new Float32Array(Uint8Array.from(bind).buffer)
  const neck = BODIES[sex].neck()
  const chain = ['chest', ...cervical, 'head'].map((n) => names.indexOf(n))
  const shoulder = BODIES[sex].shoulder('R').x
  const list = [],
    values = [],
    counts = []
  for (let i = 0, k = 0; i < spans.length; i++) {
    const start = k,
      p = v()
    let trunk = true
    for (let n = 0; n < spans[i]; n++, k++) {
      p.add(v().fromArray(data, 4 * k))
      if (!/^(chest|head|clavicle|scapula|deltoid|humerus|upper)/.test(names[bones[k]])) trunk = false
    }
    const y = p.y - neck.y
    // The trapezius fans farther out on the back. Taper before the
    // anterior deltoid, especially on the narrower shoulder girdle.
    const back = ramp(0, 0.065, neck.z - p.z)
    const width = Math.min(0.17, shoulder + 0.032 * back)
    const share = trunk
      ? (1 - ramp(0.058 + 0.02 * back, width, Math.abs(p.x))) * ramp(-0.183, -0.101, y) * (1 - ramp(0.085, 0.13, y))
      : 0
    if (!share) {
      counts.push(spans[i])
      for (let j = start; j < k; j++) {
        list.push(bones[j])
        values.push(...data.subarray(4 * j, 4 * j + 4))
      }
      continue
    }
    const offset = list.length
    for (let j = start; j < k; j++)
      if (share < 1) {
        const name = names[bones[j]]
        // Tiny upper-arm weights cross the midline on the female sculpt.
        // Keep them in the linear blend using the identical shaft matrix.
        list.push(name.startsWith('upper') ? names.indexOf('humerus' + name.at(-1)) : bones[j])
        for (let a = 0; a < 4; a++) values.push((1 - share) * data[4 * j + a])
      }
    const cuts = [1, ramp(-0.15, -0.066, y), ramp(-0.095, -0.006, y), ramp(-0.038, 0.045, y), ramp(0.016, 0.085, y), 0]
    chain.forEach((bone, index) => {
      const mass = share * (cuts[index] - cuts[index + 1])
      if (mass > 0) {
        list.push(bone)
        values.push(p.x * mass, p.y * mass, p.z * mass, mass)
      }
    })
    counts.push(list.length - offset)
  }
  return {
    ...sections,
    spans: Buffer.from(counts),
    bones: Buffer.from(list),
    bind: Buffer.from(Float32Array.from(values).buffer),
  }
}
