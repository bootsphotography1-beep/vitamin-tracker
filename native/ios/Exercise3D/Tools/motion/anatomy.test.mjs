import test from 'node:test'
import assert from 'node:assert/strict'
import { Matrix4, Quaternion } from 'three'
import { JOINTS, Pose, about, v, X, Y, Z } from '../poser.mjs'
import { angles, hinge } from './anatomy.mjs'
import { contacts, surface } from './contact.mjs'
import { ease } from './timing.mjs'
import { gripRig } from '../body/handles.mjs'
import { split, shortest, compare, degrees } from './rotation.mjs'
import { stablePoles } from './orient.mjs'
import { girdle, helpers } from '../body/girdle.mjs'
import { turn } from '../page/skinner.js'
import { followLoad } from './constrain.mjs'
import { meshDepth } from './mesh.mjs'
import { cervical, pressChain } from '../body/cervical.mjs'
import { checkNeck, neckTurns } from './cervical.mjs'

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, a + ' vs ' + b)
function standing() {
  const p = new Pose(Object.fromEntries(JOINTS.map((n) => [n, new Matrix4()])))
  for (const s of ['L', 'R']) p.joints['grip' + s].setPosition(s === 'L' ? -0.41 : 0.41, 0.85, 0)
  return p
}

test('time inverts the specified cubic Bezier, including its flat endpoints', () => {
  for (const u of [0, 0.1, 0.25, 0.5, 0.65, 0.8, 1]) {
    const t = 3 * 0.65 * u * (1 - u) ** 2 + 3 * 0.35 * u * u * (1 - u) + u ** 3
    near(ease(t), 3 * u * u * (1 - u) + u ** 3)
  }
})
test('distinguish bending and hyperextension with the same chord length', () => {
  const down = Y.clone().negate()
  near(hinge(down, Z, Z), 90)
  near(hinge(down, down.clone().applyAxisAngle(X, Math.PI / 6), Z), -30)
})
test('hip hinge is independent of the camera, neck and torso tilt', () => {
  const p = standing(),
    before = angles(p)
  p.move(JOINTS, about(v(0.5, 1, 0), X, 85)).move(JOINTS, about(v(), Y, 120))
  const after = angles(p)
  for (const k of Object.keys(before)) near(before[k], after[k])
  p.move(['head'], about(p.at('chest', p.rest.neck()), X.clone().transformDirection(p.joints.chest), 50))
  assert.ok(Math.abs(angles(p).neckFlex) > 45)
})
test('twisting the humerus changes rotation without changing elevation', () => {
  const p = standing(),
    before = angles(p)
  p.move(['upperR'], about(p.shoulder('R'), p.elbow('R').sub(p.shoulder('R')), 101))
  near(angles(p).shoulderR, before.shoulderR)
  near(angles(p).rotationR - before.rotationR, 101)
})
test('crossing a shin with a moving triangle is detected in gear space', () => {
  const p = standing(),
    t = surface([-0.5, 0, -0.5, 0.5, 0, -0.5, 0, 0, 0.5], [0, 1, 2])
  const hits = []
  const frame = { machines: [{ position: v(0, 0.3, 0), turn: new Quaternion() }] }
  contacts(
    p,
    { pieces: [], parts: [], rigid: ['plate'] },
    frame,
    () => t,
    (key) => hits.push(key),
  )
  assert.ok(hits.includes('gear/plate/shinL'))
  assert.ok(hits.includes('gear/plate/shinR'))
})
test('an open hand cannot put its fingers through a bench', () => {
  const p = standing(),
    hits = []
  const bench = surface([0.3, 0.93, -0.1, 0.52, 0.93, -0.1, 0.41, 0.93, 0.1], [0, 1, 2])
  contacts(
    p,
    { rig: 'body-palm-male', stationary: 'bench', pieces: [], parts: [] },
    { machines: [] },
    () => bench,
    (key) => hits.push(key),
  )
  assert.ok(hits.includes('gear/bench/handR'))
  assert.ok(!hits.includes('gear/bench/handL'))
})
test('adjacent bones may meet, but a hand cannot pass through the torso', () => {
  const p = standing(),
    hits = []
  p.joints.gripR.setPosition(0, 1.24, 0)
  contacts(p, { pieces: [], parts: [] }, { machines: [] }, null, (key) => hits.push(key))
  assert.ok(hits.includes('self/trunk/handR'))
  assert.ok(!hits.includes('self/armL/foreL'))
})
test('the wider grip preserves the original body and palm variants', () => {
  assert.equal(gripRig('lat-pulldown', 'body-grip-female'), 'body-grip-wide-female')
  assert.equal(gripRig('push-up', 'body-palm-male'), 'body-palm-male')
  assert.equal(gripRig('barbell-squat', 'body-grip-male'), 'body-grip-male')
})

