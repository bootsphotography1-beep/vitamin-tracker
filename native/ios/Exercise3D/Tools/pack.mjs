// Builds Mike's trimmed 3D lift bundle from a checkout of the upstream MIT data.
//
//   [BODY=<rigs folder>] node pack.mjs <upstream checkout> <output folder> [icons.json]
//
// BODY is the folder with Mike's own body, from body/make.sh. Without it the upstream sculpt is packed.
//
// With icons.json it packs the lifts that the exercise icons are drawn from
// (see render-icons.md). That folder is only for drawing and never ships.
// Gear named `bob-...` is built from gear/*.pipe into <output folder>/../glb.
//
// Every movement goes through motion/rep.mjs first, which gives it a human tempo, bar path,
// breath and balance (see motion/SOURCES.md).
//
// Every output file is one "MK3D" container: magic, payload offset (uint32,
// a multiple of 16), JSON header, then the arrays. Only the correct form is
// kept: the mistake paths, mistake cameras and region marks are dropped.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { build, gearIn } from './bob.mjs'
import { halfway, NAMES } from './body/halfway.mjs'
import { helpers, shoulderSkin } from './body/girdle.mjs'
import { cervical, neckSkin } from './body/cervical.mjs'
import { settle } from './body/settle.mjs'
import { gripRig } from './body/handles.mjs'
import { MADE, makeLift } from './made-lifts.mjs'
import { relive } from './motion/rep.mjs'
import { constrain } from './motion/constrain.mjs'
import { reader } from './poser.mjs'

const [, , upstream, out, icons] = process.argv
if (!upstream || !out) throw new Error('usage: node pack.mjs <upstream checkout> <output folder>')
const data = path.join(upstream, 'data')
const glb = path.join(out, '../glb')
if (icons) await build(glb)
const own = icons ? gearIn(glb) : new Map()
const body = process.env.BODY

// `hero` is the opening camera in degrees. 0 looks at the chest, 180 at the
// back, so each lift opens on the muscles it trains.
const TUTORIALS = [
  { id: 'barbell-squat', name: 'Barbell squat', hero: [38, 9] },
  { id: 'barbell-bench-press', name: 'Barbell bench press', hero: [20, 38] },
  { id: 'barbell-overhead-press', name: 'Barbell overhead press', hero: [22, 4] },
  { id: 'barbell-deadlift', name: 'Barbell deadlift', hero: [128, 9] },
  { id: 'machine-leg-press', name: 'Machine leg press', hero: [140, 30] },
  { id: 'lat-pulldown', name: 'Lat pulldown', hero: [148, 10] },
  { id: 'barbell-bent-over-row', name: 'Barbell row', hero: [132, 18] },
  { id: 'dumbbell-curl', name: 'Dumbbell curl', hero: [28, 6] },
]
// Lifts without a hero open on the camera the source was made with.
const LIFTS = icons ? iconLifts(JSON.parse(fs.readFileSync(icons, 'utf8'))) : TUTORIALS
const SEXES = icons ? ['male'] : ['male', 'female']

function iconLifts(plan) {
  const lifts = new Map()
  for (const { lift: id, prop } of Object.values(plan)) {
    // The same movement with other equipment in the hands is a lift of its own.
    lifts.set(prop ? `${id}+${prop}` : id, { ...(TUTORIALS.find((lift) => lift.id === id) ?? { id }), prop })
  }
  return [...lifts].map(([packed, lift]) => ({ ...lift, packed }))
}

function write(file, header, sections) {
  const layout = {}
  let size = 0
  for (const [key, bytes] of Object.entries(sections)) {
    layout[key] = [size, bytes.length]
    size += Math.ceil(bytes.length / 4) * 4
  }
  const json = Buffer.from(JSON.stringify({ ...header, layout }))
  const start = Math.ceil((8 + json.length) / 16) * 16
  const file_ = Buffer.alloc(start + size, 0)
  file_.fill(0x20, 8, start)
  file_.write('MK3D', 0, 'latin1')
  file_.writeUInt32LE(start, 4)
  json.copy(file_, 8)
  for (const [key, bytes] of Object.entries(sections)) bytes.copy(file_, start + layout[key][0])
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, file_)
  return createHash('sha256').update(file_.subarray(start)).digest('hex')
}

