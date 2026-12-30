// Moves the body and the equipment to any moment of the rep. The same maths as
// Sources/MikeExercise3D/Skinner.swift, for drawing the loops on a PC.
import { Matrix4, Quaternion, Vector3 } from 'three'

const text = new TextDecoder()

/** Reads one "MK3D" container (see pack.mjs). */
export async function open(url) {
  const reply = await fetch(url)
  if (!reply.ok) throw new Error(`${url}: ${reply.status}`)
  const bytes = await reply.arrayBuffer()
  if (text.decode(new Uint8Array(bytes, 0, 4)) !== 'MK3D') throw new Error(`${url}: not a MK3D file`)
  const start = new DataView(bytes).getUint32(4, true)
  const header = JSON.parse(text.decode(new Uint8Array(bytes, 8, start - 8)))
  const array = (key, Type) => {
    const [at, length] = header.layout[key]
    return new Type(bytes.slice(start + at, start + at + length))
  }
  return { header, array, has: (key) => key in header.layout }
}

const mix = (a, b, t) => a + (b - a) * t

export class Skinner {
  constructor(clip, rig) {
    const h = clip.header, names = rig.header.joints
    this.header = h
    this.names = names
    this.fps = h.fps
    this.depth = clip.array('depth', Float32Array)
    this.frames = this.depth.length
    this.pose = clip.array('pose', Float32Array)
    this.keys = this.pose.length / 12 / names.length
    this.bars = clip.has('bar') ? clip.array('bar', Float32Array) : null
    this.endCount = h.parts.filter((p) => p.length === 4).length * 2
    this.ends = this.endCount ? clip.array('parts', Float32Array) : null
    this.places = h.rigid.length ? clip.array('rigid', Float32Array) : null
    this.hands = (h.propJoints ?? []).map((name) => names.indexOf(name))
    this.spans = rig.array('spans', Uint8Array)
    this.bones = rig.array('bones', Uint8Array)
    this.bind = rig.array('bind', Float32Array)
    this.weld = rig.array('weld', Uint16Array)
    this.uv = rig.array('uv', Uint16Array)
    this.indices = rig.array('indices', Uint16Array)
    this.triangles = this.indices.map((i) => this.weld[i])
    this.points = new Float32Array(this.spans.length * 3)
    this.normals = new Float32Array(this.spans.length * 3)

    const faces = clip.array('faces', Uint16Array)
    this.owner = new Uint8Array(this.indices.length / 3)
    let face = 0
    h.groups.slice(1).forEach((size, i) => { for (let k = 0; k < size / 3; k++) this.owner[faces[face++]] = i + 1 })

    // Where the joints turn, as shares of body height. Hands have axes of their own.
    const female = h.rig.endsWith('-female'), palm = h.rig.includes('-palm-'), height = female ? 1.71 : 1.82
    this.pivots = names.map(() => null)
    this.restTurns = names.map(() => new Quaternion())
    this.restOrigins = names.map(() => new Vector3())
    names.forEach((name, i) => {
      const side = name.endsWith('L') ? -1 : 1
      const at = (x, y, z) => new Vector3(side * x, y, z).multiplyScalar(height)
      if (name.startsWith('upper')) this.pivots[i] = female ? at(0.081, 0.795, -0.039) : at(0.106, 0.782, -0.029)
      if (name.startsWith('fore')) this.pivots[i] = female ? at(0.132, 0.646, -0.035) : at(0.162, 0.641, -0.032)
      if (name.startsWith('grip')) {
        const along = new Vector3(side * (palm ? 0.38 : female ? 0.43 : 0.35), -1, palm ? 0.12 : 0.1).normalize()
        const across = new Vector3().crossVectors(along, new Vector3(0, 0, palm ? -1 : 1)).normalize()
        this.restTurns[i].setFromRotationMatrix(new Matrix4().makeBasis(across, along, new Vector3().crossVectors(across, along)))
        this.restOrigins[i].copy(female ? at(0.184, 0.541, 0) : at(0.212, 0.52, -0.004))
          .add(new Vector3(0, 0.09, palm ? 0 : 0.015).applyQuaternion(this.restTurns[i]))
        this.pivots[i] = new Vector3()
      }
    })

    const count = this.spans.length
    this.limb = new Uint8Array(count)
    this.rest = new Float32Array(count * 3)
    const v = new Vector3()
    for (let i = 0, k = 0; i < count; i++) {
      const end = k + this.spans[i], sum = new Vector3()
      for (; k < end; k++) {
        const j = this.bones[k], w = this.bind[4 * k + 3]
        sum.add(v.fromArray(this.bind, 4 * k).applyQuaternion(this.restTurns[j])).addScaledVector(this.restOrigins[j], w)
        if (this.spans[i] > 1 && w > 0 && /^(upper|fore)/.test(names[j])) this.limb[i] = 1
      }
      sum.toArray(this.rest, 3 * i)
    }
  }

