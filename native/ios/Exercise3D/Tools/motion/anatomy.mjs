import { Quaternion } from 'three'
import { X, Y, Z, v, BODIES } from '../poser.mjs'

const deg = 180 / Math.PI
const atan = (a, b) => Math.atan2(a, b) * deg
const asin = (a) => Math.asin(Math.min(1, Math.max(-1, a))) * deg
const dir = (m, axis) => axis.clone().transformDirection(m)
const local = (m, d) => v(...[X, Y, Z].map((a) => dir(m, a).dot(d))).normalize()
const down = v(0, -1, 0)
const unit = (a, b) => b.clone().sub(a).normalize()
// A distance or acos alone cannot distinguish hyperextension from flexion.
// Compare with the transported hinge plane (the knee bends behind the thigh).
export function hinge(proximal, distal, forward) {
  const facing = forward.clone().projectOnPlane(proximal)
  return proximal.angleTo(distal) * deg * (facing.dot(distal) < 0 ? -1 : 1)
}
export function wrist(p, side) {
  const f = p.rest === BODIES.female
  const at = f ? v(0.184, 0.541, 0) : v(0.212, 0.52, -0.004)
  if (side === 'L') at.x *= -1
  return p.at('fore2' + side, at.multiplyScalar(f ? 1.71 : 1.82))
}

export function angles(p, palm = false) {
  const { pelvis, chest, head } = p.joints,
    out = {}
  for (const [key, base, bone] of [
    ['spine', pelvis, chest],
    ['neck', chest, head],
  ]) {
    const up = local(base, dir(bone, Y)),
      face = local(base, dir(bone, Z))
    out[key + 'Flex'] = atan(up.z, up.y)
    out[key + 'Side'] = asin(up.x)
    face.applyQuaternion(new Quaternion().setFromUnitVectors(up, Y))
    out[key + 'Turn'] = atan(face.x, face.z)
  }
  for (const s of ['L', 'R']) {
    const side = s === 'L' ? -1 : 1,
      hip = p.hip(s),
      knee = p.knee(s),
      foot = p.ankle(s)
    const shoulder = p.shoulder(s),
      elbow = p.elbow(s),
      hand = p.joints['grip' + s]
    const thigh = unit(hip, knee),
      shin = unit(knee, foot),
      upper = unit(shoulder, elbow),
      fore = unit(elbow, wrist(p, s))
    const leg = local(pelvis, thigh),
      ankle = local(p.joints['foot' + s], shin)
    const u = local(chest, upper),
      f = local(hand, fore)
    const front = local(chest, dir(p.joints['upper' + s], Z))
      .projectOnPlane(u)
      .normalize()
    const neutral = Z.clone().applyQuaternion(new Quaternion().setFromUnitVectors(down, u))
    const elevation = down.angleTo(u) * deg,
      plane = Math.atan2(side * u.x, u.z)
    const a = {
      hip: atan(leg.z, -leg.y),
      hipOut: asin(leg.x * side),
      knee: hinge(thigh, shin, dir(p.joints['thigh' + s], Z).negate()),
      ankle: atan(-ankle.z, -ankle.y),
      // Resolve the same humeral elevation into its sagittal and lateral
      // components. Summing two projected Euler angles double counts overhead.
      shoulder: elevation,
      flexion: Math.max(0, elevation * Math.cos(plane)),
      abduction: Math.max(0, elevation * Math.sin(plane)),
      extension: Math.max(0, asin(-u.z)),
      rotation: side * atan(u.dot(neutral.clone().cross(front)), neutral.dot(front)),
      elbow: hinge(upper, fore, dir(p.joints['upper' + s], Z)),
      wrist: atan(f.z, f.y),
      deviation: asin(f.x * side) * (palm ? -1 : 1),
    }
    for (const [key, value] of Object.entries(a)) out[key + s] = value
  }
  return out
}
