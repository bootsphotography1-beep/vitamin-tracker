// Reads upstream movements and re-poses them. Used by made-lifts.mjs.
//
// A joint's matrix moves a point of the resting body to where it is in the
// movement, so turning a limb means turning its matrix and those below it.
import { Matrix4, Quaternion, Vector3 } from 'three'
import fs from 'node:fs'
import path from 'node:path'

export const JOINTS = ['pelvis', 'chest', 'head', 'thighL', 'shinL', 'footL', 'upperL', 'fore0L', 'fore1L', 'fore2L', 'gripL',
  'thighR', 'shinR', 'footR', 'upperR', 'fore0R', 'fore1R', 'fore2R', 'gripR']
export const leg = (s) => ['thigh', 'shin', 'foot'].map((n) => n + s)
export const arm = (s) => ['upper', 'fore0', 'fore1', 'fore2', 'grip'].map((n) => n + s)
export const forearm = (s) => arm(s).slice(1)
export const LEGS = [...leg('L'), ...leg('R')], ARMS = [...arm('L'), ...arm('R')]
export const TORSO = ['pelvis', 'chest', 'head']

export const v = (x, y, z) => new Vector3(x, y, z)
export const X = v(1, 0, 0), Y = v(0, 1, 0), Z = v(0, 0, 1)
export const smooth = (t) => t * t * (3 - 2 * t)
export const mix = (a, b, t) => a + (b - a) * t

/** A turn of `degrees` around `axis` through `point`. */
export function about(point, axis, degrees) {
  return new Matrix4().makeTranslation(point).multiply(new Matrix4().makeRotationAxis(axis.clone().normalize(), (degrees * Math.PI) / 180))
    .multiply(new Matrix4().makeTranslation(point.clone().negate()))
}
export const shift = (d) => new Matrix4().makeTranslation(d)

/** One moment of a movement: a matrix per joint. */
export class Pose {
  constructor(joints, rest = BODIES.male) { this.joints = joints; this.rest = rest }
  copy() { return new Pose(Object.fromEntries(Object.entries(this.joints).map(([n, m]) => [n, m.clone()])), this.rest) }
  move(names, by) {
    for (const n of names) this.joints[n].premultiply(by)
    return this
  }
  /** Where a point of the resting body is now. */
  at(joint, rest) { return rest.clone().applyMatrix4(this.joints[joint]) }
  hip(s) { return this.at(`thigh${s}`, this.rest.hip(s)) }
  knee(s) { return this.at(`shin${s}`, this.rest.knee(s)) }
  ankle(s) { return this.at(`foot${s}`, this.rest.ankle(s)) }
  shoulder(s) { return this.at(`upper${s}`, this.rest.shoulder(s)) }
  elbow(s) { return this.at(`fore0${s}`, this.rest.elbow(s)) }
  waist() { return this.at('pelvis', this.rest.waist()) }
  /** The middle of the closed hand. */
  hand(s) { return new Vector3().setFromMatrixPosition(this.joints[`grip${s}`]) }
  /** Puts the limbs of another pose on this body, carried by `joint`. */
  graft(names, from, joint) {
    const by = this.joints[joint].clone().multiply(from.joints[joint].clone().invert())
    for (const n of names) this.joints[n] = by.clone().multiply(from.joints[n])
    return this
  }
  /** Turns a limb about `from` so that `to` points at `goal`. */
  swing(names, from, to, goal) {
    const q = new Quaternion().setFromUnitVectors(to.clone().sub(from).normalize(), goal.clone().sub(from).normalize())
    return this.move(names, shift(from).multiply(new Matrix4().makeRotationFromQuaternion(q)).multiply(shift(from.clone().negate())))
  }
  /** Bends hip and knee so that the ankle reaches `goal`. The knee stays on the side of `pole`. */
  step(s, goal, pole) { return this.reach(goal, pole, leg(s), () => this.hip(s), () => this.knee(s), () => this.ankle(s)) }
  /** The same for shoulder, elbow and the middle of the hand. */
  grab(s, goal, pole) { return this.reach(goal, pole, arm(s), () => this.shoulder(s), () => this.elbow(s), () => this.hand(s)) }
  /** Lets the arm hang nearly straight, with the hand at `x` and `z`. */
  hang(s, x, z, length = 0.603) {
    const from = this.shoulder(s)
    return this.grab(s, v(x, from.y - Math.sqrt(length ** 2 - (x - from.x) ** 2 - (z - from.z) ** 2), z), v(x, 0, -1))
  }
  /** Sets a foot down with its ankle at `ankle`, tipped forwards by `degrees`. */
  plant(s, ankle, degrees) {
    this.joints[`foot${s}`] = about(ankle, X, degrees).multiply(shift(ankle.clone().sub(this.rest.ankle(s))))
    return this
  }
  reach(goal, pole, names, root, middle, end) {
    const a = root(), upper = middle().distanceTo(a), lower = end().distanceTo(middle())
    const far = goal.clone().sub(a), d = Math.min(far.length(), (upper + lower) * 0.9995), way = far.normalize()
    const side = pole.clone().sub(way.clone().multiplyScalar(pole.dot(way))).normalize()
    const along = (upper * upper - lower * lower + d * d) / (2 * d)
    const bend = a.clone().addScaledVector(way, along).addScaledVector(side, Math.sqrt(Math.max(0, upper * upper - along * along)))
    this.swing(names, a, middle(), bend)
    return this.swing(names.slice(1), middle(), end(), a.clone().addScaledVector(way, d))
  }
}

