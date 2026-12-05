import {
  AmbientLight, NoToneMapping, CanvasTexture, Color, DirectionalLight, ExtrudeGeometry, Float32BufferAttribute, Group, LineCurve3, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, NeutralToneMapping, PerspectiveCamera, PlaneGeometry,
  PMREMGenerator, QuadraticBezierCurve3, Quaternion, RoomEnvironment, Scene, Shape, ShapeGeometry, SphereGeometry,
  SRGBColorSpace, SVGLoader, TorusGeometry, TubeGeometry, Vector2, Vector3, WebGLRenderer, Box3, Path, toCreasedNormals,
  BoxGeometry, Euler,
  ShaderMaterial,
} from "./assets/vendor/three-r187/three-story.2.min.js";

/*
 * The scroll story in 3D: the phone, the app's score ring and Mike, in one scene.
 * World units are CSS pixels on the z = 0 plane (origin at the stage centre, y up), so the
 * DOM layers (captions, nutrient tiles, the signup tile) line up with what is drawn here.
 * Every pose is a pure function of the scroll progress p (0..1).
 */

export const T = {
  screenChat: 0.12, screenToday: 0.22, swipe: 0.018,
  liftStart: 0.27, liftEnd: 0.36, phoneGone: 0.37,
  spinStart: 0.30, spinEnd: 0.56,
  launchStart: 0.38, launchEnd: 0.50, flight: 0.035,
  fillStart: 0.52, fillEnd: 0.70,
  swipeOut: 0.70, swipeOutEnd: 0.76,
  walkStart: 0.72, walkEnd: 0.83, waveEnd: 0.87,
  hopEnd: 0.905, riseEnd: 0.975,
};

const RAD = Math.PI / 180;
const PHONE_H = 1956 / 900;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const span = (p, a, b) => clamp((p - a) / (b - a));
const smooth = (t) => t * t * (3 - 2 * t);

/* The app's tile curve, cubic-bezier(.2, .8, .2, 1), solved for y(x). */
export function tileEase(t) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const axis = (a, b, u) => 3 * a * (1 - u) * (1 - u) * u + 3 * b * (1 - u) * u * u + u * u * u;
  let lo = 0, hi = 1, u = t;
  for (let i = 0; i < 22; i += 1) { u = (lo + hi) / 2; if (axis(0.2, 0.2, u) < t) lo = u; else hi = u; }
  return axis(0.8, 1, u);
}

/* ---- the app's ring (src/components/ScoreRing3D.tsx) ---- */
export const RING = { outer: 124, inner: 96, gap: 3.2 * RAD, bevel: 1.5, tilt: 24 * RAD, minDepth: 8, maxDepth: 14, count: 28 };
const PALETTE = { missing: 0xd93036, mid: 0xc77a0a, accent: 0x1f9254 };
function mixHex(from, to, t) {
  const k = clamp(t);
  const ch = (s) => Math.round(((from >> s) & 255) + ((((to >> s) & 255) - ((from >> s) & 255)) * k));
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}
export function coverageColor(coverage) {
  const k = clamp(coverage);
  return k < 0.5 ? mixHex(PALETTE.missing, PALETTE.mid, k / 0.5) : mixHex(PALETTE.mid, PALETTE.accent, (k - 0.5) / 0.5);
}
export const launchAt = (i) => T.launchStart + (i / (RING.count - 1)) * (T.launchEnd - T.launchStart - T.flight);
const segmentAngle = (i) => Math.PI / 2 - (i + 0.5) * ((Math.PI * 2) / RING.count);

/* Where the app's ring sits on the Today capture (440 x 874 pt): centre (220, 401), outer radius 97 pt. */
const CAPTURE = { w: 440, h: 874, ringX: 220, ringY: 401, ringR: 97 };

/* ---------- geometry helpers (from the X ad world) ---------- */
function rrect(w, h, r, asPath) {
  const s = asPath ? new Path() : new Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h); s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}
function creased(geo) {
  const g = toCreasedNormals(geo.index ? geo.toNonIndexed() : geo, 0.5);
  const p = g.attributes.position, n = g.attributes.normal;
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1).sub(a); c.fromBufferAttribute(p, i + 2).sub(a); b.cross(c).normalize();
    if (Math.abs(b.z) > 0.9995) for (let k = 0; k < 3; k += 1) n.setXYZ(i + k, 0, 0, Math.sign(b.z));
  }
  return g;
}
const extrude = (shape, o) => creased(new ExtrudeGeometry(shape, Object.assign({ curveSegments: 14, bevelSegments: 3 }, o)));
function blobTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 128; const g = c.getContext("2d");
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, "rgba(0,0,0,1)"); r.addColorStop(0.45, "rgba(0,0,0,.55)"); r.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  return new CanvasTexture(c);
}

