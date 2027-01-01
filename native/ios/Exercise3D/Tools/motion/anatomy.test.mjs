import test from 'node:test'
import assert from 'node:assert/strict'
import { Matrix4, Quaternion } from 'three'
import { JOINTS, Pose, about, v, X, Y, Z } from '../poser.mjs'
import { angles, hinge } from './anatomy.mjs'
import { contacts, surface } from './contact.mjs'
import { ease } from './timing.mjs'
import { gripRig } from '../body/handles.mjs'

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