function pair(folder, name) {
  if (own.has(name)) return own.get(name)
  const header = JSON.parse(fs.readFileSync(path.join(data, folder, `${name}.json`), 'utf8'))
  const bytes = fs.readFileSync(path.join(data, folder, `${name}.bin`))
  const sections = Object.fromEntries(
    Object.entries(header.layout).map(([key, [at, length]]) => [key, bytes.subarray(at, at + length)]),
  )
  return { header, sections, hash: createHash('sha256').update(bytes).digest('hex') }
}

const typed = (bytes, Type) => new Type(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length))

/** Mike's own body: the same corners and triangles as the sculpt, with the sewn ones after them. */
function bodyRig(name, old) {
  const bytes = fs.readFileSync(path.join(body, `${name}.bin`)), start = bytes.readUInt32LE(4)
  const { joints, layout } = JSON.parse(bytes.toString('utf8', 8, start))
  if (joints.join() !== NAMES.join()) throw new Error(`${name}: the joints are not those of body/halfway.mjs`)
  const sections = Object.fromEntries(Object.entries(layout).map(([key, [at, length]]) => [key, bytes.subarray(start + at, start + at + length)]))
  const added = (sections.indices.length - old.sections.indices.length) / 2
  // Corners of its own, like those of the closed hands, come after the old ones.
  if (added < 0 || sections.spans.length < old.sections.spans.length) throw new Error(`${name}: made for another sculpt`)
  const sex = name.endsWith('-female') ? 'female' : 'male'
  const names = [...joints, ...helpers, ...cervical]
  const raised = shoulderSkin(sections, joints, sex)
  return { joints: names, sections: neckSkin(raised, names, sex), added }
}

/** Closes pinholes in the skin: loops of up to six open edges. Returns the new indices. */
function closeHoles(sections) {
  const indices = typed(sections.indices, Uint16Array)
  const weld = typed(sections.weld, Uint16Array)
  const uv = typed(sections.uv, Uint16Array)
  const edges = new Set()
  for (let i = 0; i < indices.length; i += 3) {
    for (let k = 0; k < 3; k++) edges.add(weld[indices[i + k]] * 65536 + weld[indices[i + ((k + 1) % 3)]])
  }
  const next = new Map()
  for (const edge of edges) {
    const [a, b] = [Math.floor(edge / 65536), edge % 65536]
    if (!edges.has(b * 65536 + a)) next.set(b, next.has(b) ? null : a)
  }
  const drawn = new Map()
  weld.forEach((v, i) => drawn.set(v, [...(drawn.get(v) ?? []), i]))
  const added = []
  const seen = new Set()
  for (const first of next.keys()) {
    if (seen.has(first)) continue
    const loop = []
    let v = first
    while (v != null && !seen.has(v)) {
      seen.add(v)
      loop.push(v)
      v = next.get(v)
    }
    if (v !== first || loop.length < 3 || loop.length > 6) continue
    // Stay on one island of the picture where the seam allows it.
    const anchor = drawn.get(first)[0]
    const far = (i) => Math.hypot(uv[2 * i] - uv[2 * anchor], uv[2 * i + 1] - uv[2 * anchor + 1])
    const corners = loop.map((w) => drawn.get(w).reduce((a, b) => (far(b) < far(a) ? b : a)))
    for (let k = 1; k < corners.length - 1; k++) added.push(corners[0], corners[k], corners[k + 1])
  }
  return { bytes: Buffer.concat([sections.indices, Buffer.from(new Uint16Array(added).buffer)]), added: added.length }
}

