// The 24 Mike exercises that the source has no movement of its own for. The body is
// posed from movements it has; the equipment (`bob-...`) is modelled for them in gear/.
//
// Each entry returns a clip in the source's own layout, so pack.mjs treats it like
// any other. `from` in icons.json names the movements it is built from.
import { Matrix4, Quaternion } from 'three'
import { ARMS, LEGS, Movement, TORSO, X, Y, about, leg, mix, shift, smooth, v } from './poser.mjs'

const SIDES = ['L', 'R'], out = (s) => (s === 'L' ? -1 : 1)
const BAND = ['bob-band', 1, 1, 0], CABLE = ['bob-cable', 1, 1, 0], MAT = 'bob-mat_floor'
const UPPER = [...TORSO, ...ARMS], GRIPS = ['gripL', 'gripR']

/** Down, a short stop, and back: 0 to 1 to 0 over one rep. */
function rep(t) {
  if (t < 0.44) return smooth(t / 0.44)
  if (t < 0.52) return 1
  if (t < 0.96) return 1 - smooth((t - 0.52) / 0.44)
  return 0
}

/** Draws every frame with `frame(w, t)`, which returns { pose, bar, parts, rigid }. */
function film(base, frames, frame, header) {
  const keys = Array.from({ length: frames + 1 }, (_, i) => frame(rep(i / frames), i / frames))
  const flat = (key) => {
    const values = keys.flatMap((k) => (k[key] ?? []).flatMap((x) => (Array.isArray(x) ? x : x.toArray())))
    return values.length ? Float32Array.from(values) : undefined
  }
  return {
    header: { ...base.header, prop: undefined, propJoints: undefined, stationary: undefined, pieces: [], rigid: [], parts: [], ...header },
    arrays: {
      // The path already carries the timing.
      depth: Float32Array.from({ length: frames }, (_, i) => i / frames),
      pose: Float32Array.from(keys.flatMap(({ pose }) => Object.values(pose.joints).flatMap((m) => {
        const e = m.elements
        return [0, 1, 2].flatMap((r) => [e[r], e[4 + r], e[8 + r], e[12 + r]])
      }))),
      bar: flat('bar'), parts: flat('parts'), rigid: flat('rigid'),
    },
  }
}

const piece = (name, x = 0, y = 0, z = 0) => [name, x, y, z, 0, 0, 0, 1]
/** Where a moving gear stands: its place, and optionally which ways its own X and Y point. */
const stands = (p, x, y) => {
  const q = new Quaternion()
  if (x) {
    const side = x.clone().normalize(), up = y.clone().addScaledVector(side, -y.dot(side)).normalize()
    q.setFromRotationMatrix(new Matrix4().makeBasis(side, up, side.clone().cross(up)))
  }
  return [p.x, p.y, p.z, q.x, q.y, q.z, q.w]
}
/** The way a hand holds something, from its thumb side to the other. */
const held = (pose, s) => X.clone().transformDirection(pose.joints[`grip${s}`])
/** Turns only the hand. What it held along `was` in the pose `before` lies along `to` afterwards. */
const twist = (pose, s, before, was, to) => {
  const h = pose.hand(s), grip = `grip${s}`
  const now = was.clone().transformDirection(before.joints[grip].clone().invert()).transformDirection(pose.joints[grip])
  return pose.swing([grip], h, h.clone().add(now), h.clone().add(to))
}

/** Both hands on the outer, slanted grips of an EZ bar. Returns where the bar is. */
function holdEz(pose, under) {
  const middle = pose.hand('L').add(pose.hand('R')).multiplyScalar(0.5), slant = (18 * Math.PI) / 180
  const fore = SIDES.reduce((sum, s) => sum.add(pose.hand(s)).sub(pose.elbow(s)), v(0, 0, 0)).setX(0).normalize()
  const palm = fore.cross(X).multiplyScalar(under ? 1 : -1), before = pose.copy()
  for (const s of SIDES) {
    pose.grab(s, middle.clone().add(v(out(s) * 0.19, 0, 0)).addScaledVector(palm, -0.0203), pose.elbow(s).sub(pose.shoulder(s)).lerp(v(0, 0, -1), 0.02))
    twist(pose, s, before, X, X.clone().multiplyScalar(Math.cos(slant)).addScaledVector(palm, out(s) * Math.sin(slant)))
  }
  return stands(middle, X, palm)
}