/* ---------- the phone (as the old hero's phone-scene.js) ---------- */
function buildPhone(screenMaterial) {
  const group = new Group();
  const frame = new Mesh(new ExtrudeGeometry(rrect(0.974, PHONE_H - 0.026, 0.112), { depth: 0.078, bevelEnabled: true, bevelSize: 0.013, bevelThickness: 0.009, bevelSegments: 3, curveSegments: 10 }),
    [new MeshStandardMaterial({ color: 0x161a1b, roughness: 0.6 }), new MeshStandardMaterial({ color: 0x525b61, metalness: 0.6, roughness: 0.3 })]);
  frame.position.z = -0.041;
  group.add(frame);
  const glass = new Mesh(new ShapeGeometry(rrect(0.974, PHONE_H - 0.026, 0.112), 12), new MeshBasicMaterial({ color: 0x111617 }));
  glass.position.z = 0.047;
  group.add(glass);
  const w = 0.938, h = PHONE_H - 0.065;
  const panelGeo = new ShapeGeometry(rrect(w, h, 0.102), 12);
  const pts = panelGeo.getAttribute("position"), uv = panelGeo.getAttribute("uv");
  for (let i = 0; i < pts.count; i += 1) uv.setXY(i, pts.getX(i) / w + 0.5, pts.getY(i) / h + 0.5);
  const panel = new Mesh(panelGeo, screenMaterial);
  panel.position.z = 0.048;
  group.add(panel);
  const island = new Mesh(new ShapeGeometry(rrect(0.224, 0.049, 0.024), 8), glass.material);
  island.position.set(0, h / 2 - 0.062, 0.049);
  group.add(island);
  const buttonMat = new MeshStandardMaterial({ color: 0x30383c, metalness: 0.5, roughness: 0.35 });
  const buttonGeo = new BoxGeometry(0.014, 0.154, 0.034);
  for (const y of [0.47, 0.26]) { const b = new Mesh(buttonGeo, buttonMat); b.position.set(-0.502, y, 0); group.add(b); }
  const power = new Mesh(buttonGeo, buttonMat); power.position.set(0.502, 0.34, 0); power.scale.y = 1.4; group.add(power);
  return { group, screen: { w, h } };
}

/* The phone's screen. Each capture is its own full-resolution, mipmapped texture (uploaded once,
   behind the loader); the app-style swipe between two screens, the status-bar strip and clearing
   the ring as it lifts off all happen in this small shader, so nothing is redrawn or re-uploaded
   while scrolling. Coordinates: x across the screen 0..1, y down from the top in screen widths. */
const SCREEN = { w: 0.938, h: PHONE_H - 0.065, inset: 0.11 };
const screenVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const screenFragment = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tA;
  uniform sampler2D tB;
  uniform float aspA;
  uniform float aspB;
  uniform float clearA;
  uniform float clearB;
  uniform float swipe;
  uniform float panelAspect;
  uniform float inset;
  uniform vec3 ring;

  // One capture on the screen. Above and below it, its own edge rows carry on (the app's background).
  // Once the ring has lifted off, the spot it sat in (ring, shadow and score) takes the background from
  // the same row of the capture, with a soft edge, so no seam can show. Both samples are taken on every
  // pixel (no branches before them), so mip selection stays clean right up to every edge.
  vec4 screenAt(sampler2D tex, float asp, float clearRing, vec2 p) {
    float y = p.y - inset;
    float v = clamp(1.0 - y / asp, 0.0, 1.0);
    vec4 c = texture2D(tex, vec2(p.x, v));
    vec4 side = texture2D(tex, vec2(0.02, v));
    vec2 centre = vec2(ring.x, ring.y + ring.z * 0.216);
    vec2 extent = vec2(ring.z * 1.32, ring.z * 1.41);
    float corner = ring.z * 0.4;
    vec2 q = abs(vec2(p.x, y) - centre) - (extent - corner);
    float sd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - corner;
    return mix(c, side, clearRing * (1.0 - smoothstep(-ring.z * 0.05, 0.0, sd)));
  }

  void main() {
    vec2 p = vec2(vUv.x, (1.0 - vUv.y) * panelAspect);
    float x = p.x + swipe;
    vec4 a = screenAt(tA, aspA, clearA, vec2(x, p.y));
    vec4 b = screenAt(tB, aspB, clearB, vec2(x - 1.0, p.y));
    gl_FragColor = x < 1.0 ? a : b;
    #include <colorspace_fragment>
  }
