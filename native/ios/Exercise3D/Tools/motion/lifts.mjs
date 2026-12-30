// The clips as they were before motion/ touches them, from the source or from made-lifts.mjs.
import fs from 'node:fs'
import path from 'node:path'
import { MADE, makeLift } from '../made-lifts.mjs'
import { reader } from '../poser.mjs'

export const lifts = () => [...new Set(JSON.parse(fs.readFileSync(new URL('../icons.json', import.meta.url), 'utf8')).map?.((e) => e.lift) ?? Object.values(JSON.parse(fs.readFileSync(new URL('../icons.json', import.meta.url), 'utf8'))).map((e) => e.lift))]
let read
export function bodies(upstream, id, sex = 'male') {
  read ??= Object.assign(reader(upstream), { catalog: ((list) => (x) => list.find((e) => e.id === x))(JSON.parse(fs.readFileSync(path.join(upstream, 'data/catalog.json'), 'utf8'))) })
  // Which triangles light up does not matter for the movement.
  return id in MADE ? makeLift(id, read, () => ({ indices: 0, side: () => 'L' })) : read(id, sex)
}
