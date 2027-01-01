// Build the upper girdle into the rig and clip together. The live player
// and offline renderer consume the same weighted joints.
import { Quaternion, Matrix4 } from 'three'
import { BODIES, v, Y, Z, smooth } from '../poser.mjs'
import { turn } from '../page/skinner.js'
import { degrees } from '../motion/rotation.mjs'

const sides = ['L', 'R']
export const helpers = sides.flatMap((s) => ['clavicle' + s, 'scapula' + s, 'deltoid' + s, 'humerus' + s])
const ramp = (a, b, x) => smooth(Math.max(0, Math.min(1, (x - a) / (b - a))))
function segment(rest, s) {
  const origin = rest.shoulder(s)
  const axis = rest.elbow(s).sub(origin)
  const length = axis.length()
  return { origin, axis: axis.normalize(), length }
}
function anchored(q, center, at) {
  return new Matrix4().makeRotationFromQuaternion(q).setPosition(at.clone().sub(center.clone().applyQuaternion(q)))
}
export function girdle(joint, sex) {
  const chest = joint('chest'),
    base = turn(chest)
  return sides.flatMap((s) => {
    const { origin, axis } = segment(BODIES[sex], s)
    const upper = joint('upper' + s),
      at = origin.clone().applyMatrix4(upper)
    const arm = base.clone().invert().multiply(turn(upper))
    const elevation = axis.clone().applyQuaternion(arm).angleTo(Y.clone().negate())
    const out = s === 'L' ? -1 : 1
    // Allow the first 30 degrees to set the scapula. Thereafter one
    // degree of upward rotation for two of glenohumeral elevation.
    const bladeAngle = Math.max(0, elevation - 30 / degrees) / 3
    const blade = base.clone().multiply(new Quaternion().setFromAxisAngle(Z, out * bladeAngle))
    const sternum = v(out * 0.025, origin.y - 0.012, 0.025)
    const root = sternum.clone().applyMatrix4(chest)
    const neutral = origin.clone().sub(sternum).normalize().applyQuaternion(base)
    const collar = new Quaternion().setFromUnitVectors(neutral, at.clone().sub(root).normalize()).multiply(base)

    // Spread humeral roll across the cap. The shaft copies the solved
    // transform under a separate name so the cap uses the linear bind
    // coefficients below. The elbow still uses upper/fore dual quaternions.
    const sleeve = blade.clone().slerp(turn(upper), 0.56)
    return [anchored(collar, sternum, root), anchored(blade, origin, at), anchored(sleeve, origin, at), upper]
  })
}

// Smooth weighted bind positions over the welded surface. Filtering the
// four coefficients together commutes with linear skinning, so no mesh
// filter or new pose logic is needed in either player.
function diffuse(sections, rows, group, trunk) {
  const { collar, blade, sleeve, shaft } = group
  const ids = [trunk, collar, blade, sleeve, shaft]
  const verts = rows.filter((r) => r.group === group && r.t < 0.67)
  const index = new Map(verts.map((r, i) => [r.id, i]))
  const words = (b) => new Uint16Array(Uint8Array.from(b).buffer)
  const weld = words(sections.weld),
    tri = words(sections.indices).map((i) => weld[i])
  const edges = verts.map(() => new Set())
  for (let i = 0; i < tri.length; i++) {
    const a = index.get(tri[i]),
      b = index.get(tri[i % 3 === 2 ? i - 2 : i + 1])
    if (a != null && b != null) {
      edges[a].add(b)
      edges[b].add(a)
    }
  }
  const stride = ids.length * 4
  let state = new Float64Array(verts.length * stride),
    next = state.slice()
  verts.forEach(({ weights, p }, i) => {
    ids.forEach((id, j) => {
      const w = weights.get(id) ?? 0
      state.set([w * p.x, w * p.y, w * p.z, w], stride * i + 4 * j)
    })
  })
  for (let pass = 0; pass < 20; pass++) {
    edges.forEach((neighbors, i) => {
      const off = i * stride
      next.fill(0, off, off + stride)
      for (const n of neighbors) {
        for (let j = 0; j < stride; j++) next[off + j] += state[n * stride + j]
      }
      for (let j = 0; j < stride; j++) next[off + j] = (next[off + j] + 2 * state[off + j]) / (neighbors.size + 2)
    })
    ;[state, next] = [next, state]
  }
  verts.forEach((r, i) => {
    const blend = ramp(0, 0.35, r.h) * (1 - ramp(0.44, 0.66, r.t))
    const delta = v()
    let total = 0,
      original = 0
    ids.forEach((id, j) => {
      const off = stride * i + 4 * j
      total += state[off + 3]
      original += r.weights.get(id) ?? 0
      delta.add(v().fromArray(state, off))
    })
    if (total <= 0) return
    // Restore the high-frequency details of the sculpt in bind space.
    delta.multiplyScalar(-1 / total).add(r.p)
    r.offsets = new Map()
    ids.forEach((id, j) => {
      const off = stride * i + 4 * j,
        w = state[off + 3],
        factor = (blend * original) / total
      const prev = (1 - blend) * (r.weights.get(id) ?? 0)
      r.weights.set(id, prev + factor * w)
      r.offsets.set(id, v().fromArray(state, off).addScaledVector(delta, w).multiplyScalar(factor).addScaledVector(r.p, prev))
    })
  })
}

