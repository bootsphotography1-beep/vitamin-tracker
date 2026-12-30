// Reads a clip as pure geometry: which places the body and the equipment go through, no matter when.
import { Matrix4, Vector3 } from 'three'
import { JOINTS, Movement, Pose, bodyOf, v } from '../poser.mjs'

const SIDES = ['L', 'R']
/** The rest point each joint turns about, so that a mix of two poses keeps the joints together. */
export function pivots(rest) {
  const of = { pelvis: 'waist', chest: 'waist', head: 'neck', thigh: 'hip', shin: 'knee', foot: 'ankle', upper: 'shoulder', fore0: 'elbow', fore1: 'elbow', fore2: 'elbow' }
  return Object.fromEntries(JOINTS.map((n) => [n, rest[of[n.replace(/[LR]$/, '')]]?.(n.at(-1)) ?? v(0, 0, 0)]))
}

/** A clean rotation again, with the joint's own point where the mix has put it. */
export function tidy(m, pivot) {
  const e = m.elements, at = pivot.clone().applyMatrix4(m)
  const x = new Vector3(e[0], e[1], e[2]).normalize(), y = new Vector3(e[4], e[5], e[6])
  y.addScaledVector(x, -x.dot(y)).normalize()
  const turned = new Matrix4().makeBasis(x, y, new Vector3().crossVectors(x, y))
  return turned.setPosition(at.sub(pivot.clone().applyMatrix4(turned)))
}

export const marks = (p) => SIDES.flatMap((s) => [p.hand(s), p.elbow(s), p.shoulder(s), p.hip(s), p.knee(s), p.ankle(s), p.at(`foot${s}`, v(s === 'L' ? -0.17 : 0.17, 0, 0.12))])

export class Path {
  constructor(clip) {
    const m = new Movement(clip), a = clip.arrays, keys = m.poses.length
    this.header = clip.header
    this.poses = m.poses
    this.rest = bodyOf(clip.header)
    this.pivots = pivots(this.rest)
    this.extra = ['bar', 'parts', 'rigid'].filter((k) => a[k]?.length).map((k) => ({ key: k, size: a[k].length / keys, data: a[k] }))
    const rigid = this.extra.find((x) => x.key === 'rigid')
    if (rigid) { // Turns that mean the same may have opposite signs.
      rigid.data = rigid.data.slice()
      for (let i = rigid.size; i < rigid.data.length; i += 7) {
        const q = rigid.data.subarray(i + 3, i + 7), w = rigid.data.subarray(i + 3 - rigid.size, i + 7 - rigid.size)
        if (q[0] * w[0] + q[1] * w[1] + q[2] * w[2] + q[3] * w[3] < 0) q.forEach((x, k) => { q[k] = -x })
      }
    }
    this.marks = m.poses.map(marks)
    const step = (k) => {
      const moved = this.marks[k].map((p, i) => p.distanceTo(this.marks[k + 1][i]))
      if (rigid) for (let i = 0; i < rigid.size; i += 7) moved.push(Math.hypot(...[0, 1, 2].map((c) => rigid.data[rigid.size * (k + 1) + i + c] - rigid.data[rigid.size * k + i + c])))
      return { far: Math.max(...moved), sum: Math.hypot(...moved) }
    }
    this.steps = Array.from({ length: keys - 1 }, (_, k) => step(k))
  }

  /** Keys where the clip moves, cut at every stop and at every turn. */
  strokes({ still = 0.06, small = 0.12 } = {}) {
    const top = Math.max(...this.steps.map((s) => s.far)), found = []
    let from = -1
    for (let k = 0; k <= this.steps.length; k++) {
      const moves = k < this.steps.length && this.steps[k].far > still * top
      if (moves && from < 0) from = k
      if (!moves && from >= 0) { found.push([from, k]); from = -1 }
    }
    const apart = (a, b) => Math.hypot(...this.marks[a].map((p, i) => p.distanceTo(this.marks[b][i])))
    const cut = found.flatMap(([a, b]) => {
      let far = a, most = 0
      for (let k = a; k <= b; k++) if (apart(a, k) > most) [far, most] = [k, apart(a, k)]
      return apart(a, b) < 0.3 * most && far > a && far < b ? [[a, far], [far, b]] : [[a, b]]
    })
    const size = ([a, b]) => apart(a, b), most = Math.max(...cut.map(size))
    const large = cut.filter((c) => size(c) > small * most)
    // Nothing between two strokes is lost: each one starts where the last one ended.
    return large.map(([a, b], i) => [i ? Math.round((large[i - 1][1] + a) / 2) : 0, i < large.length - 1 ? Math.round((b + large[i + 1][0]) / 2) : this.poses.length - 1])
  }

  /**
   * Where along the keys a share of the way from key `a` to key `b` lies, counted by distance.
   * A `power` below 1 gives slow parts of a long way more of the time.
   */
  ruler([a, b], power = 1) {
    const fine = 8, n = (b - a) * fine, sums = [0], steps = []
    let last = marks(this.sample(a).pose)
    for (let i = 1; i <= n; i++) {
      const now = marks(this.sample(a + i / fine).pose)
      steps.push(Math.hypot(...now.map((p, k) => p.distanceTo(last[k]))) + 1e-7)
      last = now
    }
    const most = Math.max(...steps)
    for (const s of steps) sums.push(sums.at(-1) + (power === 1 ? s : Math.max(s / most, 0.004) ** power))
    return (share) => {
      const x = Math.min(1, Math.max(0, share)) * sums.at(-1)
      let lo = 0, hi = n
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (sums[m] <= x) lo = m; else hi = m }
      return a + (lo + (x - sums[lo]) / (sums[hi] - sums[lo])) / fine
    }
  }

  /** Pose and equipment at a key that may lie between two keys, on a smooth line through its neighbours. */
  sample(key) {
    const last = this.poses.length - 1, i = Math.min(Math.max(0, Math.floor(key)), last - 1), t = key - i
    const at = [Math.max(0, i - 1), i, i + 1, Math.min(last, i + 2)]
    const w = [(-t + 2 * t * t - t ** 3) / 2, (2 - 5 * t * t + 3 * t ** 3) / 2, (t + 4 * t * t - 3 * t ** 3) / 2, (t ** 3 - t * t) / 2]
    const pose = new Pose(Object.fromEntries(JOINTS.map((n) => {
      const m = new Matrix4()
      m.elements = Array.from({ length: 16 }, (_, e) => at.reduce((s, k, j) => s + w[j] * this.poses[k].joints[n].elements[e], 0))
      return [n, tidy(m, this.pivots[n])]
    })), this.rest)
    const out = { pose }
    for (const { key: name, size, data } of this.extra) {
      const x = Array.from({ length: size }, (_, c) => at.reduce((s, k, j) => s + w[j] * data[size * k + c], 0))
      if (name === 'rigid') for (let r = 3; r < size; r += 7) { const l = Math.hypot(x[r], x[r + 1], x[r + 2], x[r + 3]); for (let c = r; c < r + 4; c++) x[c] /= l }
      out[name] = x
    }
    return out
  }
}
