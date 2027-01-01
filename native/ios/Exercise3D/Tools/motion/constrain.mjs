// Offline final IK pass after the body has been seated. All distances in metres.
import { Matrix4, Quaternion } from 'three'
import { orientClip, smoothKeys } from './orient.mjs'
import { about, arm, BODIES, JOINTS, leg, Movement, shift, v, X, Y, Z, ARMS, TORSO } from '../poser.mjs'
import { angles, wrist } from './anatomy.mjs'
import { clamp, ease } from './timing.mjs'
import { pressChain, pressFamily } from '../body/cervical.mjs'

const sides = ['L', 'R']
const sign = (s) => (s === 'L' ? -1 : 1)
const average = (p, key) => p[key]('L').add(p[key]('R')).multiplyScalar(0.5)
const along = (m, axis) => axis.clone().transformDirection(m)
const radians = Math.PI / 180
const soft = (x, w = 3) => (x <= -w ? 0 : x >= w ? x : (x + w) ** 2 / (4 * w))
const excess = (a, min, max, w) => soft(a - max, w) - soft(min - a, w)
const shiftLeg = (p, s, delta, pole) => {
  const foot = p.joints['foot' + s].clone().premultiply(shift(delta))
  p.step(s, p.ankle(s).add(delta), pole ?? p.knee(s).sub(p.hip(s).lerp(p.ankle(s), 0.5)))
  p.joints['foot' + s] = foot
}
function trunk(id, p, a) {
  const hips = average(p, 'hip')
  if (id === 'bodyweight-russian-twist' || id === 'standing-high-to-low-cable-chop') {
    const turn = about(p.waist(), along(p.joints.pelvis, Y), -0.29 * a.spineTurn)
    p.move(['chest', 'head', ...ARMS], turn)
  }
  // Keep the chin gently tucked on thrusts. On the rollout look down
  // along the arms instead of craning to see the horizon.
  if (id.endsWith('hip-thrust') || id === 'ab-wheel-rollout' || id === 'machine-plate-loaded-front-military-press') {
    p.move(['head'], about(p.at('head', p.rest.neck()), along(p.joints.chest, X), -0.55 * a.neckFlex))
  }
  // Share a deep hinge with the lower back. Keep the shoulder line and the load.
  const pitch = soft(Math.max(a.hipL, a.hipR) - 122, 7)
  if (pitch) p.move(['pelvis'], about(hips, along(p.joints.pelvis, X), -pitch))
}
function legs(id, p, a, carriage, stroke) {
  if (id === 'calf-press') {
    // The old path folded the knees and drove both feet through the sled.
    // Keep a soft knee and press with the balls of the feet on the lower edge.
    for (const s of sides) {
      const ankle = p.hip(s).add(v(sign(s) * 0.046, 0.36, 0.785))
      const pitch = -130 + 40 * stroke
      shiftLeg(p, s, ankle.sub(p.ankle(s)), v(sign(s) * 0.12, 1, -1))
      p.plant(s, p.ankle(s), pitch)
    }
    const tip = p.ankle('R').add(v(0, -0.079, 0.148).applyAxisAngle(X, (-130 + 40 * stroke) * radians))
    const travel = (tip.y + tip.z - 1.449) / 2
    carriage[1] = travel
    carriage[2] = travel + 0.209
    return
  }
  if (id === 'machine-leg-press') {
    const dy = 0.174 * (1 - stroke)
    carriage[1] += dy
    carriage[2] += dy
    for (const s of sides) shiftLeg(p, s, v(0, dy + 0.036, dy - 0.036))
  }
  if (id === 'machine-horizontal-leg-press') {
    for (const s of sides) shiftLeg(p, s, v(0, 0.08, 0))
  }
  if (id === 'sumo-deadlift')
    for (const s of sides)
      shiftLeg(
        p,
        s,
        v(),
        p
          .knee(s)
          .sub(p.hip(s).lerp(p.ankle(s), 0.5))
          .add(v(-0.006 * sign(s), 0, 0)),
      )
  if (id === 'kettlebell-deadlift') {
    for (const s of sides) shiftLeg(p, s, v(0.11 * sign(s), 0, 0), v(0.43 * sign(s), 0, 1))
  }
  if (id === 'dumbbell-step-up-high') {
    // Keep the trailing knee behind the edge while the forward foot is planted.
    const rise = clamp((average(p, 'hip').y - 0.95) / 0.49)
    const back = 0.12 * (1 - rise) * ease((Math.max(p.ankle('L').y, p.ankle('R').y) - 0.27) / 0.3)
    p.move([...TORSO, ...ARMS], shift(v(0, 0, -back)))
    for (const s of sides) {
      const ankle = p.ankle(s),
        foot = p.joints['foot' + s].clone()
      p.move(leg(s), shift(v(0, 0, -back))).step(s, ankle, v(0.15 * sign(s), 0, 1))
      p.joints['foot' + s] = foot
    }
  }
  if (id === 'reverse-nordic') {
    const tilt = about(average(p, 'knee'), X, 0.13 * (a.kneeR - 90))
    p.move([...TORSO, ...ARMS, 'thighL', 'thighR'], tilt)
  }
  if (id === 'cossack-squat') {
    for (const s of sides) {
      const pole = p.knee(s).sub(p.hip(s).lerp(p.ankle(s), 0.5))
      pole.x -= sign(s) * 0.047 * ease(a['knee' + s] / 120)
      shiftLeg(p, s, v(), pole)
    }
    // Roll the pelvis toward the extended leg without sliding either foot.
    const roll = soft(a.hipOutR - 41, 8) - soft(a.hipOutL - 41, 8)
    p.move(['pelvis'], about(average(p, 'hip'), Z, roll))
  }
  for (const s of sides) {
    const flex = angles(p)['ankle' + s]
    const by = excess(flex, -47, 37, 3)
    if (!by) continue
    const foot = p.joints['foot' + s],
      axis = along(foot, X)
    if (by > 0 && !id.includes('leg-press') && id !== 'dumbbell-step-up-high') {
      // Bring the knee back over a planted foot by sitting farther back.
      const hip = p.hip(s),
        goal = p.ankle(s),
        knee = p.knee(s)
      const pole = knee.clone().sub(hip.clone().lerp(goal, 0.5))
      pole.x += sign(s) * by * 0.009
      shiftLeg(p, s, v(), pole)
    }
    const delta = excess(angles(p)['ankle' + s], -47, 37, 3)
    p.move(['foot' + s], about(p.ankle(s), axis, delta))
    // A kneeling lifter rests on the toes. Lift the ankle as the instep unfolds.
    if (['kneeling-cable-crunch', 'bird-dog', 'reverse-nordic'].includes(id)) {
      const restHeight = id === 'reverse-nordic' ? 0.122 : 0.137
      const height = restHeight - p.ankle(s).y
      if (height > 0) {
        const pivot = p.knee(s),
          shin = p.ankle(s).sub(pivot)
        const turn = Math.asin((restHeight - pivot.y) / Math.hypot(shin.y, shin.z)) - Math.atan2(shin.y, -shin.z)
        p.move(['shin' + s, 'foot' + s], about(pivot, X, turn / radians))
      }
    }
  }
}
function moveLoad(p, delta, bar) {
  for (const s of sides) p.move(['grip' + s], shift(delta))
  if (bar) for (const [i, n] of delta.toArray().entries()) bar[i] += n
}
export function setup(id, p, bar, progress) {
  // A flexible band allows a semi-pronated grip. Leave room for the
  // forearm to roll as the hands come together.
  if (id === 'band-pull-apart')
    for (const s of sides) {
      p.move(['grip' + s], about(p.hand(s), along(p.joints['grip' + s], Y), -14 * sign(s)))
    }
  if (id === 'sumo-deadlift') moveLoad(p, v(0, 0, 0.009 * (1 - progress)), bar)
  if (['barbell-bench-press', 'barbell-incline-bench-press', 'barbell-overhead-press'].includes(id)) {
    const inset = p.rest === BODIES.female ? (id === 'barbell-overhead-press' ? 0.024 : 0.052) : 0.011
    for (const s of sides) p.move(['grip' + s], shift(v(-inset * sign(s), 0, 0)))
  }
  if (id === 'barbell-rack-pull') moveLoad(p, v(0, 0, 0.078 * (1 - progress)), bar)
  if (id === 'barbell-bent-over-row') moveLoad(p, v(0, -0.011 * (1 - progress), 0), bar)
  if (id === 'barbell-bench-press') moveLoad(p, v(0, (p.rest === BODIES.female ? 0.021 : 0.005) * progress ** 3, 0), bar)
  if (id === 'front-squat') {
    // Hold the bar on the front deltoids. Keep the rack in chest space as
    // the trunk tips, rather than pointing the elbows down behind the bar.
    const center = average(p, 'shoulder')
      .addScaledVector(along(p.joints.chest, Y), 0.085)
      .addScaledVector(along(p.joints.chest, Z), 0.095)
    center.toArray(bar)
    for (const s of sides) {
      const hand = center.clone().addScaledVector(X, 0.37 * sign(s))
      const tilt = Math.atan2(p.joints.chest.elements[6], p.joints.chest.elements[5])
      p.joints['grip' + s] = new Matrix4().makeRotationX(tilt + 25 * radians).setPosition(hand)
    }
  }
  if (id === 'dumbbell-seated-overhead-tricep-extension') {
    // Stack the palms under the upper bell with the shaft between the wrists.
    for (const s of sides) {
      p.move(['grip' + s], shift(v(sign(s) * 0.025, 0, 0)))
      p.move(['grip' + s], about(p.hand(s), Z, sign(s) * 20))
    }
  }
  if (['nordic-hamstring-curl', 'reverse-nordic', 'bodyweight-russian-twist', 'cossack-squat', 'sissy-squat'].includes(id)) {
    // The open-hand rig has straight fingers. Face the palms toward one
    // another in front of the sternum instead of interlacing the meshes.
    const center = average(p, 'hand')
    const fingers = along(p.joints.chest, v(0, 0.56, 0.83))
    for (const s of sides) {
      const back = along(p.joints.chest, X).multiplyScalar(sign(s))
      p.joints['grip' + s] = new Matrix4()
        .makeBasis(fingers.clone().cross(back), fingers, back)
        .setPosition(center.clone().addScaledVector(back, 0.08))
    }
  }
  if (id === 'machine-hip-thrust') for (const s of sides) p.move(['grip' + s], shift(v(0.026 * sign(s), 0.011, 0)))
  if (id === 'machine-seated-calf-raise') moveLoad(p, v(0, 0.045, 0))
  if (id === 'mountain-climber') moveLoad(p, v(0, 0, 0.14))
  if (id === 'bench-dips') {
    // Raise the finish to elbow extension. Bring both heels a little closer
    // to the bench so the legs still reach the floor there.
    const by = v(0, 0.114 - 0.033 * progress, 0)
    p.move([...TORSO, ...ARMS.filter((n) => !n.startsWith('grip'))], shift(by))
    for (const s of sides) {
      // Rest the heel of the palm on the bench, fingers over the edge.
      p.joints['grip' + s] = new Matrix4()
        .makeBasis(v(-1, 0, 0), v(0, -0.32, 0.9474).normalize(), v(0, 0.9474, 0.32).normalize())
        .setPosition(0.24 * sign(s), 0.514, -0.309)
      const target = p.ankle(s).add(v(0, 0, -0.058)),
        foot = p.joints['foot' + s].clone().premultiply(shift(v(0, 0, -0.058)))
      p.move(leg(s), shift(by)).step(s, target, Y)
      p.joints['foot' + s] = foot
    }
  }
  if (['barbell-squat', 'good-mornings', 'smith-machine-squat', 'barbell-box-squats'].includes(id)) {
    for (const s of sides) p.move(['grip' + s], shift(v(0.01 * sign(s), 0, 0)))
  }
  if (['barbell-overhead-press', 'dumbbell-seated-overhead-press', 'barbell-push-press', 'arnold-press'].includes(id)) {
    const top = ease((progress - 0.2) / 0.8),
      female = p.rest === BODIES.female
    const sh = average(p, 'shoulder'),
      hand = average(p, 'hand')
    const length = female ? 0.57 : 0.612
    const width = p.hand('R').x - p.shoulder('R').x
    const up = Math.sqrt(length * length - width * width)
    moveLoad(p, v(0, (sh.y + up - hand.y) * progress ** 5, (sh.z + 0.02 - hand.z) * top), bar)
  }
}
// Solve to the wrist, preserving forearm length. The elbow can swivel around
// the shoulder-wrist line without displacing a grasped handle.
export function reach(p, s, palm, id, swivel = 0) {
  const names = arm(s),
    hand = p.joints['grip' + s],
    sh = p.shoulder(s),
    el = p.elbow(s),
    w = wrist(p, s)
  const u = sh.distanceTo(el),
    l = el.distanceTo(w)
  const end = v(0, -0.09, palm ? 0 : -0.015).applyMatrix4(hand)
  const line = end.clone().sub(sh),
    d = line.length(),
    axis = line.normalize()
  const near = Math.sqrt(u * u + l * l + 2 * u * l * Math.cos(143 * radians))
  const give = excess(d, near, u + l - 0.002, 0.001)
  if (give) {
    const by = axis.clone().multiplyScalar(give)
    p.move(names.slice(0, 4), shift(by))
    sh.add(by)
    el.add(by)
    w.add(by)
  }
  const pole = el.clone().sub(sh).projectOnPlane(axis).normalize()
  if (id === 'front-squat')
    pole
      .set(0.127 * sign(s), -0.18, 0.174)
      .transformDirection(p.joints.chest)
      .projectOnPlane(axis)
      .normalize()
  const len = d - give,
    along = (u * u - l * l + len * len) / (2 * len)
  const to = sh
    .clone()
    .addScaledVector(axis, along)
    .addScaledVector(pole, Math.sqrt(Math.max(0, u * u - along * along)))
  p.swing(names.slice(0, 4), sh, el, to)
  p.swing(names.slice(1, 4), to, wrist(p, s), end)
  if (swivel) p.move(names.slice(0, 4), about(sh, axis, swivel))
}

