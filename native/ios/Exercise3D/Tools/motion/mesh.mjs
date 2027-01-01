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
  const groups = { shoulderL: [], shoulderR: [], elbowL: [], elbowR: [], nape: [], trapezius: [] }
  // Probe the neck below the jaw and the upper trapezius on the back,
  // stopping short of the mobile deltoid and leaving out the hairline.
  const neck = body.neck()
  for (let i = 0; i < edges.length; i++) {
    const at = 3 * i
    const x = Math.abs(rest[at]),
      y = rest[at + 1] - neck.y,
      z = rest[at + 2] - neck.z
    const region =
      x < 0.052 && y >= -0.04 && y <= 0.042 && z < 0.072
        ? 'nape'
        : x >= 0.052 && x < 0.11 && y >= -0.094 && y < -0.015 && z < 0
          ? 'trapezius'
          : null
    if (!region || !edges[i].size) continue
    const ring = boundary(edges, i, 3)
    if (ring.length < 6) continue
    const lengths = [...edges[i]].map((j) => [3 * j, edgeLength(rest, at, 3 * j)]).filter(([, d]) => d >= 0.004)
    groups[region].push({ at, ring, lengths, base: recess(rest, sk.normals, { at, ring }) })
  }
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
export const meshLimit = { shoulder: 10, elbow: 12, nape: 8, trapezius: 10, strainPercent: 22, pressStrainPercent: 15 }
function edgeLength(p, a, b) {
  return Math.sqrt((p[a] - p[b]) ** 2 + (p[a + 1] - p[b + 1]) ** 2 + (p[a + 2] - p[b + 2]) ** 2)
}
export function strain(points, sites) {
  let sum = 0,
    count = 0
  for (const { at, lengths } of sites)
    for (const [b, d] of lengths) {
      sum += (edgeLength(points, at, b) / d - 1) ** 2
      count++
    }
  if (!count) throw Error('No neck edges')
  return 100 * Math.sqrt(sum / count)
}
export function meshDepth(sk, patches, hit, press = false) {
  const values = {}
  for (const [name, sites] of Object.entries(patches)) {
    const { mm } = worst(sk, sites)
    const limit = meshLimit[name.replace(/[LR]$/, '')]
    if (mm > limit) hit('mesh/' + name, mm - limit)
    values['recess' + name] = mm
    if (sites[0].lengths) {
      // RMS of fractional edge-length changes captures compression and
      // stretching without cancelling one against the other.
      const change = strain(sk.points, sites)
      const max = press ? meshLimit.pressStrainPercent : meshLimit.strainPercent
      if (change > max) hit('mesh/strain' + name, change - max)
      values['strain' + name] = change
    }
  }
  return values
}