export const MADE = {
  /** The hinge of the barbell lift, with a bell in front of each thigh. */
  'dumbbell-romanian-deadlift': { name: 'Dumbbell Romanian deadlift', make(read) {
    const clip = read('barbell-romanian-deadlift'), hinge = new Movement(clip)
    return film(clip, 114, (w) => {
      const pose = between(hinge, w * (hinge.poses.length >> 1))
      for (const s of SIDES) pose.hang(s, out(s) * 0.2, pose.hand(s).z + mix(0.05, 0.075, w))
      return { pose }
    }, { prop: 'bob-dumbbell', propJoints: GRIPS })
  }, muscles: [['barbell-romanian-deadlift', 'Hamstrings', 1], ['barbell-romanian-deadlift', 'Glutes', 0.9]] },

  /** Palms down on the slanted grips. */
  'reverse-ez-bar-curl': { name: 'Reverse EZ-bar curl', make(read) {
    const clip = read('reverse-grip-barbell-curl'), curl = new Movement(clip)
    return film(clip, 96, (w) => {
      const pose = between(curl, w * (curl.poses.length >> 1))
      return { rigid: [holdEz(pose, false)], pose }
    }, { rigid: ['bob-ez_bar'] })
  }, muscles: [['reverse-grip-barbell-curl', 'Forearms', 1], ['reverse-grip-barbell-curl', 'Biceps', 0.7]] },

  /** The same steps with nothing to hold: the hands meet in front of the chest. */
  'curtsy-lunge': { name: 'Curtsy lunge', make(read) {
    const clip = read('dumbbell-goblet-alternating-curtsy-lunge'), lunge = new Movement(clip)
    for (const pose of lunge.poses) {
      const middle = pose.hand('L').add(pose.hand('R')).multiplyScalar(0.5)
      for (const s of SIDES) pose.grab(s, middle.clone().add(v(out(s) * 0.036, -0.02, 0.01)), v(out(s) * 0.7, -1, -0.2))
    }
    return keep(clip, lunge, { prop: undefined, propJoints: undefined })
  }, muscles: [['dumbbell-goblet-alternating-curtsy-lunge', 'Glutes', 1], ['dumbbell-goblet-alternating-curtsy-lunge', 'Quads', 0.85]] },

  /** Feet at the width of the hips and the bell between them, not a sumo stance. */
  'kettlebell-deadlift': { name: 'Kettlebell deadlift', make(read) {
    const clip = read('barbell-deadlift'), lift = new Movement(clip), feet = lift.at(0)
    return film(clip, 108, (w) => {
      const pose = between(lift, w * (lift.poses.length >> 1))
      pose.move([...UPPER, ...LEGS], shift(v(0, mix(0.03, 0, w), 0)))
      stand(pose, feet, { L: v(-0.12, 0, 1), R: v(0.12, 0, 1) })
      for (const s of SIDES) {
        const from = pose.copy()
        pose.hang(s, out(s) * 0.044, mix(0.085, 0.175, smooth(Math.min(1, 1.6 * w))))
        twist(pose, s, from, X, X)
      }
      return { pose, bar: [pose.hand('L').add(pose.hand('R')).multiplyScalar(0.5)] }
    }, { prop: 'bob-kettlebell' })
  }, muscles: [['barbell-deadlift', 'Glutes', 1], ['barbell-deadlift', 'Hamstrings', 0.9]] },

  /** Chest down on a high incline, legs long behind, upper arms hanging. */
  'spider-curl': { name: 'Spider curl', make(read) {
    const clip = read('spider-curl'), curl = new Movement(clip)
    return film(clip, 96, (w) => {
      const pose = between(curl, w * (curl.poses.length >> 1))
      for (const s of SIDES) {
        const ankle = v(out(s) * 0.17, 0.165, -0.895)
        pose.step(s, ankle, v(out(s) * 0.2, -1, 0.4)).plant(s, ankle, 50)
      }
      return { rigid: [holdEz(pose, true)], pose }
    }, { rigid: ['bob-ez_bar'], pieces: [piece('bob-prone')], shadows: [[0, -0.35, 0.2, 0.1], [0, 0.42, 0.24, 0.12], [-0.17, -0.8, 0.14, 0.1], [0.17, -0.8, 0.14, 0.1]] })
  }, muscles: [['spider-curl', 'Biceps', 1]] },

  /** Heels sink below the edge of a step, with a dumbbell in each hand. */
  'dumbbell-standing-calf-raise': { name: 'Dumbbell standing calf raise', make(read) {
    const clip = read('kettlebell-calf-raise')
    return keep(clip, new Movement(clip), { prop: 'bob-dumbbell', propJoints: GRIPS, stationary: undefined, pieces: [piece('bob-step')] })
  }, muscles: [['kettlebell-calf-raise', 'Calves', 1]] },

  /** The first half of a kettlebell thruster is a double front squat. */
  'kettlebell-front-squat': { name: 'Double kettlebell front squat', make(read) {
    const clip = read('kettlebell-thruster'), from = new Movement(clip)
    const heights = from.poses.slice(0, from.poses.length >> 1).map((p) => p.waist().y), low = heights.indexOf(Math.min(...heights))
    return film(clip, 108, (w) => ({ pose: between(from, w * low) }), { prop: 'bob-kettlebell_rack', propJoints: clip.header.propJoints })
  }, muscles: [['kettlebell-thruster', 'Quads', 1], ['kettlebell-thruster', 'Glutes', 0.85]] },

  /** Kneeling legs of a hip flexor rock under the arm and trunk of a landmine press. */
  'half-kneeling-landmine-press': { name: 'Half-kneeling landmine press', make(read) {
    const clip = read('single-arm-landmine-press'), press = new Movement(clip), rock = read('half-kneeling-hip-flexor-rock')
    const kneel = new Movement(rock).at(0), back = -0.87, pivot = v(0, 0.075, 0.84), grip = 1.8
    kneel.move(Object.keys(kneel.joints), shift(v(0, 0, back)))
    return film(clip, 96, (w) => {
      const from = between(press, w * 24), pose = kneel.copy(), old = from.hand('L').sub(pivot)
      pose.joints.pelvis = kneel.joints.pelvis
      const by = shift(kneel.waist().sub(from.waist()))
      for (const n of ['chest', 'head', ...ARMS]) pose.joints[n] = from.joints[n].clone().premultiply(by)
      const way = pose.hand('L').sub(pivot).normalize()
      pose.grab('L', pivot.clone().addScaledVector(way, grip), v(-0.6, -1, mix(-0.2, 0.2, w)))
      twist(pose, 'L', from, old, way)
      return { pose, rigid: [stands(pivot, X.clone().addScaledVector(way, -way.x), way)] }
    }, { rigid: ['bob-landmine_bar'], pieces: [piece('bob-landmine_base', 0, 0, 0.84), piece(MAT, 0, 0, back)], shadows: [[0, back, 0.4, 0.16], [0, 0.84, 0.3, 0.2]] })
  }, muscles: [['single-arm-landmine-press', 'Front Delts', 1], ['single-arm-landmine-press', 'Chest', 0.9]] },

  /** One leg stays down while the other does the leg extension. */
  'single-leg-extension': { name: 'Single-leg extension', side: 'R', make(read) {
    const clip = read('machine-leg-extension'), from = new Movement(clip), rest = from.at(0), axis = v(0, 0.78, 0.239)
    const bend = (pose) => { const d = pose.ankle('R').sub(pose.knee('R')); return Math.atan2(d.z, -d.y) }
    return film(clip, 102, (w) => {
      const pose = between(from, w * (from.poses.length >> 1)), turned = bend(rest) - bend(pose), up = 0.17 * w
      for (const n of leg('L')) pose.joints[n] = rest.joints[n].clone()
      return { pose, rigid: [stands(axis, X, v(0, Math.cos(turned), Math.sin(turned))), stands(v(0, up, 0))],
        parts: [v(-0.63, 0.52 + up, -0.16), v(-0.63, 1.44, -0.16), v(-0.63, 1.425, -0.105), v(-0.63, 0.07, -0.105), v(-0.335, 0.78, 0.354), v(-0.335, 0.07, 0.3)] }
    }, { rigid: ['bob-legext_arm', 'bob-legext_lift'], pieces: [piece('bob-legext')], parts: [CABLE, CABLE, CABLE],
      shadows: [[0, -0.15, 0.4, 0.14], [-0.63, -0.15, 0.3, 0.14]] })
  }, muscles: [['machine-leg-extension', 'Quads', 1]] },

  /** A nordic curl's tall kneel, leaning back from the knees in one line. */
  'reverse-nordic': { name: 'Reverse Nordic', make(read) {
    const clip = read('nordic-hamstring-curl'), tall = new Movement(clip).at(0)
    const knee = tall.knee('L').add(tall.knee('R')).multiplyScalar(0.5)
    return film(clip, 120, (w) => ({ pose: tall.copy().move([...UPPER, 'thighL', 'thighR'], about(knee, X, -48 * w)) }),
      { pieces: [piece(MAT, 0, 0, -0.35)], shadows: [[0, -0.4, 0.4, 0.16]] })
  }, muscles: [['machine-leg-extension', 'Quads', 1]] },

  /** The hip thrust with a dumbbell in the crease of the hips. */
  'dumbbell-hip-thrust': { name: 'Hip thrust', make(read) {
    const clip = read('kettlebell-hip-thrust'), thrust = new Movement(clip)
    const held = read('dumbbell-heels-elevated-hip-thrust'), other = new Movement(held), middle = other.poses.length >> 1
    return film(clip, 102, (w) => {
      const pose = between(thrust, w * middle), from = between(other, w * middle)
      // The bell stays in the crease between belly and thighs, which opens on the way up.
      const bell = pose.hip('L').add(pose.hip('R')).multiplyScalar(0.5).add(v(0, mix(0.272, 0.182, w), mix(-0.012, 0.022, w)))
      pose.graft(ARMS, from, 'chest')
      for (const s of SIDES) pose.grab(s, bell.clone().add(v(out(s) * 0.205, -0.01, -0.015)), v(out(s) * 1, 0.05, -0.35))
      return { pose, rigid: [stands(bell)] }
    }, { rigid: ['bob-dumbbell_long'], pieces: [piece('bob-bench')] })
  }, muscles: [['kettlebell-hip-thrust', 'Glutes', 1], ['kettlebell-hip-thrust', 'Hamstrings', 0.7]] },

  /** Knees stay, hips and shoulders open together, straight arms follow the wheel. */
  'ab-wheel-rollout': { name: 'Ab-wheel rollout', make(read) {
    const clip = read('suspension-kneeling-rollout'), tall = new Movement(clip).at(0), radius = 0.095
    const middle = (p, n) => p[n]('L').add(p[n]('R')).multiplyScalar(0.5)
    const now = tall.shoulder('L').sub(tall.hip('L')), lean = (Math.atan2(now.z, now.y) * 180) / Math.PI
    return film(clip, 114, (w) => {
      const pose = tall.copy()
      pose.move([...UPPER, 'thighL', 'thighR'], about(middle(pose, 'knee'), X, mix(-14, 44, w)))
      pose.move(UPPER, about(middle(pose, 'hip'), X, mix(66, 77, w) - lean - mix(-14, 44, w)))
      pose.move(['head'], about(middle(pose, 'shoulder').add(v(0, 0.03, 0.06)), X, mix(-22, -30, w)))
      const from = middle(pose, 'shoulder'), drop = from.y - radius, reach = 0.6
      const axle = v(0, radius, from.z + Math.sqrt(Math.max(0.0004, reach * reach - drop * drop)))
      for (const s of SIDES) {
        pose.grab(s, axle.clone().add(v(out(s) * 0.12, 0, 0)), v(out(s) * 1, 0.25, 0))
        twist(pose, s, tall, X, X)
      }
      // It rolls as far as it travels.
      const rolled = axle.z / radius
      return { pose, rigid: [stands(axle, X, v(0, Math.cos(rolled), Math.sin(rolled)))] }
    }, { rigid: ['bob-wheel'], pieces: [piece(MAT, 0, 0, -0.71)], shadows: [[0, -0.4, 0.4, 0.16]] })
  }, muscles: [['suspension-kneeling-rollout', 'Core', 1], ['suspension-kneeling-rollout', 'Lats', 0.6]] },

  /** Straight arms open from the front to the sides. */
  'band-pull-apart': { name: 'Band pull-apart', make(read) {
    const clip = read('band-curl'), stand = new Movement(clip).at(0), over = new Movement(read('cable-bar-pushdown')).at(0)
    stand.graft(ARMS, over, 'chest')
    return film(clip, 96, (w) => {
      const pose = stand.copy(), open = (mix(-6, 80, w) * Math.PI) / 180
      for (const s of SIDES) {
        const way = v(out(s) * Math.sin(open), -0.04, Math.cos(open))
        pose.grab(s, pose.shoulder(s).addScaledVector(way, 0.585), v(out(s) * 1, -0.55, 0))
      }
      const [l, r] = SIDES.map((s) => pose.hand(s)), front = 0.085
      // The band wraps the chest once the hands are beside it.
      const near = SIDES.map((s) => v(out(s) * 0.11, l.y, Math.max(front, mix(l.z, r.z, 0.5))))
      const tail = SIDES.flatMap((s) => { const h = pose.hand(s); return [h, h.clone().addScaledVector(h.clone().sub(pose.elbow(s)).normalize(), 0.05).add(v(0, -0.07, 0))] })
      return { pose, parts: [l, near[0], near[0], near[1], near[1], r, ...tail] }
    }, { parts: [BAND, BAND, BAND, BAND, BAND] })
  }, muscles: [['band-high-face-pull', 'Rear Delts', 1], ['band-high-face-pull', 'Upper Back', 0.9]] },

  /** A dip on the assistance machine: the pad under the knees rises and sinks with the body. */
  'assisted-dip': { name: 'Assisted dip', make(read) {
    const clip = read('parallel-bar-dips'), dip = new Movement(clip), knees = new Movement(read('machine-assisted-pull-up')).at(0)
    const low = dip.poses.length >> 1, highest = 0.868
    return film(clip, 102, (w) => {
      const pose = between(dip, w * low)
      let height = 0
      for (const s of SIDES) {
        const hip = pose.hip(s), old = knees.knee(s), side = Math.hypot(old.x - hip.x, 0.3 - hip.z)
        const knee = v(old.x, hip.y - Math.sqrt(0.4274 ** 2 - side ** 2), 0.3)
        pose.graft(leg(s), knees, 'pelvis')
        pose.move(leg(s), shift(hip.clone().sub(pose.hip(s)))).swing(leg(s), hip, pose.knee(s), knee)
        const by = shift(pose.knee(s).sub(old))
        for (const n of [`shin${s}`, `foot${s}`]) pose.joints[n] = knees.joints[n].clone().premultiply(by)
        height = pose.knee(s).y
      }
      // The weights that help rise as far as the pad sinks.
      const up = highest - height, pad = height - 0.056
      return { pose, rigid: [stands(v(0, pad, 0)), stands(v(0, up, 0))],
        parts: [v(0, 0.69 + up, -0.76), v(0, 1.54, -0.775), v(0, 1.54, -0.665), v(0, pad - 0.14, -0.645)] }
    }, { rigid: ['bob-dipper_knee', 'bob-dipper_lift'], pieces: [piece('bob-dipper')], parts: [CABLE, CABLE], shadows: [[0, -0.6, 0.45, 0.16], [0, 0.4, 0.4, 0.1]] })
  }, muscles: [['parallel-bar-dips', 'Chest', 1], ['parallel-bar-dips', 'Triceps', 0.9]] },

  /** The standing chest press, pulling on a band from a post behind the back. */
  'band-chest-press': { name: 'Band chest press', make(read) {
    const clip = read('cable-chest-press'), press = new Movement(clip)
    return film(clip, 96, (w) => {
      const pose = between(press, w * (press.poses.length >> 1)), rigid = [], parts = []
      for (const s of SIDES) {
        const hand = pose.hand(s), anchor = v(out(s) * 0.035, 1.3, -0.69), way = anchor.clone().sub(hand), x = held(pose, s)
        rigid.push(stands(hand, x, way))
        parts.push(hand.clone().addScaledVector(way.addScaledVector(x, -way.dot(x)).normalize(), 0.12), anchor)
      }
      return { pose, rigid, parts }
    }, { rigid: ['bob-handle', 'bob-handle'], parts: [BAND, BAND], pieces: [piece('bob-anchor_low')], shadows: [...clip.header.shadows.filter(([, z]) => z > -0.3), [0, -0.75, 0.32, 0.16]] })
  }, muscles: [['cable-chest-press', 'Chest', 1]] },

  /** The seated row on the floor, with the band around the soles. */
  'seated-band-row': { name: 'Seated band row', make(read) {
    const clip = read('machine-seated-cable-row'), row = new Movement(clip)
    return film(clip, 96, (w) => {
      const pose = between(row, w * (row.poses.length >> 1))
      pose.move([...UPPER, ...LEGS], shift(v(0, -0.33, 0.35)))
      const soles = []
      for (const s of SIDES) {
        pose.step(s, v(out(s) * 0.12, 0.1, pose.hip(s).z + 0.83), Y)
        // Toes up, soles square to the pull.
        const ankle = pose.ankle(s)
        const foot = pose.at(`foot${s}`, v(out(s) * 0.15, 0.02, 0.1)).sub(ankle)
        pose.swing([`foot${s}`], ankle, ankle.clone().add(foot), ankle.clone().add(v(out(s) * 0.02, 1, 0.28)))
        soles.push(pose.at(`foot${s}`, v(out(s) * 0.15, -0.004, 0.02)))
      }
      const [l, r] = SIDES.map((s) => pose.hand(s))
      return { pose, parts: [l, soles[0], soles[0], soles[1], soles[1], r] }
    }, { parts: [BAND, BAND, BAND], pieces: [piece(MAT, 0, 0, -0.35)], shadows: [[0, -0.5, 0.35, 0.16], [0, 0.2, 0.25, 0.1]] })
  }, muscles: [['machine-seated-cable-row', 'Upper Back', 1], ['machine-seated-cable-row', 'Lats', 0.9]] },

  /** The rope pushdown with a band from a high anchor. */
  'band-triceps-pushdown': { name: 'Band triceps pushdown', make(read) {
    const clip = read('cable-rope-pushdown'), push = new Movement(clip), top = (s) => v(out(s) * 0.016, 2.09, -0.06)
    return film(clip, 90, (w) => {
      const pose = between(push, w * (push.poses.length >> 1))
      return { pose, parts: SIDES.flatMap((s) => [top(s), pose.hand(s), pose.hand(s), pose.hand(s).add(v(out(s) * 0.03, -0.08, -0.02))]) }
    }, { parts: [BAND, BAND, BAND, BAND], pieces: [piece('bob-anchor_high')], shadows: [...clip.header.shadows.filter(([, z]) => z < 0), [0, 0.42, 0.32, 0.16]] })
  }, muscles: [['cable-rope-pushdown', 'Triceps', 1]] },

  /** Facing the stack like a kickback, but only the knee bends. */
  'standing-cable-leg-curl': { name: 'Standing cable leg curl', side: 'L', make(read) {
    const clip = read('cable-kickback'), stand = new Movement(clip).at(0), pulley = v(0.004, 0.27, 0.62)
    stand.move(leg('L'), about(stand.hip('L'), X, 14))
    let shortest
    return film(clip, 96, (w) => {
      const pose = stand.copy(), knee = pose.knee('L')
      pose.move(['shinL', 'footL'], about(knee, X, 98 * w))
      const ankle = pose.ankle('L'), up = knee.clone().sub(ankle).normalize(), cuff = ankle.clone().addScaledVector(up, 0.045)
      const way = pulley.clone().sub(cuff)
      way.addScaledVector(up, -way.dot(up)).normalize()
      const ring = cuff.clone().addScaledVector(way, 0.09), length = ring.distanceTo(pulley)
      shortest ??= length
      const lift = length - shortest // The plates rise as far as the cable is pulled out.
      return { pose, rigid: [stands(cuff, up.clone().cross(way), up), stands(v(0, lift, 0))],
        parts: [ring, pulley, v(0, 0.76 + lift, 0.85), v(0, 1.79, 0.853), v(0, 1.79, 0.747), v(0, 0.27, 0.655)] }
    }, { rigid: ['bob-cuff', 'bob-lowpulley_lift'], pieces: [piece('bob-lowpulley')], parts: [CABLE, CABLE, CABLE],
      shadows: [...clip.header.shadows.filter(([, z]) => z < 0), [0, 0.85, 0.42, 0.16]] })
  }, muscles: [['lying-leg-curl', 'Hamstrings', 1]] },

  /** The farmer's walk under a locked-out dumbbell press. */
  'overhead-carry': { name: 'Overhead carry', make(read) {
    const clip = read('dumbbell-farmer-carry'), walk = new Movement(clip), press = read('standing-neutral-grip-dumbbell-overhead-press')
    const top = new Movement(press).at(0.5)
    walk.poses.forEach((pose) => pose.graft(ARMS, top, 'chest'))
    return keep(clip, walk, { prop: 'bob-dumbbell', rig: press.header.rig, rigHash: press.header.rigHash })
  }, muscles: [['standing-neutral-grip-dumbbell-overhead-press', 'Front Delts', 1], ['standing-neutral-grip-dumbbell-overhead-press', 'Side Delts', 0.9], ['dumbbell-farmer-carry', 'Core', 0.85]] },

  /** The farmer's walk with the dumbbells racked as in a front squat. */
  'front-rack-carry': { name: 'Front-rack carry', make(read) {
    const clip = read('dumbbell-farmer-carry'), walk = new Movement(clip), rack = new Movement(read('dumbbell-front-squat')).at(0)
    walk.poses.forEach((pose) => pose.graft(ARMS, rack, 'chest'))
    return keep(clip, walk, { prop: 'bob-dumbbell' })
  }, muscles: [['dumbbell-farmer-carry', 'Core', 1], ['band-row', 'Upper Back', 0.9]] },

  /** The bottom of a reverse lunge, going up and down on feet that stay where they are. */
  'dumbbell-split-squat': { name: 'Dumbbell split squat', side: 'R', make(read) {
    const clip = read('dumbbell-reverse-lunge'), lunge = new Movement(clip), low = lunge.at(0.25)
    const front = v(0, 0.1, 1), back = v(0, -0.35, 1)
    return film(clip, 102, (w) => {
      const pose = low.copy().move([...UPPER, ...LEGS], shift(v(0, mix(0.34, 0, w), mix(0.03, 0, w))))
      return { pose: stand(pose, low, { L: back, R: front }) }
    }, { prop: 'bob-dumbbell', propJoints: clip.header.propJoints })
  }, muscles: [['dumbbell-reverse-lunge', 'Quads', 1], ['dumbbell-reverse-lunge', 'Glutes', 0.9]] },

  /** The plank and rows of a man-maker, without its squat and press. */
  'renegade-row': { name: 'Renegade row', make(read) {
    const clip = read('man-maker'), from = new Movement(clip), plank = 55, left = 45.5, right = 64.5
    return film(clip, 168, (_, t) => ({ pose: between(from, t < 0.5 ? mix(plank, left, rep(2 * t)) : mix(plank, right, rep(2 * t - 1))) }),
      { prop: 'bob-dumbbell_hex', propJoints: clip.header.propJoints })
  }, muscles: [['man-maker', 'Upper Back', 1], ['man-maker', 'Lats', 0.9]] },

  /** The overhead press, started by a short dip and drive of the legs. */
  'barbell-push-press': { name: 'Barbell push press', make(read) {
    const clip = read('barbell-overhead-press'), press = new Movement(clip), top = press.poses.length >> 1
    const ramp = (t, a, b) => smooth(Math.min(1, Math.max(0, (t - a) / (b - a))))
    return film(clip, 108, (_, t) => {
      const was = between(press, top * (ramp(t, 0.24, 0.46) - ramp(t, 0.58, 0.94))), pose = was.copy()
      const dip = ramp(t, 0.05, 0.2) - ramp(t, 0.21, 0.32)
      pose.move([...UPPER, ...LEGS], shift(v(0, -0.1 * dip, -0.02 * dip)))
      stand(pose, was, { L: v(-0.25, 0, 1), R: v(0.25, 0, 1) })
      return { pose, bar: [pose.hand('L').add(pose.hand('R')).multiplyScalar(0.5)] }
    }, { prop: 'bob-barbell' })
  }, muscles: [['barbell-overhead-press', 'Front Delts', 1]] },

  /** The barbell RDL, with the hands following the slanted rails of the Smith machine. */
  'smith-machine-romanian-deadlift': { name: 'Smith machine RDL', make(read) {
    const clip = read('barbell-romanian-deadlift'), hinge = new Movement(clip), rest = v(0, 1.0758, 0.2238)
    const feet = hinge.at(0).move(leg('L').concat(leg('R')), shift(v(0, 0, 0.2)))
    return film(clip, 108, (w) => {
      const pose = between(hinge, w * (hinge.poses.length >> 1)), y = pose.hand('L').y - 1.0758
      // The bar runs on slanted rails.
      const bar = rest.clone().add(v(0, y, 0.0363 - 0.1228 * (y + 0.2972)))
      pose.move([...UPPER, ...LEGS], shift(v(0, 0, mix(0.19, 0.24, w))))
      stand(pose, feet, { L: v(-0.12, 0, 1), R: v(0.12, 0, 1) })
      for (const s of SIDES) {
        const from = pose.copy(), hand = pose.hand(s)
        pose.grab(s, v(hand.x, bar.y, bar.z), v(out(s) * 1, 0, -0.4))
        twist(pose, s, from, X, X)
      }
      return { pose, rigid: [stands(bar)] }
    }, { rigid: ['bob-smith_bar'], pieces: [piece('bob-smith')] })
  }, muscles: [['barbell-romanian-deadlift', 'Hamstrings', 1], ['barbell-romanian-deadlift', 'Glutes', 0.9]] },
}

