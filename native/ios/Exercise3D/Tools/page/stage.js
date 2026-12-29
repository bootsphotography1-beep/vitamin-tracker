// Mike's studio for the PC: the body shader, equipment and lights of
// Sources/MikeExercise3D/StudioLook.swift, rebuilt in three.js.
import * as THREE from 'three'
import { open, Skinner } from './skinner.js'

const LENS = 16
const rgb = (hex) => new THREE.Color(hex)
const role = (share) => (share >= 0.85 ? 'main' : 'helps')

/** Everything the two themes differ in. The greens and lights are matched to stills from the phone. */
const LOOKS = {
  dark: { page: 0x1c1c1e, body: 0xc2b6a6, rim: 0xfff3e2, rimStrength: 0.3, glow: 0.16, carve: 0.85, rough: 0.52, muscle: 0x00c465,
    steel: 0xd9d3ca, frame: 0x5a554e, pad: 0x413b35, rubber: 0x4a443e, lights: [2300, 420, 2100], room: [0.3, 0.1, 0.04],
    boxes: [1, 0.95, 0.8, 0.7], air: 2 ** 0.1, contact: 0x000000, contactGain: 1.5, lift: 1.4 },
  light: { page: 0xffffff, body: 0xa79f95, rim: 0xffffff, rimStrength: 0.1, glow: 0.05, carve: 0.8, rough: 0.56, muscle: 0x007a3c,
    steel: 0xc4c0ba, frame: 0x6d6862, pad: 0x3a3632, rubber: 0x2f2c29, lights: [1750, 640, 830], room: [0.86, 0.62, 0.5],
    boxes: [1, 1, 1, 0.95], air: 2 ** 0.35, contact: 0x1c1712, contactGain: 0.8, lift: 1 },
}
export const TUNE = { sun: 1 / 1000, air: 1, exposure: 1 }