  /** Joint `i` at pose `key`, as a matrix. */
  sample(key, i) {
    const m = this.pose.subarray(12 * (this.names.length * key + i))
    return new Matrix4().set(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11], 0, 0, 0, 1)
  }

  /** Solves the rep at `time`, counted in frames. */
  solve(time) {
    const looped = ((time % this.frames) + this.frames) % this.frames
    const first = Math.min(Math.floor(looped), this.frames - 1), next = (first + 1) % this.frames
    // The last frame goes on to the end of the path, where the rep began, not back through all of it.
    const along = mix(this.depth[first], next ? this.depth[next] : 1, looped - first) * (this.keys - 1)
    const key = Math.min(Math.floor(along), this.keys - 2), t = along - key
    const joints = this.names.map((_, i) => this.joint(key, t, i))
    this.skin(joints)
    this.shade()
    const lerp = (from, size, at) => mix(from[size * key + at], from[size * (key + 1) + at], t)
    const three = (from, size, at) => new Vector3(lerp(from, size, at), lerp(from, size, at + 1), lerp(from, size, at + 2))
    return {
      bar: this.bars ? three(this.bars, 3, 0) : null,
      hands: this.hands.map((i) => hold(joints[i])),
      ends: Array.from({ length: this.endCount }, (_, i) => three(this.ends, 3 * this.endCount, 3 * i)),
      machines: this.header.rigid.map((_, i) => {
        const size = 7 * this.header.rigid.length
        return {
          position: three(this.places, size, 7 * i),
          turn: new Quaternion(...[3, 4, 5, 6].map((k) => lerp(this.places, size, 7 * i + k))).normalize(),
        }
      }),
    }
  }

  joint(key, t, i) {
    const a = this.sample(key, i), b = this.sample(key + 1, i), pivot = this.pivots[i]
    if (!pivot || t <= 0 || t >= 1) {
      a.elements.forEach((v, k) => { a.elements[k] = mix(v, b.elements[k], t) })
      return a
    }
    // Turn about the joint. A plain mix of two rotations would thin the limb.
    const q = turn(a).slerp(turn(b), t)
    const moved = pivot.clone().applyMatrix4(a).lerp(pivot.clone().applyMatrix4(b), t)
    return new Matrix4().makeRotationFromQuaternion(q).setPosition(moved.sub(pivot.clone().applyQuaternion(q)))
  }

  skin(joints) {
    const { bones, bind, spans, limb, rest, points } = this
    const real = [], dual = []
    joints.forEach((m, i) => {
      const q = turn(m).multiply(this.restTurns[i].clone().conjugate())
      const shift = new Vector3().setFromMatrixPosition(m).sub(this.restOrigins[i].clone().applyQuaternion(q))
      const d = new Quaternion(shift.x, shift.y, shift.z, 0).multiply(q)
      real.push([q.x, q.y, q.z, q.w])
      dual.push([d.x / 2, d.y / 2, d.z / 2, d.w / 2])
    })
    const e = joints.map((m) => m.elements)
    for (let i = 0, k = 0; i < spans.length; i++) {
      const end = k + spans[i]
      let x = 0, y = 0, z = 0
      if (limb[i]) {
        let rx = 0, ry = 0, rz = 0, rw = 0, dx = 0, dy = 0, dz = 0, dw = 0
        for (; k < end; k++) {
          const r = real[bones[k]], d = dual[bones[k]]
          let w = bind[4 * k + 3]
          if (rx * r[0] + ry * r[1] + rz * r[2] + rw * r[3] < 0) w = -w
          rx += w * r[0]; ry += w * r[1]; rz += w * r[2]; rw += w * r[3]
          dx += w * d[0]; dy += w * d[1]; dz += w * d[2]; dw += w * d[3]
        }
        const px = rest[3 * i], py = rest[3 * i + 1], pz = rest[3 * i + 2]
        const s = 2 / Math.max(1e-12, rx * rx + ry * ry + rz * rz + rw * rw)
        const ax = ry * pz - rz * py + rw * px, ay = rz * px - rx * pz + rw * py, az = rx * py - ry * px + rw * pz
        x = px + s * (ry * az - rz * ay + rw * dx - dw * rx + ry * dz - rz * dy)
        y = py + s * (rz * ax - rx * az + rw * dy - dw * ry + rz * dx - rx * dz)
        z = pz + s * (rx * ay - ry * ax + rw * dz - dw * rz + rx * dy - ry * dx)
      } else {
        for (; k < end; k++) {
          const m = e[bones[k]], a = bind[4 * k], b = bind[4 * k + 1], c = bind[4 * k + 2], w = bind[4 * k + 3]
          x += m[0] * a + m[4] * b + m[8] * c + m[12] * w
          y += m[1] * a + m[5] * b + m[9] * c + m[13] * w
          z += m[2] * a + m[6] * b + m[10] * c + m[14] * w
        }
      }
      points[3 * i] = x; points[3 * i + 1] = y; points[3 * i + 2] = z
    }
  }

  shade() {
    const { points: p, normals: n, triangles } = this
    n.fill(0)
    for (let i = 0; i < triangles.length; i += 3) {
      const a = 3 * triangles[i], b = 3 * triangles[i + 1], c = 3 * triangles[i + 2]
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2]
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2]
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx
      for (const v of [a, b, c]) { n[v] += x; n[v + 1] += y; n[v + 2] += z }
    }
    for (let i = 0; i < n.length; i += 3) {
      const size = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1
      n[i] /= size; n[i + 1] /= size; n[i + 2] /= size
    }
  }
}

export function turn(m) {
  const e = m.elements
  // A mirrored or stretched matrix still has to give a clean turn, like simd_quatf does.
  const x = new Vector3(e[0], e[1], e[2]).normalize(), y = new Vector3(e[4], e[5], e[6])
  y.addScaledVector(x, -x.dot(y)).normalize()
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, new Vector3().crossVectors(x, y)))
}

function hold(m) {
  return { position: new Vector3().setFromMatrixPosition(m), turn: turn(m) }
}