/** Keeps both feet where they are in the pose `feet`. `poles` gives the way each knee points. */
function stand(pose, feet, poles) {
  for (const s of SIDES) {
    pose.step(s, feet.ankle(s), poles[s])
    pose.joints[`foot${s}`] = feet.joints[`foot${s}`].clone()
  }
  return pose
}

/** The same clip with changed poses. */
function keep(clip, movement, header = {}) {
  const pose = Float32Array.from(movement.poses.flatMap(({ joints }) => Object.values(joints).flatMap((m) => {
    const e = m.elements
    return [0, 1, 2].flatMap((r) => [e[r], e[4 + r], e[8 + r], e[12 + r]])
  })))
  return { header: { ...clip.header, ...header }, arrays: { ...clip.arrays, pose } }
}

/** A pose between two keys. They lie close together, so a plain mix is enough. */
function between(movement, key) {
  const a = Math.min(Math.floor(key), movement.poses.length - 2), pose = movement.poses[a].copy(), next = movement.poses[a + 1]
  for (const [n, m] of Object.entries(pose.joints)) m.elements.forEach((e, i) => { m.elements[i] = mix(e, next.joints[n].elements[i], key - a) })
  return pose
}
function partAt(movement, key, i) {
  const a = Math.min(Math.floor(key), movement.poses.length - 2), from = movement.part(a, i), to = movement.part(a + 1, i)
  return from.map((p, k) => p.lerp(to[k], key - a))
}

