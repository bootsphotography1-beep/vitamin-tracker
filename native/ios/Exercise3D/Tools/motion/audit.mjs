// node motion/audit.mjs <packed loop lifts> <packed tutorials> <report.json>
import fs from 'node:fs'
import { open, Skinner, turn } from '../page/skinner.js'
import { helpers } from '../body/girdle.mjs'
import { pressFamily } from '../body/cervical.mjs'
import { Pose, bodyOf } from '../poser.mjs'
import { angles } from './anatomy.mjs'
import { contacts, surface } from './contact.mjs'
import { handle } from '../body/handles.mjs'
import { probes, meshLimit, meshDepth } from './mesh.mjs'
import { neckTurns, neckLimits, checkNeck } from './cervical.mjs'
import { chains, rotations, compare, forearmLimit, twistLimits, stepLimit, rollStepLimit, degrees } from './rotation.mjs'

const [, , loops, tutorials, report] = process.argv
const icons = JSON.parse(fs.readFileSync(new URL('../icons.json', import.meta.url)))
const results = []
globalThis.fetch = async (url) => ({ ok: true, arrayBuffer: async () => Uint8Array.from(fs.readFileSync(url)).buffer })
const limits = {
  spineFlex: [-30, 90],
  spineTurn: [-30, 30],
  spineSide: [-30, 30],
  neckFlex: [-45, 45],
  neckTurn: [-80, 80],
  neckSide: [-45, 45],
  hip: [-30, 125],
  hipOut: [-25, 45],
  knee: [0, 140],
  ankle: [-50, 40],
  shoulder: [0, 180],
  flexion: [0, 180],
  abduction: [0, 180],
  extension: [0, 60],
  rotation: [-90, 90],
  elbow: [0, 145],
  wrist: [-70, 80],
  deviation: [-35, 20],
}
for (const [dir, kind] of [
  [loops, 'loop'],
  [tutorials, 'tutorial'],
]) {
  const sites = new Map(),
    gear = new Map(),
    rigs = new Map()
  const plan =
    kind === 'loop'
      ? Object.entries(icons).map(([id, { lift, prop }]) => [id, prop ? lift + '+' + prop : lift, 'male'])
      : JSON.parse(fs.readFileSync(dir + '/catalog.json')).flatMap(({ id }) => ['male', 'female'].map((sex) => [id, id, sex]))
  for (const [id, lift, sex] of plan) {
    const clip = await open(dir + '/clips/' + lift + '-' + sex + '.bin'),
      h = clip.header
    if (!rigs.has(h.rig)) rigs.set(h.rig, await open(dir + '/rigs/' + h.rig + '.bin'))
    const sk = new Skinner(clip, rigs.get(h.rig))
    let clearance = Infinity
    // Fully hand-weighted vertices are rigid in handle space for the entire rep.
    const hasGear = h.prop || h.stationary || h.parts.length || h.pieces.length || h.rigid.length
    if (hasGear && !h.rig.includes('-palm-')) {
      for (let i = 0; i < sk.bones.length; i++) {
        if (!sk.names[sk.bones[i]].startsWith('grip') || sk.bind[4 * i + 3] < 0.99999) continue
        const radius = 1000 * Math.hypot(sk.bind[4 * i + 1], sk.bind[4 * i + 2])
        clearance = Math.min(clearance, radius - handle(lift, h.rig))
      }
    }
    for (const name of [h.stationary, h.prop, ...h.rigid, ...h.pieces.map((p) => p.name), ...h.parts.map((p) => p[0])].filter(
      (x) => typeof x === 'string',
    )) {
      if (gear.has(name)) continue
      const g = await open(dir + '/gear/' + name + '.bin')
      gear.set(name, surface(g.array('positions', Float32Array), g.array('indices', Uint16Array)))
    }
    if (!sites.has(h.rig)) sites.set(h.rig, probes(sk, bodyOf(h)))
    const patches = sites.get(h.rig)
    let pose
    const skin = sk.skin.bind(sk)
    sk.skin = (joints) => {
      skin(joints)
      pose = new Pose(Object.fromEntries(sk.names.map((n, i) => [n, joints[i]])), bodyOf(h))
    }
    const flags = {},
      range = {}
    const skeleton = chains(bodyOf(h), h.rig.includes('-palm-'))
    // Older comparison packs predate the shoulder skinning joints.
    const tracks = helpers.filter((name) => sk.names.includes(name))
    function sampleRotations() {
      const state = rotations(pose, skeleton)
      for (const name of tracks) state.q[name] = turn(pose.joints[name])
      return state
    }
    sk.solve(sk.frames - 1)
    let previous = sampleRotations()
    let priorNeck = neckTurns(pose.joints)
    const trace = []
    let badFrames = 0
    for (let k = 0; k < sk.frames; k++) {
      const frame = sk.solve(k),
        values = angles(pose, h.rig.includes('-palm-')),
        seen = new Set()
      function hit(key, by) {
        const f = (flags[key] ??= { count: 0, worst: 0, at: k })
        if (!seen.has(key)) f.count++
        seen.add(key)
        if (by > f.worst) {
          f.worst = by
          f.at = k
        }
      }
      if (clearance < 0) hit('grip/handle', -clearance)
      Object.assign(values, meshDepth(sk, patches, hit, pressFamily.has(lift)))
      const neck = neckTurns(pose.joints)
      Object.assign(values, checkNeck(lift, priorNeck, neck, hit))
      priorNeck = neck
      const current = sampleRotations()
      compare(previous, current, hit)
      if (process.env.TRACE && kind === 'loop') {
        const row = { ...current.twists }
        for (const [n, q] of Object.entries(current.q)) row['step' + n] = q.angleTo(previous.q[n]) * degrees
        trace.push(row)
      }
      previous = current
      for (const [n, x] of Object.entries(current.twists)) values['twist' + n] = x
      for (const [s, x] of Object.entries(current.forearms)) values['twistforearm' + s] = x
      for (const [key, value] of Object.entries(values)) {
        if (!Number.isFinite(value)) throw Error(lift + ' ' + key + ' ' + k)
        const r = (range[key] ??= [value, value])
        r[0] = Math.min(r[0], value)
        r[1] = Math.max(r[1], value)
        const rule = limits[key.replace(/[LR]$/, '')]
        if (rule && (value < rule[0] || value > rule[1])) hit(key, Math.max(rule[0] - value, value - rule[1]))
      }
      contacts(pose, h, frame, (n) => gear.get(n), hit)
      if (seen.size) badFrames++
    }
    if (trace.length) fs.writeFileSync(process.env.TRACE + '/' + id + '.json', JSON.stringify(trace))
    const form = []
    for (const s of ['L', 'R']) {
      const [straight, bent] = range['elbow' + s],
        [stand, depth] = range['knee' + s]
      if (
        ['barbell-overhead-press', 'barbell-push-press', 'dumbbell-seated-overhead-press', 'arnold-press'].includes(lift) &&
        (straight > 15 || range['shoulder' + s][1] < 150)
      )
        form.push('lockout' + s)
      if (['barbell-squat', 'front-squat'].includes(lift) && (depth < 100 || stand > 18)) form.push('depth' + s)
      if (lift === 'barbell-bench-press' && (straight > 15 || bent < 90)) form.push('bench' + s)
      if (lift === 'bench-dips' && (straight > 20 || bent < 65)) form.push('dip' + s)
      if (lift === 'lat-pulldown' && (straight > 35 || bent < 110)) form.push('pulldown' + s)
      if (lift === 'machine-leg-press' && (depth < 80 || depth > 115 || stand > 25)) form.push('sled' + s)
      if (lift === 'calf-press' && (depth > 25 || range['ankle' + s][1] - range['ankle' + s][0] < 30)) form.push('calf' + s)
      if (lift === 'barbell-deadlift' && (range['hip' + s][1] < 80 || bent > 20 || stand > 15)) form.push('hinge' + s)
      if (lift === 'dumbbell-curl' && (straight > 20 || bent < 115)) form.push('curl' + s)
      if (lift === 'barbell-bent-over-row' && (straight > 25 || bent < 80)) form.push('row' + s)
    }
    if (/lunge|split-squat/.test(lift) && Math.max(range.kneeL[1], range.kneeR[1]) < 80) form.push('lunge')
    for (const theme of kind === 'loop' ? ['dark', 'light'] : [sex])
      results.push({ kind, id, lift, theme, frames: sk.frames, badFrames, form, flags, range, clearance })
  }
}
if (results.filter((r) => r.kind === 'loop').length !== 306 || results.length !== 322) throw Error('incomplete catalogue')
const failed = results.filter((x) => x.badFrames || x.form.length)
const summary = ['loop', 'tutorial'].map((kind) => {
  const all = results.filter((r) => r.kind === kind),
    bad = failed.filter((r) => r.kind === kind)
  return {
    kind,
    clips: all.length,
    failed: bad.length,
    frames: all.reduce((n, r) => n + r.frames, 0),
    badFrames: bad.reduce((n, r) => n + r.badFrames, 0),
    forms: bad.filter((r) => r.form.length).length,
    ...Object.fromEntries(
      ['joint', 'self', 'gear', 'grip', 'jump', 'twist', 'rollStep', 'mesh', 'cervical'].map((c) => [
        c,
        bad.filter((r) => Object.keys(r.flags).some((k) => (k.includes('/') ? k.split('/')[0] : 'joint') === c)).length,
      ]),
    ),
  }
})
console.log(summary)
fs.writeFileSync(
  report,
  JSON.stringify(
    { summary, limits, twistLimits, forearmLimit, stepLimit, rollStepLimit, meshLimit, neckLimits, results },
    (k, v) => (typeof v === 'number' ? +v.toFixed(4) : v),
    2,
  ),
)
process.exitCode = failed.length ? 1 : 0
