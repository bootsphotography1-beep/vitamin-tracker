// Geometric checks operate on the same welded surface the renderer shades.
// Distances in mm. Positive when the centre sinks behind its neighbourhood.
import { v, Z } from '../poser.mjs'

export function recess(points, normals, { at, ring }) {
  let x = 0,
    y = 0,
    z = 0
  for (const j of ring) {
    x += points[j]
    y += points[j + 1]
    z += points[j + 2]
  }
  return (
    1000 *
    ((x / ring.length - points[at]) * normals[at] +
      (y / ring.length - points[at + 1]) * normals[at + 1] +
      (z / ring.length - points[at + 2]) * normals[at + 2])
  )
}
function boundary(edges, start, steps) {
  const visited = new Set([start])
  let frontier = [start]
  for (let i = 0; i < steps; i++) {
    const next = []
    for (const a of frontier)
      for (const b of edges[a])
        if (!visited.has(b)) {
          visited.add(b)
          next.push(b)
        }
    frontier = next
  }
  return frontier.map((i) => i * 3)
}

export function probes(sk, body) {
  const { triangles, rest } = sk
  const edges = Array.from(sk.spans, () => new Set())
  for (let k = 0; k < triangles.length; k++) {
    const a = triangles[k],
      b = triangles[k % 3 === 2 ? k - 2 : k + 1]
    edges[a].add(b)
    edges[b].add(a)
  }
  sk.points.set(rest)
  sk.shade()
  const groups = { shoulderL: [], shoulderR: [], elbowL: [], elbowR: [] }
  for (const s of ['L', 'R']) {
    const sh = body.shoulder(s),
      axis = body.elbow(s).sub(sh),
      length = axis.length()
    axis.normalize()
    const lateral = Z.clone()
      .cross(axis)
      .normalize()
      .multiplyScalar(s === 'L' ? -1 : 1)
    for (let i = 0; i < edges.length; i++) {
      if (!edges[i].size) continue
      const d = v()
          .fromArray(rest, 3 * i)
          .sub(sh),
        t = d.dot(axis) / length
      const radial = d.addScaledVector(axis, -t * length)
      if (radial.length() > 0.105 || radial.dot(lateral) < 0) continue
      const normal = v().fromArray(sk.normals, 3 * i)
      if (normal.dot(radial.normalize()) < 0.55) continue
      // Measure the exposed cap and lateral/posterior elbow. Exclude
      // the natural flexion crease on the front of the elbow.
      const joint = t >= -0.14 && t <= 0.57 ? 'shoulder' : t >= 0.77 && t <= 1.16 && radial.z < 0.45 ? 'elbow' : null
      if (!joint) continue
      const ring = boundary(edges, i, 3)
      if (ring.length < 6) continue
      const site = { at: i * 3, ring }
      const base = recess(rest, sk.normals, site)
      groups[joint + s].push({ ...site, base })
    }
  }
  for (const [key, sites] of Object.entries(groups)) if (!sites.length) throw Error('No mesh probes for ' + key)
  return groups
}

export function worst(sk, sites) {
  let mm = 0,
    at
  for (const site of sites) {
    const depth = recess(sk.points, sk.normals, site) - Math.max(0, site.base)
    if (!Number.isFinite(depth)) throw Error('Nonfinite skin position')
    if (depth > mm) {
      mm = depth
      at = site.at / 3
    }
  }
  return { mm, at }
}
// A centimetre of local indentation on the cap is conspicuous. Allow
// another 2 mm over the olecranon as the arm folds into deep flexion.
export const meshLimit = { shoulder: 10, elbow: 12 }
export function meshDepth(sk, patches, hit) {
  const values = {}
  for (const [name, sites] of Object.entries(patches)) {
    const { mm } = worst(sk, sites)
    const limit = meshLimit[name.slice(0, -1)]
    if (mm > limit) hit('mesh/' + name, mm - limit)
    values['recess' + name] = mm
  }
  return values
}
