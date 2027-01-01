// The neck range is always relative to the chest, even when the athlete
// lies on a bench. Only upright presses have a world-space gaze target.
import { Y, Z } from '../poser.mjs'
import { Quaternion } from 'three'
import { turn } from '../page/skinner.js'
import { cervical, pressFamily } from '../body/cervical.mjs'
import { degrees } from './rotation.mjs'

export const neckLimits = {
  flexion: 45,
  extension: 45,
  side: 45,
  turn: 80,
  jump: 6,
  press: { gaze: 4, lateral: 2, axial: 2, standing: 7, seated: 17, step: 2, segment: 8 },
}
export function neckTurns(joints) {
  const state = {}
  let parent = turn(joints.chest)
  for (const name of [...cervical, 'head']) {
    if (!joints[name]) continue
    const world = turn(joints[name])
    state[name] = world
    state[name + 'Local'] = parent.clone().invert().multiply(world)
    parent = world
  }
  state.neck = turn(joints.chest).invert().multiply(state.head)
  state.chest = turn(joints.chest)
  return state
}
function components(q) {
  const up = Y.clone().applyQuaternion(q)
  const forward = Z.clone().applyQuaternion(q).applyQuaternion(new Quaternion().setFromUnitVectors(up, Y))
  return [
    Math.atan2(up.z, up.y) * degrees,
    Math.asin(Math.max(-1, Math.min(1, up.x))) * degrees,
    Math.atan2(forward.x, forward.z) * degrees,
  ]
}
export function checkNeck(id, prev, curr, hit) {
  const press = pressFamily.has(id),
    limits = neckLimits.press,
    values = {}
  function check(name, value, low, high) {
    if (!Number.isFinite(value)) throw Error('Nonfinite cervical measurement ' + name)
    values[name] = value
    if (value < low || value > high) hit('cervical/' + name, Math.max(value - high, low - value))
  }
  const symmetric = (name, value, limit) => check(name, value, -limit, limit)
  for (const [key, q] of Object.entries(curr)) {
    if (key !== 'chest') check(key + 'Step', q.angleTo(prev[key]) * degrees, 0, press ? limits.step : neckLimits.jump)
    const [flex, side, turn] = components(q)
    if (key === 'neck' || key.endsWith('Local')) {
      const local = key !== 'neck'
      const bound = local ? limits.segment : id === 'dumbbell-seated-overhead-press' ? limits.seated : limits.standing
      check(key + 'Pitch', flex, press ? -bound : -neckLimits.extension, press ? bound : neckLimits.flexion)
      symmetric(key + 'Bend', side, press ? limits.lateral : neckLimits.side)
      symmetric(key + 'Rotation', turn, press ? limits.axial : neckLimits.turn)
    } else if (press) {
      if (key === 'head') symmetric('gazePitch', flex, limits.gaze)
      symmetric(key + 'Bend', side, limits.lateral)
      symmetric(key + 'Rotation', turn, limits.axial)
    }
  }
  return values
}