`;
function makeScreens(images, anisotropy) {
  const textures = images.map((img) => {
    const t = new CanvasTexture(img);
    t.colorSpace = SRGBColorSpace;
    t.anisotropy = anisotropy;
    return t;
  });
  const aspects = images.map((img) => img.naturalHeight / img.naturalWidth);
  const uniforms = {
    tA: { value: textures[0] }, tB: { value: textures[0] },
    aspA: { value: aspects[0] }, aspB: { value: aspects[0] },
    clearA: { value: 0 }, clearB: { value: 0 }, swipe: { value: 0 },
    panelAspect: { value: SCREEN.h / SCREEN.w }, inset: { value: SCREEN.inset },
    ring: { value: new Vector3(CAPTURE.ringX / CAPTURE.w, CAPTURE.ringY / CAPTURE.w, CAPTURE.ringR / CAPTURE.w) },
  };
  const material = new ShaderMaterial({ uniforms, vertexShader: screenVertex, fragmentShader: screenFragment, toneMapped: false });
  // where the app's ring sits on the Today screen, in the screen panel's local coordinates
  const ringLocal = {
    x: (CAPTURE.ringX / CAPTURE.w - 0.5) * SCREEN.w,
    y: SCREEN.h / 2 - (SCREEN.inset + CAPTURE.ringY / CAPTURE.w) * SCREEN.w,
    r: (CAPTURE.ringR / CAPTURE.w) * SCREEN.w,
  };
  return {
    material,
    textures,
    ringLocal,
    /* a swipe pushes the next screen in from the right, as the app does */
    show(a, b, t, clearRing) {
      const to = b ?? a;
      uniforms.tA.value = textures[a]; uniforms.aspA.value = aspects[a];
      uniforms.tB.value = textures[to]; uniforms.aspB.value = aspects[to];
      uniforms.swipe.value = b == null ? 0 : smooth(clamp(t));
      uniforms.clearA.value = clearRing && a === 2 ? 1 : 0;
      uniforms.clearB.value = clearRing && to === 2 ? 1 : 0;
    },
  };
}

/* ---------- the ring ---------- */
function buildRing() {
  const holder = new Group();       // placement (lifted off the phone, then staged)
  const tilt = new Group();         // the app's 24 degree tilt
  const spin = new Group();         // spin about the ring's own axis
  holder.add(tilt); tilt.add(spin);
  tilt.rotation.x = -RING.tilt;
  const step = (Math.PI * 2) / RING.count;
  const a0 = Math.PI / 2 - step + RING.gap / 2, a1 = Math.PI / 2 - RING.gap / 2;
  const shape = new Shape();
  shape.moveTo(RING.outer * Math.cos(a0), RING.outer * Math.sin(a0));
  shape.absarc(0, 0, RING.outer, a0, a1, false);
  shape.lineTo(RING.inner * Math.cos(a1), RING.inner * Math.sin(a1));
  shape.absarc(0, 0, RING.inner, a1, a0, true);
  shape.closePath();
  const bevelT = 0.15;
  const geo = new ExtrudeGeometry(shape, { depth: 1, bevelEnabled: true, bevelThickness: bevelT, bevelSize: RING.bevel, bevelOffset: -RING.bevel, bevelSegments: 2, curveSegments: 6 });
  geo.translate(0, 0, bevelT);
  const segs = [];
  for (let i = 0; i < RING.count; i += 1) {
    const top = new MeshStandardMaterial({ color: coverageColor(0), metalness: 0.05, roughness: 0.5 });
    const side = new MeshStandardMaterial({ color: 0x772a2c, emissive: 0x772a2c, emissiveIntensity: 0.35, metalness: 0.05, roughness: 0.7 });
    const mesh = new Mesh(geo, [top, side]);
    mesh.rotation.z = -i * step;
    mesh.scale.z = RING.minDepth / (1 + 2 * bevelT);
    spin.add(mesh);
    segs.push({ mesh, top, side });
  }
  return { holder, tilt, spin, segs };
}

/* ---------- Mike (from the mascot SVG, as the X ad's buildMike), with hip pivots for walking ---------- */
/* The mascot SVG (assets/brand/mike-3d.svg), inlined so Mike needs no extra request. */
const MASCOT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="86 49 388 412" overflow="visible"><g id="x-fig"><g id="x-legs"><g id="x-leg-l" style="transform-origin:268px 370px"><path d="M268 368 Q262 400 248 430" fill="none" stroke="#102B3F" stroke-width="17" stroke-linecap="round"/><path d="M265 425 Q253 417 240 421 Q218 425 216 442 Q216 455 233 456 H267 Q280 456 280 444 Q279 433 265 425 Z" fill="#102B3F"/><path d="M228 443 H266" fill="none" stroke="#8BBBAA" stroke-width="4.5" stroke-linecap="round"/></g><g id="x-leg-r" style="transform-origin:294px 370px"><path d="M294 368 Q300 400 314 430" fill="none" stroke="#102B3F" stroke-width="17" stroke-linecap="round"/><path d="M297 425 Q309 417 322 421 Q344 425 346 442 Q346 455 329 456 H295 Q282 456 282 444 Q283 433 297 425 Z" fill="#102B3F"/><path d="M296 443 H334" fill="none" stroke="#8BBBAA" stroke-width="4.5" stroke-linecap="round"/></g></g><g id="x-arm-l" style="transform-origin:152px 288px"><path d="M152 288 Q126 306 113 331" fill="none" stroke="#102B3F" stroke-width="13" stroke-linecap="round"/><path d="M101 332 a11 12 0 1 0 22 0 a11 12 0 1 0 -22 0 Z" fill="#102B3F"/></g><g id="x-arm-r" style="transform-origin:411px 302px"><path d="M411 302 Q437 313 448 336" fill="none" stroke="#102B3F" stroke-width="13" stroke-linecap="round"/><path d="M437 338 a11 12 0 1 0 22 0 a11 12 0 1 0 -22 0 Z" fill="#102B3F"/></g><g id="x-body"><defs><linearGradient id="x-grad" gradientUnits="userSpaceOnUse" x1="144" y1="0" x2="419" y2="0"><stop offset="0" stop-color="#31DEB6"/><stop offset=".5" stop-color="#6FE998"/><stop offset="1" stop-color="#AFF36A"/></linearGradient><linearGradient id="x-shade" x1="0" y1="0" x2="0" y2="1"><stop offset=".55" stop-color="#0B3B33" stop-opacity="0"/><stop offset="1" stop-color="#0B3B33" stop-opacity=".12"/></linearGradient></defs><path id="x-m" d="M144 357 V215 C144 152 180 118 226 118 C252 118 270 127 281 142 C292 127 310 118 336 118 C382 118 419 152 419 215 V357 A31 31 0 0 1 357 357 V319 A23.5 23.5 0 0 0 310 319 V355 A29 29 0 0 1 252 355 V319 A23 23 0 0 0 206 319 V357 A31 31 0 0 1 144 357 Z" fill="url(#x-grad)"/><path d="M144 357 V215 C144 152 180 118 226 118 C252 118 270 127 281 142 C292 127 310 118 336 118 C382 118 419 152 419 215 V357 A31 31 0 0 1 357 357 V319 A23.5 23.5 0 0 0 310 319 V355 A29 29 0 0 1 252 355 V319 A23 23 0 0 0 206 319 V357 A31 31 0 0 1 144 357 Z" fill="url(#x-shade)"/></g><g id="x-sprout" style="transform-origin:339px 126px"><path d="M339 126 Q343 97 324 78" fill="none" stroke="#38A95B" stroke-width="8" stroke-linecap="round"/><path d="M332 104 C306 101 294 81 299 57 C323 58 343 77 332 104 Z" fill="#38A95B"/><path d="M340 112 C344 89 364 73 389 78 C389 100 367 114 340 112 Z" fill="#69C94B"/></g><g id="x-glasses"><path d="M193 218 L185 212 M367 218 L378 212 M263 220 Q280 208 296 220" fill="none" stroke="#102B3F" stroke-width="9" stroke-linecap="round"/><g fill="#FFFDF2" stroke="#102B3F" stroke-width="9"><ellipse cx="231" cy="220" rx="33" ry="31"/><ellipse cx="330" cy="220" rx="33" ry="31"/></g></g><g><path d="M200 261 a13 8 0 1 0 26 0 a13 8 0 1 0 -26 0 Z" fill="#FF8C86"/><path d="M334 261 a13 8 0 1 0 26 0 a13 8 0 1 0 -26 0 Z" fill="#FF8C86"/></g><g id="x-eyes" style="transform-origin:280px 224px"><path d="M220 224 a11 17 0 1 0 22 0 a11 17 0 1 0 -22 0 Z" fill="#102B3F"/><path d="M230.6 218 a3.4 3.4 0 1 0 6.8 0 a3.4 3.4 0 1 0 -6.8 0 Z" fill="#FFFDF2"/><path d="M318 224 a11 17 0 1 0 22 0 a11 17 0 1 0 -22 0 Z" fill="#102B3F"/><path d="M328.6 218 a3.4 3.4 0 1 0 6.8 0 a3.4 3.4 0 1 0 -6.8 0 Z" fill="#FFFDF2"/></g><g id="x-mouth"><path d="M254 259 Q281 269 307 258 Q304 289 281 292 Q258 289 254 259 Z" fill="#102B3F"/><path d="M269 284 Q281 277 293 284 Q281 293 269 284 Z" fill="#FF8C86"/></g></g></svg>`;
const MK = { cx: 281, cy: 255 };
function buildMike(svgText, envMap) {
  const root = new Group();
  const P2 = (v) => new Vector2(v.x - MK.cx, -(v.y - MK.cy));
  const flip = (shapes) => shapes.map((sh) => { const ex = sh.extractPoints(16), s = new Shape(ex.shape.map(P2)); s.holes = ex.holes.map((h) => new Path(h.map(P2))); return s; });
  const data = new SVGLoader().parse(svgText);
  // Standard materials (not physical/clearcoat): far quicker to compile on phones, same toy gloss with the room light.
  const std = (o) => new MeshStandardMaterial(Object.assign({ envMap, envMapIntensity: 1, metalness: 0 }, o));
  const navy = std({ color: "#0F2536", roughness: 0.34 });
  const cream = std({ color: "#FFFDF2", roughness: 0.18 });
  const pink = std({ color: "#FF8C86", roughness: 0.55 });
  const leafA = std({ color: "#2E9C50", roughness: 0.45 }), leafB = std({ color: "#58BE3E", roughness: 0.45 });
  const sole = std({ color: "#8BBBAA", roughness: 0.5 });
  const bodyM = std({ vertexColors: true, color: "#ffffff", roughness: 0.24, envMapIntensity: 1.15 });
  const DEP = 70, BT = 18, FRONT = DEP / 2 + BT;
  const parts = { arms: {}, legs: {}, eyes: null, sprout: null };
  const at = (x, y, z = 0) => new Vector3(x - MK.cx, -(y - MK.cy), z);
  const tube = (pts, r, mat, z) => {
    const v = pts.map((p) => at(p[0], p[1], z));
    const curve = v.length === 3 ? new QuadraticBezierCurve3(...v) : new LineCurve3(...v);
    const m = new Mesh(new TubeGeometry(curve, 16, r, 10, false), mat);
    for (const e of [v[0], v[v.length - 1]]) { const cap = new Mesh(new SphereGeometry(r, 14, 10), mat); cap.position.copy(e); m.add(cap); }
    return m;
  };
  const pivot = (x, y, z = 0) => { const g = new Group(); g.position.copy(at(x, y, z)); return g; };
  const inPivot = (g, m) => { m.position.sub(g.position); g.add(m); return m; };
  parts.legs.l = pivot(268, 368); parts.legs.r = pivot(294, 368);
  root.add(parts.legs.l, parts.legs.r);
  for (const p of data.paths) {
    const node = p.userData.node, gid = (node.closest && node.closest("g[id]") && node.closest("g[id]").id) || "", fill = (p.userData.style.fill || "").toUpperCase();
    if (node.id === "x-m") {
      const geo = extrude(flip(SVGLoader.createShapes(p)), { depth: DEP, bevelThickness: BT, bevelSize: 15, bevelOffset: -15, bevelSegments: 4 });
      geo.translate(0, 0, -DEP / 2);
      const pos = geo.attributes.position, cols = [], c = new Color(), a = new Color().setRGB(0.192, 0.871, 0.714, SRGBColorSpace),
        mid = new Color().setRGB(0.435, 0.914, 0.596, SRGBColorSpace), b = new Color().setRGB(0.686, 0.953, 0.416, SRGBColorSpace);
      for (let i = 0; i < pos.count; i += 1) {
        const u = clamp((pos.getX(i) + MK.cx - 144) / 275);
        c.copy(u < 0.5 ? a : mid).lerp(u < 0.5 ? mid : b, u < 0.5 ? u * 2 : (u - 0.5) * 2);
        cols.push(c.r, c.g, c.b);
      }
      geo.setAttribute("color", new Float32BufferAttribute(cols, 3));
      root.add(new Mesh(geo, bodyM));
    } else if (gid === "x-sprout" && /#/.test(fill)) {
      if (!parts.sprout) { parts.sprout = pivot(339, 126); root.add(parts.sprout); }
      const isL = fill === "#38A95B";
      const leaf = new Mesh(extrude(flip(SVGLoader.createShapes(p)), { depth: 5, bevelThickness: 2.5, bevelSize: 2, bevelSegments: 3 }), isL ? leafA : leafB);
      leaf.geometry.translate(0, 0, -2.5);
      const lg = new Group(); lg.add(leaf);
      const pv = at(isL ? 330 : 342, isL ? 104 : 112);
      leaf.position.sub(pv); lg.position.copy(pv); lg.rotation.y = isL ? 0.55 : -0.55; lg.rotation.x = isL ? -0.15 : 0.12;
      inPivot(parts.sprout, lg);
    } else if (gid === "x-glasses" && fill === "#FFFDF2") {
      const lens = new Mesh(extrude(flip(SVGLoader.createShapes(p)), { depth: 2, bevelThickness: 3, bevelSize: 2.5, bevelSegments: 3 }), cream);
      lens.position.z = FRONT - 1; root.add(lens);
    } else if (gid === "x-eyes") {
      if (!parts.eyes) { parts.eyes = pivot(280, 224); root.add(parts.eyes); }
      const hi = fill === "#FFFDF2";
      const e = new Mesh(extrude(flip(SVGLoader.createShapes(p)), { depth: 1.5, bevelThickness: hi ? 1.2 : 2, bevelSize: hi ? 0.8 : 1.6, bevelSegments: 3 }), hi ? cream : navy);
      e.position.z = FRONT + (hi ? 9.5 : 5.5); inPivot(parts.eyes, e);
    } else if (gid === "x-mouth") {
      const tongue = fill === "#FF8C86";
      const m = new Mesh(extrude(flip(SVGLoader.createShapes(p)), { depth: 1.5, bevelThickness: 1.5, bevelSize: 1.2, bevelSegments: 3 }), tongue ? pink : navy);
      m.position.z = FRONT + (tongue ? 3.2 : 0.4); root.add(m);
    } else if (fill === "#FF8C86") {
      const ch = new Mesh(extrude(flip(SVGLoader.createShapes(p)), { depth: 1, bevelThickness: 1.5, bevelSize: 1.5, bevelSegments: 3 }), pink);
      ch.position.z = FRONT; root.add(ch);
    } else if ((gid === "x-leg-l" || gid === "x-leg-r") && fill === "#102B3F") {
      const shoe = new Mesh(extrude(flip(SVGLoader.createShapes(p)), { depth: 22, bevelThickness: 6, bevelSize: 5, bevelOffset: -5, bevelSegments: 4 }), navy);
      shoe.geometry.translate(0, 0, -11); shoe.position.z = 6;
      inPivot(gid === "x-leg-l" ? parts.legs.l : parts.legs.r, shoe);
    }
  }
  for (const cx of [231, 330]) { const t = new Mesh(new TorusGeometry(33, 4.6, 14, 56), navy); t.scale.set(1, 31 / 33, 1.2); t.position.copy(at(cx, 220, FRONT + 4)); root.add(t); }
  root.add(tube([[263, 220], [280, 208], [296, 220]], 4.5, navy, FRONT + 4));
  root.add(tube([[193, 218], [185, 212]], 4.5, navy, FRONT + 2)); root.add(tube([[367, 218], [378, 212]], 4.5, navy, FRONT + 2));
  if (parts.sprout) inPivot(parts.sprout, tube([[339, 126], [343, 97], [324, 78]], 4, leafA, 0));
  for (const [id, sx, sy, cx2, cy2, ex, ey, hx, hy] of [["l", 152, 288, 126, 306, 113, 331, 112, 332], ["r", 411, 302, 437, 313, 448, 336, 448, 338]]) {
    const pv = pivot(sx, sy); root.add(pv); parts.arms[id] = pv;
    inPivot(pv, tube([[sx, sy], [cx2, cy2], [ex, ey]], 6.5, navy, 0));
    const hand = new Mesh(new SphereGeometry(11, 20, 14), navy); hand.scale.set(1, 12 / 11, 0.95); hand.position.copy(at(hx, hy)); inPivot(pv, hand);
    parts.arms[id + "Hand"] = hand;
  }
  inPivot(parts.legs.l, tube([[268, 368], [262, 400], [248, 430]], 8.5, navy, 0));
  inPivot(parts.legs.r, tube([[294, 368], [300, 400], [314, 430]], 8.5, navy, 0));
  inPivot(parts.legs.l, tube([[228, 443], [266, 443]], 2.4, sole, 18));
  inPivot(parts.legs.r, tube([[296, 443], [334, 443]], 2.4, sole, 18));
  const box = new Box3().setFromObject(root);
  return { root, parts, height: box.max.y - box.min.y, feet: box.min.y, top: box.max.y, width: box.max.x - box.min.x };
}