// Constant setup angles for fixed handles. Positive swivel carries the elbow
// around the line of pull. Roll turns the palm on the handle's own axis.
const grips = {
  'parallel-bar-dips': [39, 0],
  'barbell-close-grip-bench-press': [-21, 0],
  'barbell-overhead-press': [-10, 0],
  'barbell-push-press': [-10, 0],
  'barbell-squat': [-42, 0],
  'smith-machine-squat': [-42, 0],
  'barbell-box-squats': [-42, 0],
  'good-mornings': [-42, 0],
  'machine-hack-squat': [-62, 0],
  'machine-chest-press': [20, 0],
  'lat-pulldown': [-48, 0],
  'front-squat': [0, 0],
  'pull-ups': [-6, -24],
  'machine-assisted-pull-up': [-6, -24],
  'machine-leg-press': [55, 0],
  'calf-press': [55, 0],
  'machine-plate-loaded-front-military-press': [-18, 0],
  'seated-leg-curl': [18, 0],
  'lying-leg-curl': [-9, 0],
  'machine-hip-thrust': [-15, 0],
  'standing-calf-raise-machine': [-14, 0],
  'machine-lateral-raise': [-6, 0],
  'chest-supported-t-bar-row': [-10, 0],
  'dumbbell-seated-overhead-tricep-extension': [0, 0],
}
function armFit(p, s, palm, id) {
  const straight = /^(barbell-|smith-machine-|front-squat|sumo-deadlift|good-mornings|parallel-bar-dips)/.test(id)
  const fixed = straight || ['lat-pulldown', 'machine-leg-press', 'calf-press'].includes(id)
  if (fixed) {
    const grip = p.joints['grip' + s],
      x = along(grip, X)
    const shaft =
      id === 'lat-pulldown'
        ? v(0.917, -0.399 * sign(s), 0).normalize()
        : straight && id !== 'parallel-bar-dips'
          ? X.clone()
          : Z.clone()
    if (shaft.dot(x) < 0) shaft.negate()
    const at = p.hand(s)
    p.move(
      ['grip' + s],
      shift(at)
        .multiply(new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(x, shaft)))
        .multiply(shift(at.negate())),
    )
  }
  const names = arm(s),
    initial = names.map((n) => p.joints[n].clone()),
    grip = initial[4]
  const axis = along(grip, X),
    normal = along(grip, Z),
    origin = p.hand(s)
  const [swivel, roll] = (id === 'barbell-overhead-press' && p.rest === BODIES.female ? [1, 0] : grips[id]) ?? [
    id.endsWith('bench-press') && straight ? 10 : 0,
    0,
  ]
  const start = angles(p)
  const bird = id === 'bird-dog' ? 0.7 * excess(start['rotation' + s], -75, 75, 10) : 0
  let tilt = 0,
    turn = roll
  for (let i = 0; i < 4; i++) {
    names.forEach((n, j) => {
      p.joints[n] = initial[j].clone()
    })
    p.move([names[4]], about(origin, normal, tilt)).move([names[4]], about(origin, axis, turn))
    reach(p, s, palm, id, (swivel + bird) * sign(s))
    const a = angles(p)
    const dev = excess(a['deviation' + s], -17, 17, 3),
      bend = excess(a['wrist' + s], -66, 66, 4)
    if (i === 3 || Math.abs(dev) + Math.abs(bend) < 0.05) {
      // Transport the elbow crease with the upper arm. Near full extension
      // the hinge plane is indeterminate, so use the rest frame for twist.
      const twist = excess(a['rotation' + s], -84, 84, 5)
      if (twist) p.move([names[0]], about(p.shoulder(s), p.elbow(s).sub(p.shoulder(s)), -sign(s) * twist))
      break
    }
    if (!fixed) tilt -= 0.78 * dev * sign(s)
    turn += 0.76 * bend
  }
}