export class Stage {
  constructor(width, height, scale = 2) {
    this.width = width
    this.height = height
    this.gl = new THREE.WebGLRenderer({ antialias: false, alpha: true, preserveDrawingBuffer: true })
    this.gl.setSize(width, height, false)
    this.gl.shadowMap.enabled = true
    this.gl.shadowMap.type = THREE.PCFShadowMap
    this.gl.toneMapping = THREE.NoToneMapping
    this.big = new THREE.WebGLRenderTarget(width * scale, height * scale, { samples: 4, type: THREE.HalfFloatType })
    this.small = new THREE.WebGLRenderTarget(width, height)
    this.scene = new THREE.Scene()
    this.camera = new THREE.PerspectiveCamera(LENS, width / height, 0.05, 60)
    this.rig = new THREE.Group()
    this.scene.add(this.rig)
    this.files = new Map()
    this.envs = {}
    // Averages the big picture down and encodes it. Alpha stays straight.
    this.copy = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: { map: { value: this.big.texture }, px: { value: new THREE.Vector2(1 / (width * scale), 1 / (height * scale)) }, exposure: { value: 1 } },
      vertexShader: 'varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: `varying vec2 at; uniform sampler2D map; uniform vec2 px; uniform float exposure;
        vec4 tap(vec2 d) {
          vec4 c = texture2D(map, at + d * px);
          vec3 v = clamp(c.rgb * exposure, 0., 1.);
          return vec4(mix(12.92 * v, 1.055 * pow(v, vec3(1. / 2.4)) - .055, vec3(greaterThan(v, vec3(.0031308)))), c.a);
        }
        void main() { gl_FragColor = (tap(vec2(-.5)) + tap(vec2(.5, -.5)) + tap(vec2(-.5, .5)) + tap(vec2(.5))) / 4.; }`,
      depthTest: false, depthWrite: false, toneMapped: false,
    }))
    this.flat = new THREE.Scene()
    this.flat.add(this.copy)
    this.flatCamera = new THREE.OrthographicCamera()
  }

  file(path) {
    if (!this.files.has(path)) this.files.set(path, open(`/job/lifts/${path}`))
    return this.files.get(path)
  }

  /** The soft boxes, painted once as a small panorama. */
  surroundings(theme) {
    if (this.envs[theme]) return this.envs[theme]
    const look = LOOKS[theme], canvas = Object.assign(document.createElement('canvas'), { width: 512, height: 256 })
    const c = canvas.getContext('2d')
    const grey = (v, warm = 0) => `rgb(${[v, v * (1 - 0.05 * warm), v * (1 - 0.13 * warm)].map((x) => Math.round(x * 255)).join()})`
    const wall = c.createLinearGradient(0, 0, 0, 256)
    ;[0, 0.55, 1].forEach((at, i) => wall.addColorStop(at, grey(look.room[i])))
    c.fillStyle = wall
    c.fillRect(0, 0, 512, 256)
    const box = (x, y, w, h, color) => {
      c.save()
      c.shadowColor = c.fillStyle = color
      c.shadowBlur = 14
      for (const wrap of [-512, 0, 512]) { c.beginPath(); c.roundRect(x - w / 2 + wrap, y - h / 2, w, h, 6); c.fill() }
      c.restore()
    }
    box(256, 34, 230, 34, grey(look.boxes[0], 0.6))
    box(96, 118, 26, 120, grey(look.boxes[1], 1))
    box(420, 118, 26, 120, grey(look.boxes[2]))
    box(0, 104, 40, 96, grey(look.boxes[3], 0.4))
    const map = new THREE.CanvasTexture(canvas)
    map.mapping = THREE.EquirectangularReflectionMapping
    map.colorSpace = THREE.SRGBColorSpace
    const maker = new THREE.PMREMGenerator(this.gl)
    return (this.envs[theme] = maker.fromEquirectangular(map).texture)
  }

  gearMaterial(color, theme) {
    const look = LOOKS[theme]
    const make = (tint, metalness, roughness) => {
      const c = rgb(tint)
      if (metalness < 0.5 && look.lift !== 1) { // Dark weights vanish on a small dark card.
        const s = c.clone().convertLinearToSRGB().multiplyScalar(look.lift)
        c.setRGB(Math.min(1, s.r), Math.min(1, s.g), Math.min(1, s.b), THREE.SRGBColorSpace)
      }
      return new THREE.MeshStandardMaterial({ color: c, metalness, roughness, side: THREE.DoubleSide })
    }
    if ([0xd4dcde, 0xbac1c2, 0xc9d0d4].includes(color)) return make(look.steel, 1, 0.3)
    if ([0xb4bbbf, 0xe9e9e4].includes(color)) return make(look.frame, 0.15, 0.5)
    if (color === 0x2b2f36) return make(look.pad, 0, 0.55)
    return make(look.rubber, 0, 0.58)
  }

  bodyMaterial(fibre, theme) {
    const look = LOOKS[theme]
    const m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: look.rough, metalness: 0, vertexColors: true, side: THREE.DoubleSide, specularIntensity: 1 })
    m.defines = { ...m.defines, USE_UV: '' }
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, {
        fibre: { value: fibre }, bodyTint: { value: rgb(look.body) }, rimTint: { value: rgb(look.rim) },
        rimStrength: { value: look.rimStrength }, muscleGlow: { value: look.glow }, carveDepth: { value: look.carve },
      })
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D fibre; uniform vec3 bodyTint, rimTint; uniform float rimStrength, muscleGlow, carveDepth; float worked;`)
        .replace('#include <color_fragment>', `worked = smoothstep(.22, .72, vColor.a);
          diffuseColor = vec4(mix(bodyTint, vColor.rgb, worked) * mix(1., texture2D(fibre, vUv).r, carveDepth), 1.);`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, .40, worked);')
        .replace('#include <emissivemap_fragment>', `totalEmissiveRadiance = diffuseColor.rgb * worked * muscleGlow
          + rimTint * smoothstep(.40, .98, 1. - abs(dot(normal, normalize(vViewPosition)))) * rimStrength;`)
    }
    return m
  }

  async gear(name, theme) {
    const file = await this.file(`gear/${name}.bin`)
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(file.array('positions', Float32Array), 3))
    g.setAttribute('normal', new THREE.BufferAttribute(file.array('normals', Float32Array), 3))
    g.setIndex(new THREE.BufferAttribute(file.array('indices', Uint16Array), 1))
    let at = 0
    file.header.groups.forEach((size, i) => { g.addGroup(at, size, i); at += size })
    return this.add(new THREE.Mesh(g, file.header.colors.map((c) => this.gearMaterial(c, theme))))
  }

  add(mesh) {
    mesh.castShadow = mesh.receiveShadow = true
    mesh.frustumCulled = false
    this.root.add(mesh)
    return mesh
  }

  /** Puts a lift on the stage. `lift` is its catalogue entry. */
  async load(lift, theme) {
    if (this.root) this.scene.remove(this.root)
    this.root = new THREE.Group()
    this.scene.add(this.root)
    this.theme = theme
    const look = LOOKS[theme]
    const clip = await this.file(`clips/${lift.id}-male.bin`), h = clip.header
    const skinner = (this.skinner = new Skinner(clip, await this.file(`rigs/${h.rig}.bin`)))
    this.fibre ??= await new THREE.TextureLoader().loadAsync('/job/lifts/skins/male.jpg').then((t) => {
      t.flipY = false
      t.anisotropy = 8
      return t
    })
    const g = (this.body = new THREE.BufferGeometry()), count = skinner.weld.length
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3))
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(count * 3), 3))
    g.setAttribute('uv', new THREE.BufferAttribute(Float32Array.from(skinner.uv, (v) => v / 65535), 2))
    g.setAttribute('color', new THREE.BufferAttribute(this.paint(lift, look), 4))
    g.setIndex(new THREE.BufferAttribute(skinner.indices, 1))
    this.add(new THREE.Mesh(g, this.bodyMaterial(this.fibre, theme)))

    this.props = []
    if (h.prop) for (let i = 0; i < Math.max(1, skinner.hands.length); i++) this.props.push(await this.gear(h.prop, theme))
    if (h.stationary) await this.gear(h.stationary, theme)
    for (const { name, place: [x, y, z, ...q] } of h.pieces) {
      const mesh = await this.gear(name, theme)
      mesh.position.set(x, y, z)
      mesh.quaternion.set(...q).normalize()
    }
    this.machines = []
    for (const name of h.rigid) this.machines.push(await this.gear(name, theme))
    this.rods = []
    for (const [shape, width, deep, color, ...fixed] of h.parts) {
      if (typeof shape === 'string') { // One metre of band or cable, stretched between two points.
        const strip = await this.gear(shape, theme)
        strip.geometry.translate(0, -0.5, 0)
        strip.scale.set(width, 1, deep)
        this.rods.push(strip)
        continue
      }
      const shapes = [new THREE.CylinderGeometry(0.5, 0.5, 1, 32), new THREE.BoxGeometry(1, 1, 1), new THREE.SphereGeometry(0.5, 32, 24)]
      const rod = this.add(new THREE.Mesh(shapes[Math.min(2, shape)], this.gearMaterial(color, theme)))
      rod.scale.set(width, 1, deep)
      if (fixed.length) span(rod, new THREE.Vector3(...fixed), new THREE.Vector3(...fixed.slice(3)))
      else this.rods.push(rod)
    }
    this.contact(h.shadows, look)

    this.rig.clear()
    ;[[[-2.4, 3.6, 3], 0xfff8ee], [[3, 1.2, 2.4], 0xffffff], [[1.8, 2.6, -3.4], 0xfff1de]].forEach(([from, color], i) => {
      const light = new THREE.DirectionalLight(color, look.lights[i] * TUNE.sun)
      light.position.set(...from)
      this.rig.add(light, light.target)
      if (i) return
      light.castShadow = true
      light.shadow.mapSize.set(2048, 2048)
      light.shadow.radius = 3
      light.shadow.normalBias = 0.012
      Object.assign(light.shadow.camera, { near: 0.1, far: 9, left: -1.7, right: 1.7, top: 1.7, bottom: -1.7 })
    })
    this.scene.environment = this.surroundings(theme)
    this.scene.environmentIntensity = look.air * TUNE.air
    this.copy.material.uniforms.exposure.value = TUNE.exposure
    return skinner
  }

  /** The hardest working muscles in Mike green, spread softly along the skin. */
  paint(lift, look) {
    const { triangles, owner, points, weld } = this.skinner, count = points.length / 3
    const main = new Set(lift.muscles.flatMap((m, i) => (role(m.share) === 'main' ? [i + 1] : [])))
    const best = new Float32Array(count)
    for (const muscle of main) {
      const cover = new Float32Array(count), degree = new Float32Array(count)
      for (let i = 0; i < triangles.length; i++) {
        degree[triangles[i]]++
        if (owner[Math.floor(i / 3)] === muscle) cover[triangles[i]]++
      }
      for (let v = 0; v < count; v++) cover[v] /= degree[v] || 1
      for (let round = 0; round < 4; round++) {
        const next = new Float32Array(count)
        for (let i = 0; i < triangles.length; i += 3) {
          const [a, b, c] = [triangles[i], triangles[i + 1], triangles[i + 2]], x = (cover[a] + cover[b] + cover[c]) / 3
          next[a] += x; next[b] += x; next[c] += x
        }
        for (let v = 0; v < count; v++) cover[v] = next[v] / Math.max(1, degree[v])
      }
      for (let v = 0; v < count; v++) best[v] = Math.max(best[v], cover[v])
    }
    // Highlights wash the green out more here than on the phone, so it starts with a little less red.
    const tone = rgb(look.muscle), colors = new Float32Array(weld.length * 4)
    weld.forEach((v, i) => colors.set([tone.r - 0.03, tone.g, tone.b, best[v]], 4 * i))
    return colors
  }

  /** Soft contact where feet and equipment stand. */
  contact(spots, look) {
    const size = 512, metres = 3.2, scale = size / metres
    const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size }), c = canvas.getContext('2d')
    const [r, g, b] = [look.contact >> 16, (look.contact >> 8) & 255, look.contact & 255]
    for (const [x, z, radius, opacity] of spots) {
      const [cx, cy, reach] = [(x + metres / 2) * scale, (z + metres / 2) * scale, radius * 1.35 * scale]
      const fade = c.createRadialGradient(cx, cy, 0, cx, cy, reach)
      for (const t of [0, 0.35, 0.7, 1]) fade.addColorStop(t, `rgba(${r},${g},${b},${Math.min(1, opacity * look.contactGain * (1 - t) ** 2)})`)
      c.fillStyle = fade
      c.fillRect(0, 0, size, size)
    }
    const map = new THREE.CanvasTexture(canvas)
    map.colorSpace = THREE.SRGBColorSpace
    const floor = (this.floor = new THREE.Mesh(new THREE.PlaneGeometry(metres, metres).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false })))
    floor.position.y = 0.002
    this.root.add(floor)
  }

  /** Moves everything to one moment of the rep, counted in frames. */
  show(time) {
    const { skinner, body } = this, pose = skinner.solve(time)
    const p = body.attributes.position.array, n = body.attributes.normal.array
    skinner.weld.forEach((v, i) => {
      for (let k = 0; k < 3; k++) { p[3 * i + k] = skinner.points[3 * v + k]; n[3 * i + k] = skinner.normals[3 * v + k] }
    })
    body.attributes.position.needsUpdate = body.attributes.normal.needsUpdate = true
    if (pose.hands.length) this.props.forEach((prop, i) => place(prop, pose.hands[i]))
    else if (pose.bar) this.props[0]?.position.copy(pose.bar)
    this.machines.forEach((mesh, i) => place(mesh, pose.machines[i]))
    this.rods.forEach((rod, i) => span(rod, pose.ends[2 * i], pose.ends[2 * i + 1]))
    this.root.updateMatrixWorld(true)
    return pose
  }

  axes(yaw, pitch) {
    const [y, p] = [(yaw * Math.PI) / 180, (pitch * Math.PI) / 180]
    const out = new THREE.Vector3(Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p))
    const right = new THREE.Vector3(Math.cos(y), 0, -Math.sin(y))
    return { y, out, right, up: new THREE.Vector3().crossVectors(out, right) }
  }

  look(target, out, distance, y) {
    this.camera.position.copy(target).addScaledVector(out, distance)
    this.camera.up.set(0, 1, 0)
    this.camera.lookAt(target)
    this.camera.updateMatrixWorld(true)
    this.rig.position.copy(target)
    this.rig.rotation.y = y
    this.rig.updateMatrixWorld(true)
    this.scene.environmentRotation.set(0, 0, 0)
  }

  /** The framing of the round icons: the smallest circle around the body. */
  aimIcon(yaw, pitch, fill = 0.94) {
    const { y, out, right, up } = this.axes(yaw, pitch), points = this.skinner.points, flat = []
    let near = -Infinity, far = Infinity
    const v = new THREE.Vector3()
    for (let i = 0; i < points.length; i += 3) {
      v.fromArray(points, i)
      flat.push([v.dot(right), v.dot(up)])
      near = Math.max(near, v.dot(out))
      far = Math.min(far, v.dot(out))
    }
    const c = [...flat[0]], dist = (p) => Math.hypot(p[0] - c[0], p[1] - c[1])
    const farthest = () => flat.reduce((a, b) => (dist(b) > dist(a) ? b : a))
    for (let i = 1; i <= 400; i++) {
      const p = farthest()
      c[0] += (p[0] - c[0]) / (i + 1)
      c[1] += (p[1] - c[1]) / (i + 1)
    }
    const target = right.clone().multiplyScalar(c[0]).addScaledVector(up, c[1]).addScaledVector(out, (near + far) / 2)
    this.look(target, out, dist(farthest()) / fill / Math.tan((LENS * Math.PI) / 360), y)
  }

  /**
   * One steady framing for the whole rep. The body and whatever the hands move always
   * stay in the picture; machines only as far as they do not make the body small.
   */
  aimLoop(yaw, pitch, { fill = 0.9, reach = 1.3 } = {}) {
    const { y, out, right, up } = this.axes(yaw, pitch), v = new THREE.Vector3()
    const fresh = () => ({ x: [Infinity, -Infinity], y: [Infinity, -Infinity], z: [Infinity, -Infinity] })
    const body = fresh(), all = fresh()
    const add = (box, p) => { for (const [k, axis] of [['x', right], ['y', up], ['z', out]]) { const d = p.dot(axis); box[k] = [Math.min(box[k][0], d), Math.max(box[k][1], d)] } }
    const corners = (mesh, boxes) => {
      const p = mesh.geometry.attributes.position
      for (let i = 0; i < p.count; i += Math.max(1, Math.floor(p.count / 800))) { v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld); boxes.forEach((b) => add(b, v)) }
    }
    for (let step = 0; step < 16; step++) {
      this.show((step / 16) * this.skinner.frames)
      const points = this.skinner.points
      for (let i = 0; i < points.length; i += 21) { v.fromArray(points, i); add(body, v); add(all, v) }
      this.props.forEach((m) => corners(m, [body, all]))
      this.root.children.forEach((m) => { if (m !== this.floor && m.geometry !== this.body) corners(m, [all]) })
    }
    const aspect = this.width / this.height, tan = Math.tan((LENS * Math.PI) / 360)
    // Work in shares of the picture. Grow towards the machine, but only by `reach`.
    const need = (b) => Math.max((b.y[1] - b.y[0]) / 2, (b.x[1] - b.x[0]) / 2 / aspect)
    const half = Math.min(need(all), need(body) * reach)
    const settle = (k, h) => {
      const [bl, bh] = body[k], [al, ah] = all[k]
      const c = (al + ah) / 2
      return (ah - al) / 2 <= h ? c : Math.min(Math.max(c, bh - h), bl + h)
    }
    const target = right.clone().multiplyScalar(settle('x', half * aspect)).addScaledVector(up, settle('y', half))
      .addScaledVector(out, (body.z[0] + body.z[1]) / 2)
    this.look(target, out, half / fill / tan + (body.z[1] - body.z[0]) / 4, y)
  }

  /** Draws and returns RGBA bytes, top row first. `clear` leaves the page see-through. */
  async draw({ clear = false, floor = true } = {}) {
    const { gl } = this
    this.floor.visible = floor
    this.scene.background = clear ? null : rgb(LOOKS[this.theme].page)
    gl.setClearColor(0, 0)
    gl.setRenderTarget(this.big)
    gl.render(this.scene, this.camera)
    gl.setRenderTarget(this.small)
    gl.render(this.flat, this.flatCamera)
    gl.setRenderTarget(null)
    const bytes = new Uint8Array(this.width * this.height * 4)
    await gl.readRenderTargetPixelsAsync(this.small, 0, 0, this.width, this.height, bytes)
    const row = this.width * 4, top = new Uint8Array(bytes.length)
    for (let y = 0; y < this.height; y++) top.set(bytes.subarray((this.height - 1 - y) * row, (this.height - y) * row), y * row)
    return top
  }
}

function place(mesh, { position, turn }) {
  mesh.position.copy(position)
  mesh.quaternion.copy(turn)
}

const UP = new THREE.Vector3(0, 1, 0)
function span(rod, a, b) {
  const line = b.clone().sub(a), length = line.length()
  rod.visible = length > 1e-4
  if (!rod.visible) return
  rod.scale.y = length
  rod.quaternion.setFromUnitVectors(UP, line.divideScalar(length))
  rod.position.copy(a).add(b).multiplyScalar(0.5)
}