/**
 * Builds one of the lifts above. `rig` gives { indices, weld, spans, bones, bind, joints } of its body.
 * Muscles may come from several movements; the triangles are the same in all of them.
 */
export function makeLift(id, read, rigOf) {
  const plan = MADE[id], clip = plan.make(read), rig = rigOf(clip.header.rig)
  const taken = new Set(), groups = []
  for (const [from, name] of plan.muscles) {
    const source = read(from), at = read.catalog(from).muscles.findIndex((m) => m.name === name)
    if (at < 0) throw new Error(`${from} has no ${name}`)
    const start = source.header.counts.slice(1, at + 1).reduce((n, c) => n + c / 3, 0)
    const faces = Array.from(source.arrays.faces.subarray(start, start + source.header.counts[at + 1] / 3))
      .filter((face) => !taken.has(face) && (!plan.side || rig.side(face) === plan.side))
    faces.forEach((face) => taken.add(face))
    groups.push(faces)
  }
  const total = rig.indices
  clip.header.counts = [total - 3 * taken.size, ...groups.map((g) => 3 * g.length)]
  clip.arrays.faces = Uint16Array.from(groups.flat())
  return { ...clip, entry: { name: plan.name, frames: clip.arrays.depth.length, muscles: plan.muscles.map(([, name, share]) => ({ name, share })) } }
}