function fitGear(id, p, parts, rigid) {
  // Keep rods joined when their endpoints move.
  const move = (i, x, y, z) => {
    parts[3 * i] += x
    parts[3 * i + 1] += y
    parts[3 * i + 2] += z
  }
  if (id === 'machine-assisted-pull-up') for (const i of [0, 1, 2, 3]) move(i, 0, -0.032, 0)
  if (id === 'standing-cable-leg-curl') {
    // Rotate the cuff eye toward the inside of the leg. Its line must clear
    // the hamstring when the heel approaches the glute.
    const up = p.knee('L').sub(p.ankle('L')).normalize()
    const cuff = p.ankle('L').addScaledVector(up, 0.074)
    const way = v(1, 0, 0.35).projectOnPlane(up).normalize()
    const right = up.clone().cross(way).normalize()
    cuff.toArray(rigid)
    new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(right, up, way)).toArray(rigid, 3)
    cuff.addScaledVector(way, 0.09).toArray(parts)
  }
  if (id === 'cable-kickback') move(3, 0, 0, 0.061)
  if (id === 'seated-band-row')
    for (const [i, side] of [
      [1, -1],
      [2, -1],
      [3, 1],
      [4, 1],
    ])
      move(i, side * 0.055, 0, 0.022)
  if (id === 'band-leg-curl')
    for (const [i, side] of [
      [1, -1],
      [3, 1],
    ])
      move(i, 0.086 * side, 0, 0)
  if (id === 'machine-hip-thrust')
    for (const [i, side] of [
      [6, -1],
      [7, -1],
      [12, 1],
      [13, 1],
    ])
      move(i, 0.032 * side, 0, 0)
  if (id === 'machine-lateral-raise')
    for (const [i, side] of [
      [0, -1],
      [1, -1],
      [3, -1],
      [4, -1],
      [5, -1],
      [6, 1],
      [7, 1],
      [9, 1],
      [10, 1],
      [11, 1],
    ])
      move(i, 0.014 * side, 0, 0)
  if (id === 'standing-calf-raise-machine') {
    for (const i of [2, 3, 6, 7]) move(i, i < 6 ? -0.046 : 0.046, 0, 0)
  }
  if (id === 'band-chest-press') {
    for (const [i, side] of [
      [0, -1],
      [1, 1],
    ]) {
      const q = new Quaternion().fromArray(rigid, 7 * i + 3)
      const turn = new Quaternion().setFromAxisAngle(v(1, 0, 0).applyQuaternion(q), -1.15)
      q.premultiply(turn).toArray(rigid, 7 * i + 3)
      v(0, 0.12, 0)
        .applyQuaternion(q)
        .add(v().fromArray(rigid, 7 * i))
        .toArray(parts, 6 * i)
    }
  }
  if (['cable-rope-face-pulls', 'cable-rope-overhead-tricep-extension', 'kneeling-cable-crunch'].includes(id)) {
    for (const i of [0, 6]) {
      const end = v().fromArray(parts, 3 * (i + 3)),
        w = wrist(p, i ? 'R' : 'L')
      const by = end.sub(w).normalize().multiplyScalar(0.029)
      for (const j of [3, 4, 5]) move(i + j, by.x, by.y, by.z)
    }
  }
  if (id === 'standing-high-to-low-cable-chop') {
    move(0, 0, 0, 0.04)
    move(1, 0, 0, 0.04)
    move(2, 0, 0, 0.04)
  }
  if (id === 'machine-leg-extension' || id === 'lying-leg-curl') {
    const shin = p.ankle('R').sub(p.knee('R')).normalize()
    const offset = shin.cross(X).multiplyScalar(id === 'machine-leg-extension' ? 0.016 : -0.016)
    rigid[8] += offset.y
    rigid[9] += offset.z
  }
}
// Move the pelvis over the planted feet. Preserve the existing bend plane,
// including toe-out on a wide squat, and the exact shoe transforms.
function transfer(p, delta) {
  const by = shift(delta)
  p.move([...TORSO, ...ARMS], by)
  for (const s of sides) {
    const foot = p.joints['foot' + s].clone()
    const ankle = p.ankle(s)
    const pole = p.knee(s).sub(p.hip(s).lerp(ankle, 0.5))
    p.move(leg(s), by).step(s, ankle, pole)
    p.joints['foot' + s] = foot
  }
}