/** Grows `bounds` by a piece of equipment standing at `place`. */
function include(bounds, name, place = [0, 0, 0, 0, 0, 0, 1]) {
  const p = typed(pair('equipment', name).sections.positions, Float32Array)
  const [x, y, z, qx, qy, qz, qw] = place
  for (let i = 0; i < p.length; i += 3) {
    const v = [p[i], p[i + 1], p[i + 2]]
    const t = [2 * (qy * v[2] - qz * v[1]), 2 * (qz * v[0] - qx * v[2]), 2 * (qx * v[1] - qy * v[0])]
    const w = [
      v[0] + qw * t[0] + qy * t[2] - qz * t[1] + x,
      v[1] + qw * t[1] + qz * t[0] - qx * t[2] + y,
      v[2] + qw * t[2] + qx * t[1] - qy * t[0] + z,
    ]
    for (let k = 0; k < 3; k++) {
      bounds[0][k] = Math.min(bounds[0][k], w[k])
      bounds[1][k] = Math.max(bounds[1][k], w[k])
    }
  }
}

/** What made-lifts.mjs has to know about a body: how many corners it draws, and which leg a triangle is on. */
function bodyOf(name) {
  const { header, sections } = pair('rigs', name)
  const indices = typed(sections.indices, Uint16Array), weld = typed(sections.weld, Uint16Array)
  const spans = sections.spans, bones = sections.bones, bind = typed(sections.bind, Float32Array), main = []
  for (let i = 0, k = 0; i < spans.length; i++) {
    let best = k
    for (const end = k + spans[i]; k < end; k++) if (bind[4 * k + 3] > bind[4 * best + 3]) best = k
    main.push(header.joints[bones[best]])
  }
  return { indices: indices.length, side: (face) => main[weld[indices[3 * face]]].at(-1) }
}

fs.rmSync(out, { recursive: true, force: true })
const source = JSON.parse(fs.readFileSync(path.join(data, 'catalog.json'), 'utf8'))
const read = Object.assign(reader(upstream), { catalog: (id) => source.find((e) => e.id === id) })
const gear = new Set()
const rigs = new Map()
const catalog = []

for (const lift of LIFTS) {
  const made = lift.id in MADE ? makeLift(lift.id, read, bodyOf) : null
  const entry = made?.entry ?? source.find((e) => e.id === lift.id)
  if (!entry) throw new Error(`No upstream exercise "${lift.id}"`)
  let hero = lift.hero, frames
  for (const sex of SEXES) {
    // The source says where the body goes; motion/ says how a person gets there.
    const moved = relive(lift.id, made ?? read(lift.id, sex))
    const seated = body ? settle(`${lift.packed ?? lift.id}-${sex}`, lift.id, moved) : moved
    const { header, arrays, report } = body ? constrain(lift.id, seated) : moved
    if (frames && frames !== report.frames) throw new Error(`${lift.id}: the two bodies take different times`)
    frames = report.frames
    const h = { ...header }
    if (body) h.rig = gripRig(lift.id, header.rig)
    if (lift.prop === 'none') h.prop = undefined
    else if (lift.prop) h.prop = lift.prop
    if (!rigs.has(h.rig)) {
      const rig = pair('rigs', header.rig)
      if (rig.hash !== h.rigHash) throw new Error(`${lift.id}: rig does not match its clip`)
      const file = path.join(out, 'rigs', `${h.rig}.bin`)
      let joints = rig.header.joints, sections = rig.sections, added
      if (body) ({ joints, sections, added } = bodyRig(h.rig, rig))
      else {
        const closed = closeHoles(sections)
        sections = { ...sections, indices: closed.bytes }
        added = closed.added
      }
      const hash = write(file, { joints }, sections)
      rigs.set(h.rig, { hash, added })
    }
    const [x, y, z] = h.camera.from
    hero ??= [Math.atan2(x, z), Math.asin(y)].map((a) => Math.round((a * 180) / Math.PI))
    const sections = {}
    for (const key of ['depth', 'pose', 'faces', 'bar', 'parts', 'rigid']) {
      if (arrays[key]) sections[key] = Buffer.from(arrays[key].buffer)
    }
    if (body) sections.pose = Buffer.from(halfway(arrays.pose, sex, lift.id).buffer)
    const pieces = (h.pieces ?? []).map(([name, ...place]) => ({ name, place }))
    for (const n of [h.prop, h.stationary, ...pieces.map((p) => p.name), ...(h.rigid ?? []), ...(h.parts ?? []).map(([shape]) => shape)]) if (typeof n === 'string') gear.add(n)
    // The source bounds leave out the machines and the ends of the bar.
    const bounds = h.bounds.map((v) => [...v])
    if (h.stationary) include(bounds, h.stationary)
    for (const piece of pieces) include(bounds, piece.name, piece.place)
    if (h.prop && sections.bar) {
      const path = typed(sections.bar, Float32Array)
      for (let at = 0; at < path.length; at += 3) include(bounds, h.prop, [...path.slice(at, at + 3), 0, 0, 0, 1])
    }
    if (h.rigid?.length) {
      const places = typed(sections.rigid, Float32Array)
      for (let at = 0; at < places.length; at += 7) include(bounds, h.rigid[(at / 7) % h.rigid.length], places.slice(at, at + 7))
    }
    write(
      path.join(out, 'clips', `${lift.packed ?? lift.id}-${sex}.bin`),
      {
        rig: h.rig,
        rigHash: rigs.get(h.rig).hash,
        fps: h.fps,
        // Indices per group: the resting body first, then one per muscle.
        groups: [h.counts[0] + rigs.get(h.rig).added, ...h.counts.slice(1)],
        prop: h.prop,
        propJoints: h.propJoints,
        stationary: h.stationary,
        pieces,
        rigid: h.rigid ?? [],
        parts: h.parts ?? [],
        bounds,
        shadows: h.shadows ?? [],
      },
      sections,
    )
  }
  catalog.push({
    id: lift.packed ?? lift.id,
    name: lift.name ?? entry.name,
    frames,
    hero: { yaw: hero[0], pitch: hero[1] },
    muscles: entry.muscles,
  })
}

