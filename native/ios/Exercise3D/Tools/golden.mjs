// Writes the poses that LiftTests.swift compares the Swift skinner with.
//
//   node golden.mjs <upstream>/web/src/player
//
// Poses the packed clips with upstream's own web skinner, which we did not write or change,
// so a mistake in Skinner.swift cannot hide in its own test. Run it after pack.mjs.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const [, , player] = process.argv
if (!player) throw new Error('usage: node golden.mjs <folder with asset.ts and skin.ts>')
const here = path.dirname(fileURLToPath(import.meta.url)), bundle = path.join(here, '../Sources/MikeExercise3D/Lifts3D')
const modules = path.join(here, '../../../../node_modules')
const file = path.join(fs.mkdtempSync(path.join(process.env.TMPDIR ?? process.env.TEMP ?? '/tmp', 'golden-')), 'skin.mjs')
await build({
  stdin: { contents: `export { Skin } from './skin'\nexport { Asset } from './asset'`, resolveDir: player },
  bundle: true, format: 'esm', platform: 'node', outfile: file, nodePaths: [modules], logLevel: 'error',
})
const { Skin, Asset } = await import(pathToFileURL(file))

/** Our file as the upstream one: the sections of the good form have its name in front. */
function clipOf(name) {
  const bytes = fs.readFileSync(path.join(bundle, 'clips', `${name}.bin`)), start = bytes.readUInt32LE(4)
  const header = JSON.parse(bytes.subarray(8, start)), { pose, bar, parts, rigid, ...layout } = header.layout
  header.layout = Object.fromEntries(Object.entries({ ...layout, good: pose, goodBar: bar, goodParts: parts, goodRigid: rigid }).filter(([, at]) => at))
  header.paths = { good: 'good' }
  if (!header.rigid.length) delete header.rigid
  return new Asset(header, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), start)
}
function rigOf(name) {
  const bytes = fs.readFileSync(path.join(bundle, 'rigs', `${name}.bin`)), start = bytes.readUInt32LE(4)
  return new Asset(JSON.parse(bytes.subarray(8, start)), bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), start)
}

const round = (list) => Array.from(list, (v) => +v.toFixed(5) + 0)
const threes = (list, at) => at.map((v) => round(list.subarray(3 * v, 3 * v + 3)))
/** The corners of every real triangle. The sculpt's old hands are still in the list, shrunk to a point: nothing to compare. */
function drawnCorners({ triangles: t }) {
  const used = new Set()
  for (let i = 0; i < t.length; i += 3) if (t[i] !== t[i + 1] && t[i + 1] !== t[i + 2] && t[i + 2] !== t[i]) used.add(t[i]).add(t[i + 1]).add(t[i + 2])
  return [...used].sort((a, b) => a - b)
}
const golden = []
for (const { id } of JSON.parse(fs.readFileSync(path.join(bundle, 'catalog.json')))) {
  for (const sex of ['male', 'female']) {
    const clip = clipOf(`${id}-${sex}`), skin = new Skin(clip, rigOf(clip.header.rig))
    const drawn = drawnCorners(skin), vertices = Array.from({ length: Math.ceil(drawn.length / 331) }, (_, i) => drawn[331 * i])
    // The start, and the frame in the middle of the first stroke, where every joint is on its way.
    for (const frame of [0, Math.round(skin.frames * 0.15)]) {
      skin.pose(frame)
      golden.push({
        clip: `${id}-${sex}`, frame, vertices, points: threes(skin.points, vertices), normals: threes(skin.normals, vertices),
        bar: clip.has('goodBar') ? round(skin.bar.toArray()) : null, places: round(skin.places), ends: round(skin.ends),
      })
    }
  }
}
const out = path.join(here, '../Tests/MikeExercise3DTests/golden-poses.json')
fs.writeFileSync(out, JSON.stringify(golden))
console.log(`${golden.length} poses, ${fs.statSync(out).size} bytes`)
