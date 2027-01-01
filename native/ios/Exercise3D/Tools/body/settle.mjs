// Rests Mike's body on its seat, pad, bench or floor. He is slimmer than the sculpt the lifts were posed with and would
// float a little. settle.json has the way per lift, measured by settle.py: metres up and forwards, degrees of tilt, the way
// of a bar that lies on the shoulders and comes to the body with the hands on it, how far the head tips back to lie down,
// and how much further a bench press comes down to reach his chest.
// The trunk goes that way; arms and legs are solved again, so hands and feet stay on what they hold or stand on.
import fs from 'node:fs'
import { Vector3 } from 'three'
import { ARMS, JOINTS, Movement, TORSO, X, about, arm, leg, mix, shift, smooth, v } from '../poser.mjs'
import { planOf } from '../motion/plan.mjs'

const SIDES = ['L', 'R'], WAY = JSON.parse(fs.readFileSync(new URL('./settle.json', import.meta.url), 'utf8'))
/** Hands or feet in the air go along with the trunk. */
export const AIRY = { hands: ['bodyweight-russian-twist', 'dead-bug', 'hollow-body-hold'], feet: ['lying-straight-leg-raise', 'dead-bug', 'hollow-body-hold', 'reverse-crunch'] }
/** These leave the floor, and need the least at the top. */
const BRIDGES = ['glute-bridge', 'towel-slide-leg-curl']
const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
/**
 * A limb that is nearly straight would snap open or shut from this small way. So it keeps the bend it had, and the
 * shoulder blade or the hip gives the rest. Returns how far.
 */
function give(pose, root, joint, end, goal, was, keep) {
  const a = pose[root], u = a.distanceTo(pose[joint]), l = pose[joint].distanceTo(pose[end]), far = goal.clone().sub(a), d = Math.min(far.length(), (u + l) * 0.9992)
  const bend = Math.PI - Math.acos(clamp((u * u + l * l - d * d) / (2 * u * l), -1, 1))
  const near = keep * (1 - smooth(clamp((was * 180 / Math.PI - 25) / 45, 0, 1))), to = mix(bend, was, near)
  return far.clone().setLength(far.length() - Math.sqrt(u * u + l * l + 2 * u * l * Math.cos(to)))
}
const bendOf = (a, b, c) => Math.PI - a.clone().sub(b).angleTo(c.clone().sub(b))
const middle = (p, k) => p[k]('L').add(p[k]('R')).multiplyScalar(0.5)

/** `clip` is what motion/rep.mjs returns. `name` is its file: lift and body. */
export function settle(name, id, clip) {
  const way = WAY[name]
  if (!way) return clip
  const [up, forward, tilt, barUp = 0, barForward = 0, nod = 0, reach = 0] = way, plan = planOf(id), poses = new Movement(clip).poses
  const heights = poses.map((p) => middle(p, 'hip').y), low = Math.min(...heights), high = Math.max(...heights)
  const carryHands = plan.load !== 'fixed' || AIRY.hands.includes(id), freeFeet = AIRY.feet.includes(id)
  const bar = clip.arrays.bar?.slice(), weight = v(0, barUp, barForward), most = [0, 0]
  // A longer rep: all that moves goes further along its own way, away from where it is with the bar at the top.
  const load = clip.arrays.bar ?? clip.arrays.rigid, each = load?.length / poses.length, height = (k) => load[each * k + 1]
  let top = 0, bottom = 0
  if (reach) poses.forEach((_, k) => { if (height(k) > height(top)) top = k; if (height(k) < height(bottom)) bottom = k })
  const longer = reach ? reach / (height(top) - height(bottom)) : 0
  const stretch = (from) => { const n = from?.length / poses.length; return longer && from ? from.map((x, i) => x + longer * (x - from[top * n + (i % n)])) : from }
  poses.forEach((pose, k) => {
    const share = BRIDGES.includes(id) ? mix(1, 0.3, smooth((heights[k] - low) / (high - low))) : 1, was = pose.copy(), hips = middle(pose, 'hip')
    pose.move([...TORSO, ...ARMS], shift(v(0, up * share, forward * share)).multiply(about(hips, X, tilt * share)))
    pose.move(['head'], about(pose.at('chest', pose.rest.neck()), X, -tilt * share - nod * (BRIDGES.includes(id) ? (share - 0.3) / 0.7 : 1)))
    const carried = (carryHands ? middle(pose, 'shoulder').sub(middle(was, 'shoulder')) : v(0, 0, 0)).add(weight)
    if (longer) carried.add(v(...[0, 1, 2].map((i) => longer * (load[each * k + i] - load[each * top + i]))))
    for (const s of SIDES) {
      const moved = pose.at('pelvis', pose.rest.hip(s)).sub(was.at('pelvis', pose.rest.hip(s))), ankle = was.ankle(s), foot = was.joints[`foot${s}`].clone()
      const knee = was.knee(s).sub(was.hip(s).add(was.ankle(s)).multiplyScalar(0.5)), elbow = was.elbow(s).sub(was.shoulder(s).add(was.hand(s)).multiplyScalar(0.5))
      pose.move(leg(s), shift(moved))
      if (!freeFeet) {
        const by = give({ hip: pose.hip(s), knee: pose.knee(s), ankle: pose.ankle(s) }, 'hip', 'knee', 'ankle', ankle, bendOf(was.hip(s), was.knee(s), was.ankle(s)), 0.8)
        most[0] = Math.max(most[0], by.length()); pose.move(leg(s), shift(by)).step(s, ankle, knee); pose.joints[`foot${s}`] = foot
      }
      const grip = was.joints[`grip${s}`].clone().premultiply(shift(carried))
      const hand = new Vector3().setFromMatrixPosition(grip)
      const by = give({ shoulder: pose.shoulder(s), elbow: pose.elbow(s), hand: pose.hand(s) }, 'shoulder', 'elbow', 'hand', hand, bendOf(was.shoulder(s), was.elbow(s), was.hand(s)), 1)
      most[1] = Math.max(most[1], by.length())
      pose.move(arm(s), shift(by)).grab(s, hand, elbow)
      pose.joints[`grip${s}`] = grip
    }
    if (bar) { bar[3 * k] += carried.x; bar[3 * k + 1] += carried.y; bar[3 * k + 2] += carried.z }
  })
  const rows = Float32Array.from(poses.flatMap((p) => JOINTS.flatMap((n) => { const e = p.joints[n].elements; return [0, 1, 2].flatMap((r) => [e[r], e[4 + r], e[8 + r], e[12 + r]]) })))
  return { ...clip, report: { ...clip.report, reach, hipGives: most[0], shoulderGives: most[1] }, arrays: { ...clip.arrays, pose: rows, bar, parts: stretch(clip.arrays.parts), rigid: stretch(clip.arrays.rigid) } }
}
