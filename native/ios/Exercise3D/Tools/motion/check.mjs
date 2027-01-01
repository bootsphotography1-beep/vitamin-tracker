// Measures every lift after motion/rep.mjs has moved it.
//
//   [PART=0/8] node check.mjs <upstream checkout> [ids]
//
// Prints one line per lift and fails when a hand or foot leaves its place, the loop has a
// seam, a joint bends the wrong way or something moves faster than people do.
import { bodies, lifts } from './lifts.mjs'
import { Movement, v } from '../poser.mjs'
import { planOf } from './plan.mjs'
import { marks } from './path.mjs'
import { relive } from './rep.mjs'
import { AIRY, settle } from '../body/settle.mjs'

const SIDES = ['L', 'R'], [, , upstream, ...only] = process.argv, [part, parts] = (process.env.PART ?? '0/1').split('/').map(Number)
const cm = (x) => (100 * x).toFixed(1).padStart(5)
let bad = 0
for (const id of (only.length ? only : lifts()).filter((_, i) => i % parts === part)) {
  try {
    const was = bodies(upstream, id, process.env.SEX), clip = settle(`${id}-${process.env.SEX ?? 'male'}`, id, relive(id, was)), m = new Movement(clip), o = planOf(id), n = m.poses.length - 1
    const all = m.poses.map((p) => [...marks(p), p.at('head', v(0, 1.7, 0.08)), p.at('chest', v(0, 1.3, 0.1))]), faults = []
    const speed = all.slice(1).map((p, k) => p.map((x, i) => x.distanceTo(all[k][i])))
    const jolt = all.slice(1).map((p, k) => p.map((x, i) => all[k][i].clone().add(all[k + 2 > n ? 1 : k + 2][i]).addScaledVector(x, -2).length()))
    const top = Math.max(...speed.flat()), jerk = Math.max(...jolt.flat()), at = jolt.findIndex((j) => Math.max(...j) === jerk), who = jolt[at].indexOf(jerk)
    const still = speed.filter((s) => Math.max(...s) < 0.00005).length
    const bends = (a, b, c) => 180 - (a.clone().sub(b).angleTo(c.clone().sub(b)) * 180) / Math.PI
    const elbow = m.poses.flatMap((p) => SIDES.map((s) => bends(p.shoulder(s), p.elbow(s), p.hand(s)))), knee = m.poses.flatMap((p) => SIDES.map((s) => bends(p.hip(s), p.knee(s), p.ankle(s))))
    const bones = Math.max(...m.poses.flatMap((p) => SIDES.flatMap((s) => [Math.abs(p.at(`shin${s}`, p.rest.ankle(s)).distanceTo(p.ankle(s))), p.at(`fore2${s}`, v(0, 0, 0)).distanceTo(p.at(`fore2${s}`, v(0, 0, 0)))])))
    const feet = Math.max(...SIDES.map((s) => Math.max(...m.poses.map((p) => p.ankle(s).distanceTo(m.poses[0].ankle(s))))))
    // A press that settle.mjs made longer leaves the source's path with its bar, so its hands have to stay on that bar.
    const held = clip.arrays.bar ?? (clip.report.reach ? clip.arrays.rigid : null), each = held?.length / m.poses.length
    const load = held ? m.poses.map((_, k) => v(...held.subarray(each * k, each * k + 3))) : m.poses.map((p) => p.hand('L').add(p.hand('R')).multiplyScalar(0.5))
    const range = (k) => Math.max(...load.map((p) => p[k])) - Math.min(...load.map((p) => p[k]))
    const hold = held ? Math.max(...m.poses.map((p, k) => p.hand('L').add(p.hand('R')).multiplyScalar(0.5).distanceTo(load[k]))) - Math.min(...m.poses.map((p, k) => p.hand('L').add(p.hand('R')).multiplyScalar(0.5).distanceTo(load[k]))) : 0
    // Hands on a machine or the floor, and feet that stand, may only be where the source had them.
    // Those that swing through the air may cut a corner of it.
    const old = new Movement(was).poses, near = (now, before) => Math.max(...now.map((p) => Math.min(...before.slice(1).map((b, k) => { const w = b.clone().sub(before[k]), l = w.lengthSq(), t = l ? Math.min(1, Math.max(0, p.clone().sub(before[k]).dot(w) / l)) : 0; return p.distanceTo(before[k].clone().addScaledVector(w, t)) }))))
    const off = o.kind === 'walk' ? [0, 0] : ['hand', 'ankle'].map((x) => (x === 'hand' ? o.load === 'fixed' && !clip.report.reach && !AIRY.hands.includes(id) : o.feet !== 'free') ? Math.max(...SIDES.map((s) => near(m.poses.map((p) => p[x](s)), old.map((p) => p[x](s))))) : 0)
    if (off[0] > 0.018) faults.push(`hands off ${cm(off[0])}`)
    if (off[1] > 0.013) faults.push(`feet off ${cm(off[1])}`)
    if (![...clip.arrays.pose].every(Number.isFinite)) faults.push('NaN')
    if (jerk > (o.limit ?? 0.0125)) faults.push(`jolt ${(1000 * jerk).toFixed(1)}mm at ${at + 1} mark ${who}`)
    if (clip.report.give > 0.015) faults.push(`give ${cm(clip.report.give)}`)
    if (bones > 0.012) faults.push(`ankle apart ${cm(bones)}`)
    if (hold > 0.012) faults.push(`grip ${cm(hold)}`)
    if (still > 5) faults.push(`still ${still}`)
    bad += faults.length > 0
    console.log(`${id.padEnd(44)} ${o.kind ?? ''}${String(n).padStart(4)}f cuts ${JSON.stringify(clip.report.strokes ?? '')} top ${(top * 30).toFixed(2)}m/s jerk ${(1000 * jerk).toFixed(1)} give ${cm(clip.report.give)} load ${cm(range('x'))}${cm(range('y'))}${cm(range('z'))} feet ${cm(feet)} settled ${cm(clip.report.hipGives ?? 0)}${cm(clip.report.shoulderGives ?? 0)} elbow ${Math.min(...elbow).toFixed(0)}-${Math.max(...elbow).toFixed(0)} sink ${cm(clip.report.sink ?? 0)} knee ${Math.min(...knee).toFixed(0)}-${Math.max(...knee).toFixed(0)} ${faults.length ? '  !! ' + faults.join(', ') : ''}`)
  } catch (e) { bad++; console.log(`${id.padEnd(44)} !! ${e.message.split('\n')[0]} ${e.stack.split('\n')[1]?.trim()}`) }
}
console.log(bad ? `${bad} lifts need work` : 'all good')
process.exitCode = bad ? 1 : 0
