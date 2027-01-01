// Half-way joints. The skin at the front of a hip and behind a knee belongs to a joint that turns half as far as the
// limb, so it folds softly and does not pinch. They are worked out from the 19 joints of a clip.
import { Matrix4, Quaternion, Vector3 } from 'three'
import { girdle, helpers } from './girdle.mjs'
import { cervical, neckFrames } from './cervical.mjs'

const JOINTS = ['pelvis', 'chest', 'head', ...['L', 'R'].flatMap((s) => ['thigh', 'shin', 'foot', 'upper', 'fore0', 'fore1', 'fore2', 'grip'].map((j) => j + s))]
// [above, below, centre, side, how flat the skin lies when it stretches]
const HALF = [
  ['pelvis', 'thighL', 'hip', -1, 0.7], ['thighL', 'shinL', 'knee', -1, 0.25],
  ['pelvis', 'thighR', 'hip', 1, 0.7], ['thighR', 'shinR', 'knee', 1, 0.25],
]
export const NAMES = [...JOINTS, 'hipL', 'kneeL', 'hipR', 'kneeR']
/** Where they turn, in metres: CENTRES in the upstream motions/body.py. */
const CENTRES = {
  male: { hip: [0.092, 0.955, -0.015], knee: [0.126, 0.53, -0.045] },
  female: { hip: [0.082, 0.9, -0.022], knee: [0.089, 0.505, -0.038] },
}
const turn = (m) => new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(m))

/** Add the leg, shoulder and cervical joints to the solved pose. */
export function halfway(rows, sex, id) {
  const old = 12 * JOINTS.length, now = 12 * (NAMES.length + helpers.length + cervical.length)
  const frames = rows.length / old, out = new Float32Array(frames * now)
  for (let f = 0; f < frames; f++) {
    out.set(rows.subarray(old * f, old * (f + 1)), now * f)
    const joint = (name) => { const at = old * f + 12 * JOINTS.indexOf(name); return new Matrix4().set(...rows.subarray(at, at + 12), 0, 0, 0, 1) }
    const write = ({ elements: e }, i) => {
      out.set([e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14]], now * f + 12 * i)
    }
    girdle(joint, sex).forEach((m, i) => write(m, NAMES.length + i))
    const chain = neckFrames(joint, sex, id)
    write(chain.pop(), JOINTS.indexOf('head'))
    chain.forEach((m, i) => write(m, NAMES.length + helpers.length + i))
    HALF.forEach(([above, below, centre, side, flat], h) => {
      const a = joint(above), b = joint(below), [x, y, z] = CENTRES[sex][centre], p = new Vector3(side * x, y, z)
      const q = turn(a).slerp(turn(b), 0.5), at = p.clone().applyMatrix4(a).lerp(p.clone().applyMatrix4(b), 0.5)
      const e = new Matrix4().makeRotationFromQuaternion(q).setPosition(at.sub(p.applyQuaternion(q))).elements.map((v, i) => v * (1 - flat) + (flat * (a.elements[i] + b.elements[i])) / 2)
      out.set([e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14]], now * f + old + 12 * h)
    })
  }
  return out
}