export function shoulderSkin(sections, names, sex) {
  const { spans, bones, bind } = sections
  const data = new Float32Array(Uint8Array.from(bind).buffer)
  const list = [],
    values = [],
    counts = []
  const rest = BODIES[sex]
  const groups = sides.map((s, i) => ({
    ...segment(rest, s),
    upper: names.indexOf('upper' + s),
    fore: names.indexOf('fore0' + s),
    collar: names.length + 4 * i,
    blade: names.length + 4 * i + 1,
    sleeve: names.length + 4 * i + 2,
    shaft: names.length + 4 * i + 3,
  }))
  const trunk = names.indexOf('chest')
  let k = 0
  const rows = Array.from(spans, (span, id) => {
    const first = k
    const p = v(),
      weights = new Map()
    for (let n = 0; n < span; n++, k++) {
      p.add(v().fromArray(data, 4 * k))
      weights.set(bones[k], data[4 * k + 3])
    }
    const group = groups[Number(p.x > 0)]
    const { origin, axis, length, upper, fore, collar, blade, sleeve, shaft } = group
    if (!weights.has(upper) || [...weights.keys()].some((j) => names[j].startsWith('grip'))) return { first, span }
    const t = p.clone().sub(origin).dot(axis) / length
    const chest = weights.get(trunk) ?? 0,
      arm = weights.get(upper),
      lower = weights.get(fore) ?? 0
    const area = chest + arm + lower
    const h = (arm + lower) / area
    const mobile = ramp(0.04, 0.68, h)
    const clav = (1 - mobile) * ramp(0.04, 0.42, h)
    const shoulder = mobile * (1 - ramp(0.24, 0.68, h))
    const muscle = mobile - shoulder
    const share = (lower / (arm + lower)) * ramp(0.69, 0.96, t)
    const cap = (1 - share) * (1 - ramp(0.52, 0.81, h))
    weights.set(trunk, area * (1 - mobile - clav))
    weights.set(collar, area * clav)
    weights.set(blade, area * shoulder)
    weights.set(sleeve, area * muscle * cap)
    weights.delete(upper)
    weights.set(t < 0.67 ? shaft : upper, area * muscle * (1 - share - cap))
    weights.set(fore, area * muscle * share)
    return { p, weights, t, h, group, id }
  })
  for (const group of groups) diffuse(sections, rows, group, trunk)
  for (const { first, span, weights, p, offsets } of rows) {
    if (!weights) {
      counts.push(span)
      for (let j = first; j < first + span; j++) {
        list.push(bones[j])
        values.push(...data.subarray(j * 4, j * 4 + 4))
      }
      continue
    }
    const result = [...weights].filter(([, w]) => w > 1e-6).sort((a, b) => b[1] - a[1])
    const sum = result.reduce((a, [, w]) => a + w, 0)
    counts.push(result.length)
    for (const [index, w] of result) {
      const xyz = offsets?.get(index) ?? p.clone().multiplyScalar(w)
      list.push(index)
      values.push(xyz.x / sum, xyz.y / sum, xyz.z / sum, w / sum)
    }
  }
  return {
    ...sections,
    spans: Buffer.from(counts),
    bones: Buffer.from(list),
    bind: Buffer.from(Float32Array.from(values).buffer),
  }
}