// Use the actual height of the load and hips. In a push press the hands
// travel with the dip before they rise relative to the shoulder girdle.
export function followLoad(id, p, bar, progress, drop) {
  const before = average(p, 'hand')
  const upper = ['chest', 'head', ...ARMS]
  if (pressFamily.has(id)) {
    const seated = id.startsWith('dumbbell-seated')
    const drive = id === 'barbell-push-press'
    const barbell = id.startsWith('barbell')
    const height = before.y - average(p, 'shoulder').y
    const through = ease((height - 0.18) / 0.39)
    const pass = Math.exp(-(((height - 0.22) / 0.135) ** 2))
    const finish = ease((height - 0.37) / 0.24)
    const dip = drive ? clamp(drop / 0.095) : 0
    if (!seated) transfer(p, v(0, -0.012 * dip, -0.008 + 0.013 * through - 0.008 * dip))
    const pitch = (-2.2 + 3 * through - (drive ? 1.6 : 0.4) * pass + 2 * dip) * (seated ? 0.45 : 1)
    const shoulder = average(p, 'shoulder')
    const lean = about(p.waist(), X, pitch)
    p.move(['chest', 'head'], lean)
    // Carry the shoulder centre with the ribcage while the forearms stay
    // upright. The last centimetre of travel comes from a shrug.
    const delta = shoulder.clone().applyMatrix4(lean).sub(shoulder)
    delta.y += 0.011 * finish
    delta.z += barbell ? 0.012 * pass - 0.017 * finish : -0.014 * finish
    p.move(ARMS, about(shoulder, X, 0.8 * through))
    p.move(ARMS, shift(delta))
    // Share clearance with the torso. Reduce the combined lean from the
    // recorded press and the load pass, keeping both arms in chest space.
    if (id === 'barbell-overhead-press') {
      const up = along(p.joints.chest, Y)
      const adjustment = -0.39 * Math.atan2(up.z, up.y) / radians
      p.move(upper, about(p.waist(), X, adjustment))
    }
    const rise = average(p, 'hand').y - average(p, 'shoulder').y
    p.joints.head = pressChain(p.joints.chest, p.rest, rise, barbell).at(-1)
  } else if (['barbell-squat', 'front-squat', 'bodyweight-squat', 'dumbbell-goblet-squat', 'kettlebell-front-squat'].includes(id)) {
    // Sit back into the descent, then ease the knees forward at depth.
    // Counterbalance the added trunk pitch to keep the load over midfoot.
    const depth = clamp(drop / 0.4)
    const pitch = 1.9 * Math.sin(Math.PI * depth) - 0.6 * depth
    const pivot = average(p, 'hip')
    p.move(upper, about(pivot, X, pitch))
    transfer(p, v(0, 0, before.z - average(p, 'hand').z))
  } else if (id === 'barbell-bent-over-row') {
    const pull = ease(progress)
    transfer(p, v(0, -0.006 * (1 - pull), 0.008 * pull))
    p.move(upper, about(average(p, 'hip'), X, 0.6 - 1.8 * pull))
  } else return
  if (bar) {
    const delta = average(p, 'hand').sub(before)
    for (const [i, n] of delta.toArray().entries()) bar[i] += n
  }
}

