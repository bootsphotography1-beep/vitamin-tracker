// Draws the exercise loops and icons on a PC, with the GPU, from packed lifts.
//
//   node draw.mjs <job> loops [exercise ...]   the looping demos, as MP4
//   node draw.mjs <job> icons [exercise ...]   round icons, as PNG in <job>/out
//   node draw.mjs <job> sheet [exercise ...]   three moments of each loop, to look at
//
// <job>/lifts comes from pack.mjs. Needs Google Chrome and ffmpeg. See render-icons.md.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const [, , job, mode, ...only] = process.argv
if (!job || !['loops', 'icons', 'sheet'].includes(mode)) throw new Error('usage: node draw.mjs <job> loops|icons|sheet [exercise ...]')
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../../..')
const plan = JSON.parse(fs.readFileSync(path.join(job, 'icons.json'), 'utf8'))
const ids = only.length ? only : Object.keys(plan)
const themes = (process.env.THEMES ?? 'dark,light').split(',')
const SIZE = (process.env.SIZE ?? '640x360').split('x').map(Number), FPS = 30, CRF = process.env.CRF ?? '27'
const MOMENTS = (process.env.MOMENTS ?? '0,0.25,0.5').split(',').map(Number)
const out = path.resolve(process.env.OUT ?? path.join(job, mode === 'icons' ? 'out' : mode))
fs.mkdirSync(out, { recursive: true })

const pipes = new Map() // The ffmpeg that takes the pictures of one drawing.
const folders = { '/page/': path.join(here, 'page'), '/three/': path.join(root, 'node_modules/three/build'), '/job/': path.resolve(job) }
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.jpg': 'image/jpeg' }
const server = http.createServer((request, reply) => {
  const url = decodeURIComponent(new URL(request.url, 'http://x').pathname)
  if (request.method === 'POST') {
    const pipe = pipes.get(url)
    if (!pipe) return void reply.writeHead(404).end()
    request.on('data', (bytes) => { if (!pipe.stdin.write(bytes)) { request.pause(); pipe.stdin.once('drain', () => request.resume()) } })
    request.on('end', () => reply.end())
    return
  }
  const [prefix, folder] = Object.entries(folders).find(([p]) => url.startsWith(p)) ?? []
  const file = folder && path.join(folder, url.slice(prefix.length))
  if (!file?.startsWith(folder) || !fs.existsSync(file)) return void reply.writeHead(404).end()
  reply.setHeader('content-type', types[path.extname(file)] ?? 'application/octet-stream')
  fs.createReadStream(file).pipe(reply)
})
await new Promise((done) => server.listen(0, '127.0.0.1', done))

function ffmpeg(url, size, options, file) {
  const run = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', size.join('x'), '-r', String(FPS), '-i', '-', ...options, file], { stdio: ['pipe', 'inherit', 'inherit'] })
  pipes.set(url, run)
  const ended = new Promise((done, fail) => run.on('error', fail).on('close', (code) => (code ? fail(new Error(`ffmpeg: ${file}`)) : done())))
  return () => { run.stdin.end(); pipes.delete(url); return ended }
}

// sRGB all the way: phones show a plain BT.709 curve too pale in the darks.
const MP4 = ['-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryslow', '-crf', CRF,
  '-profile:v', 'high', '-level', '4.0', '-tune', 'animation', '-g', '300', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1',
  '-color_range', 'tv', '-movflags', '+faststart', '-map_metadata', '-1', '-an']

const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
const jobs = ids.flatMap((id) => themes.map((theme) => [id, theme]))
if (ids.some((id) => !plan[id])) throw new Error(`Not in icons.json: ${ids.filter((id) => !plan[id])}`)
const started = Date.now(), total = jobs.length
await Promise.all(Array.from({ length: Math.min(Number(process.env.PAGES ?? 4), total) }, async () => {
  const page = await browser.newPage()
  page.on('pageerror', (e) => console.error(e.message))
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.error(m.text()) })
  await page.goto(`http://127.0.0.1:${server.address().port}/page/index.html`)
  await page.waitForFunction('window.ready')
  if (process.env.TUNE) await page.evaluate((t) => Object.assign(TUNE, t), JSON.parse(process.env.TUNE))
  for (let next; (next = jobs.shift()); ) {
    const [id, theme] = next, entry = plan[id], name = `${id}-${theme}`
    const lift = { ...entry, packed: entry.prop ? `${entry.lift}+${entry.prop}` : entry.lift }
    if (mode === 'icons') {
      const done = ffmpeg(`/icon/${name}`, [512, 512], ['-frames:v', '1'], path.join(out, `${name}.png`))
      await page.evaluate(([i, l, t]) => icon(i, l, t), [id, lift, theme])
      await done()
    } else {
      const sheet = mode === 'sheet'
      const done = ffmpeg(`/frame/${name}`, SIZE, sheet ? ['-vf', `tile=${MOMENTS.length}x1`, '-frames:v', '1'] : MP4, path.join(out, `${name}.${sheet ? 'png' : 'mp4'}`))
      await page.evaluate(([i, l, t, s, f, m]) => loop(i, l, t, s, f, m), [id, lift, theme, SIZE, FPS, sheet ? MOMENTS : null])
      await done()
    }
  }
  await page.close()
}))
await browser.close()
server.close()
console.log(`${total} drawings in ${((Date.now() - started) / 1000).toFixed(1)} s, ${(fs.readdirSync(out).reduce((n, f) => n + fs.statSync(path.join(out, f)).size, 0) / 1e6).toFixed(2)} MB in ${out}`)