test('opposite quaternion signs take the same short arc across the seam', () => {
  const a = new Quaternion().setFromAxisAngle(Y, 179 / degrees)
  const b = new Quaternion().setFromAxisAngle(Y, -179 / degrees)
  near(shortest(a, b, 0.5).angleTo(a) * degrees, 1)
  near(shortest(a, new Quaternion(-a.x, -a.y, -a.z, -a.w), 0.5).angleTo(a), 0)
})

test('swing and twist remain distinct even when the axis is nearly inverted', () => {
  const swing = new Quaternion().setFromAxisAngle(Z, 179.9 / degrees)
  const q = swing.clone().multiply(new Quaternion().setFromAxisAngle(Y, -107 / degrees))
  const result = split(q, Y)
  near(result.angle, -107)
  near(swing.angleTo(result.swing), 0)
  near(split(new Quaternion().setFromAxisAngle(X, Math.PI), Y, 42).angle, 42)
})

test('a straight sample borrows a stable pole across the loop seam', () => {
  const hints = stablePoles(
    [0, -0.001, 0.02, 0.03, 0.04, 0.02],
    () => v(),
    (x) => v(x, 0.5, 0),
    () => Y.clone(),
  )
  for (const hint of hints) near(hint.dot(X), 1)
})

test('a jump, excess roll and a sudden twist step each fail independently', () => {
  const flags = []
  const sample = (angle, twist) => ({
    q: { shoulderR: new Quaternion().setFromAxisAngle(X, angle / degrees) },
    twists: { hipL: twist },
    forearms: { L: 0, R: 0 },
  })
  compare(sample(0, 39), sample(12, 46), (key) => flags.push(key))
  assert.deepEqual(flags, ['jump/shoulderR', 'twist/hipL', 'rollStep/hipL'])
})

test('two legal roll bones can still exceed the forearm excursion', () => {
  const frame = { q: {}, twists: {}, forearms: { L: -166, R: 165 } }
  const flags = []
  compare(frame, frame, (key, by) => flags.push([key, by]))
  assert.deepEqual(flags, [['twist/forearmL', 1]])
})

test('the scapula takes a third of the elevation above 90 degrees and the clavicle follows the shrug', () => {
  for (const s of ['L', 'R']) {
    const p = standing()
    const sh = p.shoulder(s)
    const sign = s === 'L' ? -1 : 1
    const initial = p.elbow(s).sub(sh).normalize()
    const blade = []
    for (const lift of [90, 165]) {
      const goal = v(0, -1, 0).applyAxisAngle(Z, (sign * lift) / degrees)
      const q = new Quaternion().setFromUnitVectors(initial, goal)
      p.joints['upper' + s] = new Matrix4().makeRotationFromQuaternion(q).setPosition(
        sh.clone().add(v(0, 0.035, 0)).sub(sh.clone().applyQuaternion(q)),
      )
      const matrices = girdle((n) => p.joints[n], 'male')
      const get = (n) => matrices[helpers.indexOf(n + s)]
      blade.push(turn(get('scapula')))
      assert.ok(sh.clone().applyMatrix4(get('clavicle')).y > sh.y + 0.025)
      for (const n of ['deltoid', 'scapula', 'humerus']) near(sh.clone().applyMatrix4(get(n)).distanceTo(p.shoulder(s)), 0)
    }
    near(blade[1].angleTo(blade[0]) * degrees, 25)
  }
})