export function constrain(id, clip) {
  const poses = new Movement(clip).poses,
    n = poses.length,
    { bar, rigid } = clip.arrays,
    count = rigid?.length / n
  const parts = clip.arrays.parts,
    step = parts?.length / n
  const height = poses.map((p, i) =>
    id === 'bench-dips'
      ? p.hip('R').y
      : id === 'calf-press' || id === 'machine-leg-press'
        ? rigid[i * count + 1]
        : average(p, 'hand').y,
  )
  const low = Math.min(...height),
    high = Math.max(...height)
  const standing = Math.max(...poses.map((p) => average(p, 'hip').y))
  for (const [k, p] of poses.entries()) {
    const progress = (height[k] - low) / (high - low || 1),
      a = angles(p)
    legs(id, p, a, rigid?.subarray(k * count), progress)
    trunk(id, p, angles(p))
    setup(id, p, bar?.subarray(k * 3), progress)
    if (id === 'cable-rope-overhead-tricep-extension') {
      // Keep the elbows in front of the ears instead of taking the upper
      // arms behind vertical. Carry the rope and its cable eye with them.
      const pitch = about(average(p, 'shoulder'), X, 30)
      p.move(ARMS, pitch)
      const rope = parts.subarray(k * step)
      for (const i of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13])
        v()
          .fromArray(rope, 3 * i)
          .applyMatrix4(pitch)
          .toArray(rope, 3 * i)
    }
    for (const s of sides) armFit(p, s, clip.header.rig.includes('-palm-'), id)
    if (['barbell-overhead-press', 'barbell-push-press', 'dumbbell-seated-overhead-press', 'arnold-press'].includes(id)) {
      // Let the shoulder blades elevate with the press, but keep the upper
      // arms seated. Move the load with both arms, preserving lockout.
      const rise = average(p, 'shoulder').y - p.at('chest', p.rest.shoulder('L').lerp(p.rest.shoulder('R'), 0.5)).y
      const lower = 0.48 * soft(rise - 0.009, 0.012)
      p.move(ARMS, shift(v(0, -lower, 0)))
      if (bar) bar[k * 3 + 1] -= lower
    }
    followLoad(id, p, bar?.subarray(k * 3), progress, standing - average(p, 'hip').y)
    fitGear(id, p, parts?.subarray(k * step), rigid?.subarray(k * count))
  }
  smoothKeys(poses)
  orientClip(id, poses, clip.arrays, clip.header.rig.includes('-palm-'))
  const pose = Float32Array.from(
    poses.flatMap((p) =>
      JOINTS.flatMap((n) => {
        const m = p.joints[n].elements
        return [0, 1, 2].flatMap((i) => [m[i], m[i + 4], m[i + 8], m[i + 12]])
      }),
    ),
  )
  return { ...clip, arrays: { ...clip.arrays, pose } }
}