/* ---------- layout ---------- */
/* H is the whole stage (the large viewport, so nothing is cut off behind a browser toolbar);
   S is the part that is always visible (the small viewport). Content is placed inside S,
   whose centre sits (H - S) / 2 above the stage centre. */
function layoutFor(W, H, S = H) {
  const narrow = W < 760;
  const c = (H - S) / 2;
  if (narrow) {
    const phoneH = Math.min(S * 0.56, W * 1.25);
    return {
      narrow, W, H, S,
      phone: { x: 0, y: c - S * 0.14, w: phoneH / PHONE_H },
      ring: { x: 0, y: c - S * 0.1, r: Math.min(W * 0.36, S * 0.2) },
      mike: { h: Math.min(S * 0.27, W * 0.6), groundY: c - S * 0.5 + S * 0.12, stopX: 0 },
    };
  }
  const phoneH = S * 0.74;
  const right = W * 0.22;
  return {
    narrow, W, H, S,
    phone: { x: right, y: c - S * 0.015, w: phoneH / PHONE_H },
    ring: { x: right, y: c, r: Math.min(S * 0.24, W * 0.15) },
    mike: { h: Math.min(S * 0.3, 320), groundY: c - S * 0.5 + S * 0.11, stopX: W * 0.16 },
  };
}