/** Joint centres of the resting bodies, in metres, on the R side (the body's left). They are where two joints of a clip always agree. */
const CENTRES = {
  male: { shoulder: [0.193, 1.423, -0.053], elbow: [0.295, 1.167, -0.058], hip: [0.092, 0.955, -0.015], knee: [0.126, 0.53, -0.045], ankle: [0.145, 0.085, -0.066], waist: [0, 1.1, -0.02], neck: [0, 1.525, -0.055] },
  female: { shoulder: [0.139, 1.359, -0.067], elbow: [0.226, 1.105, -0.06], hip: [0.082, 0.9, -0.022], knee: [0.089, 0.505, -0.038], ankle: [0.105, 0.08, -0.048], waist: [0, 1.035, -0.015], neck: [0, 1.425, -0.068] },
}
export const BODIES = Object.fromEntries(Object.entries(CENTRES).map(([body, list]) => [body, Object.fromEntries(Object.entries(list).map(([n, [x, y, z]]) => [n, (s) => v(s === 'L' ? -x : x, y, z)]))]))
export const bodyOf = (header) => BODIES[header.rig.endsWith('-female') ? 'female' : 'male']

export class Movement {
  constructor({ header, arrays }) {
    this.header = header
    this.arrays = arrays
    const rows = arrays.pose, size = 12 * JOINTS.length
    this.poses = Array.from({ length: rows.length / size }, (_, k) => new Pose(Object.fromEntries(JOINTS.map((n, i) => {
      const m = rows.subarray(size * k + 12 * i, size * k + 12 * i + 12)
      return [n, new Matrix4().set(...m, 0, 0, 0, 1)]
    })), bodyOf(header)))
  }
  /** The pose at a share of the path, from 0 to 1. */
  at(share) { return this.poses[Math.round(share * (this.poses.length - 1))].copy() }
  /** Both ends of moving part `i` at pose `key`. */
  part(key, i) {
    const count = this.header.parts.filter((p) => p.length === 4).length, a = 6 * (count * key + i)
    return [v(...this.arrays.parts.subarray(a, a + 3)), v(...this.arrays.parts.subarray(a + 3, a + 6))]
  }
}

export function reader(upstream) {
  const seen = new Map()
  return (id, sex = 'male') => {
    const key = `${id}-${sex}`
    if (!seen.has(key)) seen.set(key, readClip(upstream, key))
    return seen.get(key)
  }
}

export function readClip(upstream, name) {
  const bytes = fs.readFileSync(path.join(upstream, 'data/clips', `${name}.bin`))
  if (bytes.toString('latin1', 0, 4) !== 'TTF1') throw new Error(`${name}: unknown clip format`)
  const start = bytes.readUInt32LE(4), header = JSON.parse(bytes.toString('utf8', 8, start)), good = header.paths.good
  const array = (key, Type) => {
    if (!header.layout[key]) return undefined
    const [at, length] = header.layout[key]
    return new Type(bytes.buffer.slice(bytes.byteOffset + start + at, bytes.byteOffset + start + at + length))
  }
  return { header, arrays: {
    depth: array('depth', Float32Array), pose: array(good, Float32Array), faces: array('faces', Uint16Array),
    bar: array(good + 'Bar', Float32Array), parts: array(good + 'Parts', Float32Array), rigid: array(good + 'Rigid', Float32Array),
  } }
}