for (const name of gear) {
  const { header, sections } = pair('equipment', name)
  write(path.join(out, 'gear', `${name}.bin`), { groups: header.counts, colors: header.colors }, sections)
}
fs.mkdirSync(path.join(out, 'skins'), { recursive: true })
for (const sex of SEXES) {
  const mine = body && path.join(body, `${sex}.jpg`)
  fs.copyFileSync(mine && fs.existsSync(mine) ? mine : path.join(data, 'skins', `${sex}.jpg`), path.join(out, 'skins', `${sex}.jpg`))
}
fs.writeFileSync(path.join(out, 'catalog.json'), JSON.stringify(catalog, null, 2) + '\n')

const mit = fs.readFileSync(path.join(upstream, 'LICENSE'), 'utf8').trim()
const gym = fs.readFileSync(path.join(data, 'equipment', 'gym3d-LICENSE.txt'), 'utf8').trim()
if (!mit.includes('Mustafa Cihat Aykaş') || !gym.includes('devteamdrew')) throw new Error('A licence notice is missing')
fs.writeFileSync(
  path.join(out, 'THIRD-PARTY-NOTICES.txt'),
  `3D exercise player, body models, movements and free weights\n\n${mit}\n\n\n` +
    (body ? 'Proportions of the body, and the closed hands: MakeHuman base mesh, CC0 1.0, makehumancommunity.org\n\n\n' : '') +
    `Timing and body mechanics of the movements\n\n${fs.readFileSync(new URL('./motion/CREDITS.txt', import.meta.url), 'utf8').trim()}\n\n\n` +
    `Gym machines and benches (gym3d)\n\n${gym}\n`,
)

const total = {}
for (const f of fs.readdirSync(out, { recursive: true, withFileTypes: true })) {
  if (!f.isFile()) continue
  const full = path.join(f.parentPath, f.name)
  const key = path.relative(out, full).split(path.sep)[0]
  const size = fs.statSync(full).size
  total[key] = (total[key] ?? 0) + size
  total.all = (total.all ?? 0) + size
}
console.log(total)