/* ---------- mount ---------- */
export async function mountStory(canvas, context, { screens: screenUrls, onProgress = () => {} }) {
  const loadImage = (src) => new Promise((resolve, reject) => { const img = new Image(); img.decoding = "async"; img.onload = () => resolve(img); img.onerror = reject; img.src = src; });
  const images = await Promise.all(screenUrls.map(loadImage));
  await Promise.all(images.map((img) => img.decode?.().catch(() => {})));
  onProgress(0.45);
  const svgText = MASCOT;

  const renderer = new WebGLRenderer({ canvas, context, antialias: true, alpha: true });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = NeutralToneMapping;
  renderer.outputColorSpace = SRGBColorSpace;
  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  scene.environment = env;
  const key = new DirectionalLight(0xffffff, 2); key.position.set(-700, 950, 1150);
  const rim = new DirectionalLight(0xffffff, 1.2); rim.position.set(900, 520, -700);
  scene.add(key, rim);
  const camera = new PerspectiveCamera(30, 1, 10, 20000);

  onProgress(0.55);
  const screens = makeScreens(images, renderer.capabilities.getMaxAnisotropy());
  const phone = buildPhone(screens.material);
  const phoneRoot = new Group(); phoneRoot.add(phone.group); scene.add(phoneRoot);
  // The ring is lit exactly as the app lights it (ScoreRing3D.tsx), in its own pass without tone mapping.
  const ringScene = new Scene();
  const ringKey = new DirectionalLight(0xffffff, 1.35); ringKey.position.set(-180, 220, 280);
  const ringFill = new DirectionalLight(0xffffff, 0.55); ringFill.position.set(20, -60, 320);
  ringScene.add(new AmbientLight(0xffffff, 1.0), ringKey, ringFill);
  const ring = buildRing(); ringScene.add(ring.holder);
  const mike = buildMike(svgText, env);
  onProgress(0.7);
  const mikeRoot = new Group(); const mikeTurn = new Group();
  mikeRoot.add(mikeTurn); mikeTurn.add(mike.root); scene.add(mikeRoot);
  const shadowMat = new MeshBasicMaterial({ map: blobTexture(), color: 0x0d2420, transparent: true, depthWrite: false, opacity: 0.18 });
  const shadow = new Mesh(new PlaneGeometry(1, 1), shadowMat); shadow.renderOrder = -1; scene.add(shadow);

  let L = layoutFor(1, 1);
  const tmpV = new Vector3(), tmpS = new Vector3();

  /* ---- phone pose ---- */
  function phonePose(p) {
    // it starts out of frame and slides in from the right, turning to face you as you scroll
    // (an ease-out, so the slide follows the scroll and settles softly)
    const enter = 1 - (1 - span(p, 0, 0.09)) ** 3;
    const offX = L.W / 2 + L.phone.w * 1.15 - L.phone.x;
    const yaw = lerp(-100, -6, enter) + Math.sin(p * 22) * 2.5 * span(p, 0.085, 0.12) * (1 - span(p, 0.2, 0.27));
    const pitch = lerp(16, 4, enter);
    const roll = lerp(14, 0, enter);
    const away = span(p, T.liftStart + 0.02, T.phoneGone);
    const drop = away * away;
    return {
      x: L.phone.x + offX * (1 - enter), y: L.phone.y - drop * (L.H * 0.9), z: 0,
      rx: (pitch + drop * 28) * RAD, ry: yaw * RAD, rz: (roll - drop * 10) * RAD,
      s: L.phone.w * lerp(1, 0.94, span(p, 0.2, T.liftStart)),
      visible: p < T.phoneGone,
    };
  }
  function applyPhone(p) {
    const pose = phonePose(p);
    phoneRoot.position.set(pose.x, pose.y, pose.z);
    phoneRoot.rotation.set(pose.rx, pose.ry, pose.rz);
    phoneRoot.scale.setScalar(pose.s);
    phoneRoot.visible = pose.visible;
    phoneRoot.updateMatrixWorld(true);
    // which screen, and the swipes between them
    const a = p < T.screenChat ? 0 : p < T.screenToday ? 1 : 2;
    let t = 0, from = a, to = null;
    if (p >= T.screenChat && p < T.screenChat + T.swipe) { from = 0; to = 1; t = span(p, T.screenChat, T.screenChat + T.swipe); }
    if (p >= T.screenToday && p < T.screenToday + T.swipe) { from = 1; to = 2; t = span(p, T.screenToday, T.screenToday + T.swipe); }
    screens.show(from, to, t, p >= T.liftStart);
  }

  /* ---- ring pose: lifted straight off the phone's Today screen, then staged and spun ---- */
  const liftStart = { pos: new Vector3(), quat: new Quaternion(), scale: 1 };
  function ringStartFromPhone(p) {
    const pose = phonePose(p);
    const m = new Group();
    m.position.set(pose.x, pose.y, pose.z); m.rotation.set(pose.rx, pose.ry, pose.rz); m.scale.setScalar(pose.s);
    const inner = new Group(); m.add(inner);
    inner.position.set(screens.ringLocal.x, screens.ringLocal.y, 0.06);
    inner.scale.setScalar(screens.ringLocal.r / RING.outer);
    m.updateMatrixWorld(true);
    inner.matrixWorld.decompose(liftStart.pos, liftStart.quat, tmpS);
    liftStart.scale = tmpS.x;
  }
  let liftReady = false;
  function ringPose(p) {
    const lift = tileEase(span(p, T.liftStart, T.liftEnd));
    if (!liftReady) { ringStartFromPhone(T.liftStart); liftReady = true; }
    const endPos = new Vector3(L.ring.x, L.ring.y, 40);
    const endQuat = new Quaternion().setFromEuler(new Euler(10 * RAD, 0, 0));
    const pos = liftStart.pos.clone().lerp(endPos, lift);
    pos.z += Math.sin(lift * Math.PI) * 60;
    const quat = liftStart.quat.clone().slerp(endQuat, lift);
    const scale = lerp(liftStart.scale, L.ring.r / RING.outer, lift);
    const spin = -Math.PI * 2 * 1.75 * tileEase(span(p, T.spinStart, T.spinEnd));
    const fade = span(p, T.launchEnd + 0.01, T.launchEnd + 0.04);
    return { pos, quat, scale, spin, visible: p >= T.liftStart && fade < 1 };
  }
  function applyRing(p) {
    const pose = ringPose(p);
    ring.holder.visible = pose.visible;
    ring.holder.position.copy(pose.pos);
    ring.holder.quaternion.copy(pose.quat);
    ring.holder.scale.setScalar(pose.scale);
    ring.spin.rotation.z = pose.spin;
    ring.segs.forEach((seg, i) => { seg.mesh.visible = p < launchAt(i); });
  }
  /* Screen position of segment i's top face at progress p (CSS px from the stage's top-left). */
  function segmentScreen(i, p) {
    const pose = ringPose(p);
    const a = segmentAngle(i) + pose.spin;
    const r = (RING.outer + RING.inner) / 2;
    const local = new Vector3(r * Math.cos(a), r * Math.sin(a), RING.minDepth);
    local.applyEuler(new Euler(-RING.tilt, 0, 0));
    local.multiplyScalar(pose.scale).applyQuaternion(pose.quat).add(pose.pos);
    const v = local.project(camera);
    const sizeAt = (pose.scale * (RING.outer - RING.inner)) * (camera.position.z / Math.max(1, camera.position.z - local.z));
    return { x: (v.x + 1) / 2 * L.W, y: (1 - v.y) / 2 * L.H, size: sizeAt };
  }

  /* ---- Mike: walks in from the left, waves, ducks below the edge, then lifts the signup tile ---- */
  const mikeScale = () => L.mike.h / mike.height;
  function applyMike(p, tile) {
    const s = mikeScale();
    const feetOffset = -mike.feet * s;
    const visible = p >= T.walkStart - 0.01;
    mikeRoot.visible = visible;
    shadow.visible = visible;
    if (!visible) return;
    const legs = mike.parts.legs, arms = mike.parts.arms;
    legs.l.rotation.set(0, 0, 0); legs.r.rotation.set(0, 0, 0); legs.l.position.y = legs.l.userData.y0 ?? (legs.l.userData.y0 = legs.l.position.y);
    legs.r.position.y = legs.r.userData.y0 ?? (legs.r.userData.y0 = legs.r.position.y);
    arms.l.rotation.set(0, 0, 0); arms.r.rotation.set(0, 0, 0);
    mike.root.rotation.set(0, 0, 0); mike.root.position.set(0, 0, 0);
    const startX = -L.W / 2 - mike.width * s * 0.7;
    let x, y = L.mike.groundY + feetOffset, yaw = 0, groundShadow = 1;
    if (p < T.walkEnd) {
      // walk: steps locked to the distance travelled, a waddle and a bob
      const w = span(p, T.walkStart, T.walkEnd);
      const e = 1 - (1 - w) * (1 - w);
      x = lerp(startX, L.mike.stopX, e);
      const stride = L.mike.h * 0.42;
      const phase = ((x - startX) / stride) * Math.PI;
      const step = Math.sin(phase);
      legs.l.rotation.x = step * 0.5; legs.r.rotation.x = -step * 0.5;
      legs.l.position.y = legs.l.userData.y0 + Math.max(0, step) * 10; legs.r.position.y = legs.r.userData.y0 + Math.max(0, -step) * 10;
      arms.l.rotation.x = -step * 0.45; arms.r.rotation.x = step * 0.45;
      mike.root.rotation.z = step * 0.06;
      y += Math.abs(Math.cos(phase)) * L.mike.h * 0.035;
      yaw = lerp(0.5, 0, span(w, 0.86, 1));
    } else if (p < T.waveEnd) {
      // hello: the right arm waves
      x = L.mike.stopX;
      const w = span(p, T.walkEnd, T.waveEnd);
      const raise = smooth(span(w, 0, 0.22)) * (1 - smooth(span(w, 0.85, 1)));
      arms.r.rotation.z = raise * (1.95 + Math.sin(w * Math.PI * 7) * 0.32);
      arms.r.rotation.y = -0.55 * raise;
      mike.parts.sprout && (mike.parts.sprout.rotation.z = Math.sin(w * Math.PI * 4) * 0.12);
    } else if (p < T.hopEnd) {
      // a little hop, then down below the bottom edge
      x = L.mike.stopX;
      const w = span(p, T.waveEnd, T.hopEnd);
      const up = Math.sin(Math.min(w, 0.35) / 0.35 * Math.PI / 2) * L.mike.h * 0.18;
      const fall = w > 0.35 ? ((w - 0.35) / 0.65) ** 2 * (L.H * 0.5 + L.mike.h * 1.6) : 0;
      y += up - fall;
      arms.l.rotation.z = -1.2 * smooth(w); arms.r.rotation.z = 1.2 * smooth(w);
      groundShadow = 1 - smooth(span(w, 0.3, 0.6));
    } else {
      // behind the tile, lifting it by its top edge: head and hands peek over
      groundShadow = 0;
      x = tile ? tile.cx - L.W / 2 : L.mike.stopX;
      // hands out at his sides, just past the M, gripping the tile's top edge beside his face
      arms.r.rotation.set(0, -0.35, 1.34);
      arms.l.rotation.set(0, 0.35, -1.1);
      mikeRoot.position.set(0, 0, 0); mikeTurn.rotation.y = 0; mikeRoot.scale.setScalar(s);
      mikeRoot.updateMatrixWorld(true);
      const hy = Math.max(mike.parts.arms.lHand.getWorldPosition(tmpV).y, mike.parts.arms.rHand.getWorldPosition(tmpV).y);
      const edge = tile ? L.H / 2 - tile.top : -L.H;
      y = edge - hy + 9;
    }
    mikeRoot.position.set(x, y, 0);
    mikeRoot.scale.setScalar(s);
    mikeTurn.rotation.y = yaw;
    shadow.visible = groundShadow > 0.01;
    shadow.position.set(x, L.mike.groundY - 4, -30);
    shadow.rotation.x = -Math.PI / 2 + 0.25;
    shadow.scale.set(mike.width * s * 0.9, mike.width * s * 0.3, 1);
    shadowMat.opacity = 0.18 * groundShadow;
  }

  function resize(W, H, S) {
    L = layoutFor(W, H, S);
    liftReady = false;
    // full device resolution (up to 3x) within a 6-megapixel budget
    const ratio = Math.min(window.devicePixelRatio || 1, 3, Math.sqrt(6_000_000 / Math.max(1, W * H)));
    renderer.setPixelRatio(ratio);
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.fov = 30;
    camera.position.set(0, 0, (H / 2) / Math.tan(15 * RAD));
    camera.near = 10; camera.far = camera.position.z * 4;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  }

  function render(p, tile) {
    applyPhone(p);
    applyRing(p);
    applyMike(p, tile);
    renderer.autoClear = true;
    renderer.toneMapping = NeutralToneMapping;
    renderer.render(scene, camera);
    if (ring.holder.visible) {
      renderer.autoClear = false;
      renderer.clearDepth();
      renderer.toneMapping = NoToneMapping;
      renderer.render(ringScene, camera);
    }
  }

  /* Compile every shader and upload every mesh before the canvas shows, so nothing compiles mid-scroll. */
  async function warm(W, H, S) {
    resize(W, H, S);
    const all = [phoneRoot, ring.holder, mikeRoot, shadow];
    all.forEach((o) => { o.visible = true; o.traverse((c) => { c.visible = true; }); });
    renderer.toneMapping = NeutralToneMapping;
    if (renderer.compileAsync) await renderer.compileAsync(scene, camera); else renderer.compile(scene, camera);
    onProgress(0.85);
    renderer.toneMapping = NoToneMapping;
    if (renderer.compileAsync) await renderer.compileAsync(ringScene, camera); else renderer.compile(ringScene, camera);
    screens.textures.forEach((t) => renderer.initTexture(t));
    for (const p of [0.1, 0.17, 0.3, 0.45, 0.8, 0.86, 0.95, 0]) render(p, { top: H * 0.6, cx: W / 2 });
    onProgress(1);
  }

  return { resize, render, warm, segmentScreen, T, layout: () => L };
}
