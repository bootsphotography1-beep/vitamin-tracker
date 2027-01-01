// Volume probes inside each limb. Adjacent bones share a joint and are allowed to touch.
// Test against gear triangles in their own space, including moving carriages and cables.
import { Box3, Matrix4, Quaternion, Triangle } from 'three'
import { v, Y } from '../poser.mjs'
import { wrist } from './anatomy.mjs'

const tmp = v()
function tree(faces) {
  const box = new Box3()
  for (const f of faces) box.expandByPoint(f.a).expandByPoint(f.b).expandByPoint(f.c)
  if (faces.length <= 12) return { box, faces }
  const { x, y, z } = box.getSize(tmp),
    axis = x > y && x > z ? 'x' : y > z ? 'y' : 'z'
  const mid = faces.length >> 1
  faces.sort((a, b) => a[axis] - b[axis])
  return { box, left: tree(faces.slice(0, mid)), right: tree(faces.slice(mid)) }
}
function distance(node, point, best) {
  if (node.box.distanceToPoint(point) >= best) return best
  if (!node.faces) return distance(node.right, point, distance(node.left, point, best))
  for (const f of node.faces) best = Math.min(best, f.closestPointToPoint(point, tmp).distanceTo(point))
  return best
}
export function surface(positions, indices) {
  const P = (i) => v().fromArray(positions, 3 * indices[i]),
    faces = []
  for (let i = 0; i < indices.length; i += 3) {
    const f = new Triangle(P(i), P(i + 1), P(i + 2))
    if (f.getArea() > 1e-12) faces.push(Object.assign(f, f.getMidpoint(v())))
  }
  return tree(faces)
}
function probes(p, open) {
  const groups = []
  function add(name, side, a, b, radius, core = radius * 0.55) {
    const count = Math.max(1, Math.ceil(a.distanceTo(b) / radius))
    const points = Array.from({ length: count + 1 }, (_, i) => a.clone().lerp(b, i / count))
    // Sample the bone shaft separately from the soft contact envelope. A joint
    // can rest on a pad even though its centre is close to the end of a roller.
    const n = Math.max(1, Math.ceil(a.distanceTo(b) / core))
    const shaft = Array.from({ length: n + 1 }, (_, i) => a.clone().lerp(b, i / n))
    groups.push({ name, side, points, radius, core, shaft })
  }
  add('skull', '', p.at('head', p.rest.neck().add(v(0, 0.145, 0.054))), p.at('head', p.rest.neck().add(v(0, 0.075, 0.04))), 0.065)
  add(
    'trunk',
    '',
    p.at('pelvis', p.rest.waist().add(v(0, -0.1, 0.015))),
    p.at('chest', p.rest.neck().add(v(0, -0.145, 0.05))),
    0.087,
  )
  for (const s of ['L', 'R']) {
    const a = p.ankle(s),
      w = wrist(p, s)
    add('arm', s, p.shoulder(s), p.elbow(s), 0.035)
    add('fore', s, p.elbow(s), w, 0.024)
    const end = open ? v(0, 0.09, 0).applyMatrix4(p.joints['grip' + s]) : p.hand(s)
    add('hand', s, w.clone().lerp(p.hand(s), 0.6), end, 0.028)
    add('thigh', s, p.hip(s), p.knee(s), 0.052)
    add('shin', s, p.knee(s), a, 0.032)
    add(
      'foot',
      s,
      a,
      a.clone().add(v(0, -0.04, 0.15).applyQuaternion(new Quaternion().setFromRotationMatrix(p.joints['foot' + s]))),
      0.029,
    )
  }
  return groups
}
const adjacent = new Set(['skull-trunk', 'trunk-arm', 'trunk-thigh', 'arm-fore', 'fore-hand', 'thigh-shin', 'shin-foot'])
const inverse = (p, q) => new Matrix4().makeRotationFromQuaternion(q).setPosition(p).invert()
export function contacts(p, h, frame, gear, hit) {
  const open = h.rig?.includes('-palm-')
  const body = probes(p, open)
  for (const [i, a] of body.entries())
    for (const b of body.slice(i + 1)) {
      if ((!a.side || a.side === b.side) && adjacent.has(a.name + '-' + b.name)) continue
      let d = Infinity
      for (const x of a.points) for (const y of b.points) d = Math.min(d, x.distanceToSquared(y))
      const overlap = a.radius + b.radius - Math.sqrt(d)
      if (overlap > 0) hit('self/' + a.name + a.side + '/' + b.name + b.side, 1000 * overlap)
    }
  function mesh(name, inv) {
    const root = gear(name)
    for (const a of body) {
      if (!open && a.name === 'hand') continue // Fists enclose the handle. Check the grip separately.
      let best = a.core
      for (const point of a.shaft) best = distance(root, point.clone().applyMatrix4(inv), best)
      if (best < a.core) hit('gear/' + name + '/' + a.name + a.side, 1000 * (a.core - best))
    }
  }
  if (h.stationary) mesh(h.stationary, new Matrix4())
  for (const { name, place } of h.pieces) mesh(name, inverse(v(...place), new Quaternion(...place.slice(3))))
  frame.machines.forEach(({ position, turn }, i) => mesh(h.rigid[i], inverse(position, turn)))
  if (h.prop && frame.hands.length) for (const { position, turn } of frame.hands) mesh(h.prop, inverse(position, turn))
  else if (h.prop && frame.bar) mesh(h.prop, inverse(frame.bar, new Quaternion()))
  let k = 0,
    part = -1
  for (const [shape, sx, sz, , ...fixed] of h.parts) {
    part++
    const size = typeof shape === 'string' ? gear(shape).box.getSize(v()) : v(1, 1, 1)
    const width = sx * size.x,
      deep = sz * size.z
    const [a, b] = fixed.length ? [v(...fixed), v(...fixed.slice(3))] : [frame.ends[k++], frame.ends[k++]]
    const axis = b.clone().sub(a),
      length = axis.length()
    if (length < 1e-4) continue
    const inv = inverse(a.clone().lerp(b, 0.5), new Quaternion().setFromUnitVectors(Y, axis.normalize()))
    for (const g of body) {
      if (!open && g.name === 'hand') continue
      // The cuff is a sleeve around the left ankle, represented by a solid
      // cylinder in the renderer. Its cable and the other leg still collide.
      if (h.stationary === 'set-203bf420d8dc' && part === 0 && g.side === 'L' && ['shin', 'foot'].includes(g.name)) continue
      let best = g.core
      for (const point of g.shaft) {
        const { x, y, z } = point.clone().applyMatrix4(inv)
        const d =
          shape === 2
            ? Math.max(0, Math.hypot(x, y, z) - width / 2)
            : shape === 1
              ? Math.hypot(Math.max(0, Math.abs(x) - width / 2), Math.max(0, Math.abs(z) - deep / 2))
              : Math.max(0, Math.hypot(x, z) - Math.min(width, deep) / 2)
        best = Math.min(best, Math.hypot(d, Math.max(0, Math.abs(y) - length / 2)))
      }
      if (best < g.core) hit('gear/part/' + g.name + g.side, 1000 * (g.core - best))
    }
  }
}
