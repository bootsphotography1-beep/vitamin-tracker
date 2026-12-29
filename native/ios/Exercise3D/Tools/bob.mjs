// Builds the equipment in gear/*.pipe with Bob and reads it back from the GLB files.
//
//   node bob.mjs <folder for the GLB files> [script ...]
//
// Bob (github.com/Bndrwe/bob) models solids from a script. It runs on Linux, so on
// Windows this calls it through WSL. A part is named gear__finish: `bench__pad` is
// the upholstery of the gear `bob-bench`. Every part has to be a closed solid.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const scripts = path.join(path.dirname(fileURLToPath(import.meta.url)), 'gear')
/** The colours that the studio turns into its own steel, frame, pad and rubber. */
const FINISH = { steel: 0xd4dcde, frame: 0xb4bbbf, pad: 0x2b2f36, rubber: 0x24282c }
const windows = process.platform === 'win32'
const place = (file) => (windows ? path.resolve(file).replace(/^([A-Z]):/i, (_, d) => `/mnt/${d.toLowerCase()}`).replaceAll('\\', '/') : path.resolve(file))

export async function build(out, only = []) {
  fs.mkdirSync(out, { recursive: true })
  const names = fs.readdirSync(scripts).filter((f) => f.endsWith('.pipe')).map((f) => f.slice(0, -5)).filter((n) => !only.length || only.includes(n))
  return Object.assign({}, ...await Promise.all(names.map(async (name) => {
    const args = ['eval', '--json', '--scene', '--out', place(path.join(out, `${name}.glb`)), place(path.join(scripts, `${name}.pipe`))]
    const { stdout } = await promisify(execFile)(windows ? 'wsl' : 'bob', windows ? ['--exec', 'bob', ...args] : args, { maxBuffer: 1e8 })
      .catch((e) => { throw new Error(`${name}.pipe: ${e.stdout || e.message}`) })
    const report = JSON.parse(stdout.trim().split('\n').at(-1))
    if (!report.ok) throw new Error(`${name}.pipe: ${report.error}`)
    for (const [part, { watertight }] of Object.entries(report.parts)) {
      if (!watertight) throw new Error(`${name}.pipe: ${part} is not a closed solid`)
      if (!(part.split('__')[1] in FINISH)) throw new Error(`${name}.pipe: ${part} has no finish`)
    }
    return report.parts
  })))
}

/** Every gear in the GLB files of a folder, laid out like the upstream equipment. */
export function gearIn(folder) {
  const all = new Map()
  for (const file of fs.readdirSync(folder).filter((f) => f.endsWith('.glb'))) {
    const bytes = fs.readFileSync(path.join(folder, file)), length = bytes.readUInt32LE(12), start = 20 + length + 8
    const g = JSON.parse(bytes.toString('utf8', 20, 20 + length))
    const read = (index) => {
      const a = g.accessors[index], view = g.bufferViews[a.bufferView], Type = { 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType]
      const from = bytes.byteOffset + start + (view.byteOffset ?? 0) + (a.byteOffset ?? 0), count = a.count * { SCALAR: 1, VEC3: 3 }[a.type]
      return new Type(bytes.buffer.slice(from, from + count * Type.BYTES_PER_ELEMENT))
    }
    for (const node of g.nodes) {
      const [name, finish] = node.name.split('__')
      if (node.mesh === undefined || !(finish in FINISH)) continue
      const id = `bob-${name}`, gear = all.get(id) ?? { positions: [], normals: [], indices: [], counts: [], colors: [] }
      all.set(id, gear)
      const before = gear.indices.length
      for (const { attributes, indices } of g.meshes[node.mesh].primitives) {
        const base = gear.positions.length / 3
        for (const x of read(attributes.POSITION)) gear.positions.push(x)
        for (const x of read(attributes.NORMAL)) gear.normals.push(x)
        for (const i of read(indices)) gear.indices.push(base + i)
      }
      gear.counts.push(gear.indices.length - before)
      gear.colors.push(FINISH[finish])
    }
  }
  return new Map([...all].map(([id, { positions, normals, indices, counts, colors }]) => {
    if (positions.length / 3 > 65535) throw new Error(`${id} has ${positions.length / 3} corners, more than 65535`)
    const bytes = (values, Type) => Buffer.from(Type.from(values).buffer)
    return [id, { header: { counts, colors }, sections: { positions: bytes(positions, Float32Array), normals: bytes(normals, Float32Array), indices: bytes(indices, Uint16Array) } }]
  }))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , out, ...only] = process.argv
  if (!out) throw new Error('usage: node bob.mjs <folder for the GLB files> [script ...]')
  const parts = await build(out, only)
  for (const [part, p] of Object.entries(parts)) {
    console.log(part.padEnd(26), String(p.faces).padStart(6), 'faces', [p.bbox_min, p.bbox_max].map((b) => b.map((x) => x.toFixed(3)).join(' ')).join(' .. '), p.components > 1 ? `${p.components} pieces` : '')
  }
  for (const [id, { sections }] of gearIn(out)) console.log(id, sections.positions.length / 12, 'corners')
}