test('a press clears the face, finishes with a shrug and carries the bar without sliding either foot', () => {
  const poses = [0.22, 0.61].map((height) => {
    const p = standing()
    const start = p.shoulder('R').y
    const bar = [0, start + height, 0]
    for (const s of ['L', 'R']) p.joints['grip' + s].setPosition(0.28 * (s === 'L' ? -1 : 1), bar[1], 0)
    followLoad('barbell-overhead-press', p, bar, height / 0.61, 0)
    for (const s of ['L', 'R']) {
      near(p.hand(s).y, bar[1])
      near(p.hand(s).z, bar[2])
      near(p.ankle(s).distanceTo(p.rest.ankle(s)), 0)
    }
    return p
  })
  const neck = poses[0].rest.neck()
  assert.ok(poses[0].at('head', neck).z < neck.z)
  assert.ok(poses[1].at('head', neck).z > neck.z)
  assert.ok(poses[1].shoulder('R').y > poses[0].shoulder('R').y + 0.008)
})

test('a local inward dent fails on either joint, preserving sculpted creases and convex caps', () => {
  const sk = { points: [0, 0, -0.014, 0.03, 0, 0, -0.03, 0, 0], normals: [0, 0, 1] }
  const ring = [{ at: 0, ring: [3, 6], base: 0 }]
  const patches = { shoulderL: ring, elbowR: ring, shoulderR: [{ ...ring[0], base: 6 }] }
  const hits = []
  meshDepth(sk, patches, (key) => hits.push(key))
  assert.deepEqual(hits, ['mesh/shoulderL', 'mesh/elbowR'])
  sk.points[2] *= -1
  meshDepth(sk, patches, assert.fail)
})

test('each press link rotates around the end of its parent and the skull stays level', () => {
  const p = standing()
  const neck = p.rest.neck()
  for (const [pitch, height] of [[-5, 0.22], [2, 0.61], [-18, 0.27]]) {
    const chest = about(p.waist(), X, pitch)
    const frames = pressChain(chest, p.rest, height, pitch !== -18)
    let parent = chest
    for (const [i, child] of frames.entries()) {
      const pivot = neck.clone().addScaledVector(Y, [-0.12, -0.055, 0.004, 0.064][i])
      near(pivot.clone().applyMatrix4(parent).distanceTo(pivot.clone().applyMatrix4(child)), 0)
      parent = child
    }
    const joints = Object.fromEntries([...cervical, 'head'].map((name, i) => [name, frames[i]]))
    const q = neckTurns({ chest, ...joints })
    checkNeck(pitch === -18 ? 'dumbbell-seated-overhead-press' : 'barbell-overhead-press', q, q, assert.fail)
    assert.ok(q.head.angleTo(new Quaternion()) * degrees < 3)
    assert.ok(q.lowerCervicalLocal.angleTo(new Quaternion()) > 0)
    assert.ok(q.upperCervicalLocal.angleTo(new Quaternion()) > 0)
  }
})

test('neck limits reject extension, flexion, side bend, axial roll and a sudden turn independently', () => {
  const { joints } = standing()
  const rest = neckTurns(joints)
  for (const [axis, by, key] of [[X, -46, 'Pitch'], [X, 46, 'Pitch'], [Z, 46, 'Bend'], [Y, 81, 'Rotation']]) {
    const sample = neckTurns({ ...joints, head: about(v(), axis, by) })
    const flags = []
    checkNeck('barbell-squat', sample, sample, (key) => flags.push(key))
    assert.ok(flags.includes('cervical/neck' + key))
    assert.ok(flags.includes('cervical/headLocal' + key))
  }
  const tilted = neckTurns({ ...joints, head: about(v(), X, 7) })
  const flags = []
  checkNeck('barbell-squat', tilted, rest, (key) => flags.push(key))
  assert.ok(flags.includes('cervical/headStep') && flags.includes('cervical/neckStep'))
})

test('a rotating torso cannot hide a press neck twist and opposing strain does not cancel', () => {
  const p = standing()
  p.move(['chest', 'head'], about(p.waist(), Y, 5))
  const q = neckTurns(p.joints)
  const flags = []
  checkNeck('arnold-press', q, q, (key) => flags.push(key))
  assert.ok(flags.includes('cervical/chestRotation') && flags.includes('cervical/headRotation'))
  const sk = { points: [0, 0, 0, 0.012, 0, 0, -0.008, 0, 0], normals: [0, 0, 1] }
  const patch = [{ at: 0, ring: [3, 6], base: 0, lengths: [[3, 0.01], [6, 0.01]] }]
  const metrics = meshDepth(sk, { nape: patch, trapezius: patch }, (key) => flags.push(key), true)
  near(metrics.strainnape, 20)
  assert.ok(flags.includes('mesh/strainnape') && flags.includes('mesh/straintrapezius'))
})
