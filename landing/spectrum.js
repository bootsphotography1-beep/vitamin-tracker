import {
  CanvasTexture,
  Color,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderer,
} from "./assets/vendor/three-r187/three-landing.min.js";

// Soft fields of Mike's nutrient colours drifting on the paper ground. Left to right the
// ground runs Tide, carbs (amber), fat (coral); protein (blue) sits alone top right, so blue
// never meets coral and the field never turns violet. Where the colour is densest, and under
// the pointer, it breaks into a grid of glyphs that ends in 2 and 8.
const GLYPHS = [" ", "·", ":", "+", "=", "*", "2", "8"];
const CELL_CSS_PX = 15;

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  varying vec2 vUv;
  uniform vec2 uResolution;
  uniform float uTime;
  uniform float uProgress;
  uniform vec2 uPointer;
  uniform float uCell;
  uniform sampler2D uGlyphs;
  uniform float uGlyphCount;
  uniform vec3 uPaper;
  uniform vec3 uTide;
  uniform vec3 uProtein;
  uniform vec3 uCarbs;
  uniform vec3 uFat;

  float blob(vec2 p, vec2 centre, float radius) {
    vec2 d = p - centre;
    return exp(-dot(d, d) / (radius * radius));
  }

  float bayer2(vec2 a) {
    a = floor(a);
    return fract(dot(a, vec2(0.5, a.y * 0.75)));
  }

  float bayer4(vec2 a) {
    return bayer2(0.5 * a) * 0.25 + bayer2(a);
  }

  float hash(vec2 v) {
    return fract(sin(dot(v, vec2(12.9898, 78.233))) * 43758.5453);
  }

  // Colour of the field at a screen position, plus how far it has moved off the paper.
  vec4 fieldAt(vec2 fragCoord) {
    vec2 uv = fragCoord / uResolution;
    float aspect = uResolution.x / uResolution.y;
    vec2 p = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);
    float t = uTime * 0.07;
    float drift = (uProgress - 0.5) * 0.5;
    float wide = 0.5 * aspect;

    // A slow liquid warp of the plane itself.
    p += 0.045 * vec2(sin(p.y * 3.2 + t * 2.1), cos(p.x * 2.6 - t * 1.6));

    vec2 m = vec2((uPointer.x - 0.5) * aspect, uPointer.y - 0.5);
    vec2 cTide = vec2(-wide * 0.80 + 0.07 * cos(t * 1.05), -0.40 + drift * 0.4 + 0.05 * sin(t * 1.5));
    vec2 cCarbs = vec2(wide * 0.18 + 0.09 * sin(t * 0.9), -0.46 + drift * 0.5 + 0.05 * cos(t * 1.3));
    vec2 cFat = vec2(wide * 0.82 + 0.07 * cos(t * 1.2 + 2.0), -0.30 + drift * 0.6 + 0.06 * sin(t * 0.8));
    vec2 cProtein = vec2(wide * 0.92 + 0.05 * sin(t * 1.3), 0.46 - drift * 0.4 + 0.04 * cos(t * 1.1));

    // The pointer gently pulls the warm colours toward it.
    cCarbs += (m - cCarbs) * 0.12;
    cFat += (m - cFat) * 0.05;

    float wProtein = 0.42 * blob(p, cProtein, 0.30);
    float wTide = 0.55 * blob(p, cTide, 0.46);
    float wFat = 0.50 * blob(p, cFat, 0.40);
    float wCarbs = 0.58 * blob(p, cCarbs, 0.40);

    vec3 colour = uPaper;
    colour = mix(colour, uProtein, wProtein);
    colour = mix(colour, uTide, wTide);
    colour = mix(colour, uFat, wFat);
    colour = mix(colour, uCarbs, wCarbs);

    float density = clamp(wProtein + wTide + wFat + wCarbs, 0.0, 1.0);
    float lens = 1.0 - smoothstep(0.06, 0.30, distance(p, m));
    return vec4(colour, clamp(density * 1.1 + lens * 0.55, 0.0, 1.0));
  }

  void main() {
    vec4 here = fieldAt(gl_FragCoord.xy);
    vec3 colour = here.rgb;

    // Glyph grid: one glyph per cell, chosen from the density at the cell's centre.
    vec2 cell = floor(gl_FragCoord.xy / uCell);
    vec2 inCell = fract(gl_FragCoord.xy / uCell);
    float level = fieldAt((cell + 0.5) * uCell).a;
    float shimmer = hash(cell + floor(uTime * 2.0)) * 0.9 - 0.45;
    float visible = smoothstep(0.5, 0.86, level);
    float index = clamp(floor(level * (uGlyphCount - 1.0) + shimmer + 0.5), 0.0, uGlyphCount - 1.0);
    float mask = texture2D(uGlyphs, vec2((index + inCell.x) / uGlyphCount, inCell.y)).a;
    colour = mix(colour, colour * 0.66, mask * visible * 0.5);

    // Fine grain plus a light ordered dither, quantised to 40 steps per channel.
    float grain = hash(gl_FragCoord.xy + uTime) - 0.5;
    float threshold = bayer4(gl_FragCoord.xy) - 0.5;
    vec3 dithered = floor(colour * 40.0 + 0.5 + threshold) / 40.0;
    colour = mix(colour, dithered, 0.5) + grain * 0.012;

    gl_FragColor = vec4(colour, 1.0);
    #include <colorspace_fragment>
  }
`;

function drawGlyphs(canvas) {
  const size = 64;
  const paint = canvas.getContext("2d");
  paint.clearRect(0, 0, canvas.width, canvas.height);
  paint.fillStyle = "#fff";
  paint.textAlign = "center";
  paint.textBaseline = "middle";
  paint.font = `800 ${size * .7}px "Mike Inter", system-ui, sans-serif`;
  GLYPHS.forEach((glyph, index) => paint.fillText(glyph, index * size + size / 2, size / 2 + 2));
}

export function mountSpectrum(canvas, context) {
  const renderer = new WebGLRenderer({ canvas, context, antialias: false, alpha: false });
  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const atlas = document.createElement("canvas");
  atlas.width = 64 * GLYPHS.length;
  atlas.height = 64;
  drawGlyphs(atlas);
  const glyphs = new CanvasTexture(atlas);
  document.fonts?.load('800 45px "Mike Inter"').then(() => {
    drawGlyphs(atlas);
    glyphs.needsUpdate = true;
  }).catch(() => {});

  const uniforms = {
    uResolution: { value: new Vector2(1, 1) },
    uTime: { value: 0 },
    uProgress: { value: 0 },
    uPointer: { value: new Vector2(.7, .45) },
    uCell: { value: CELL_CSS_PX },
    uGlyphs: { value: glyphs },
    uGlyphCount: { value: GLYPHS.length },
    uPaper: { value: new Color("#f4f5f6") },
    uTide: { value: new Color("#5cc6cc") },
    uProtein: { value: new Color("#7fa6f0") },
    uCarbs: { value: new Color("#e9a75a") },
    uFat: { value: new Color("#f28a9c") },
  };
  const material = new ShaderMaterial({ vertexShader, fragmentShader, uniforms, depthTest: false, depthWrite: false });
  const geometry = new PlaneGeometry(2, 2);
  scene.add(new Mesh(geometry, material));

  return {
    resize(width, height) {
      if (!width || !height) return;
      // Sharp enough for the glyphs, capped at about 2.2 million fragments a frame.
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5, Math.sqrt(2_200_000 / (width * height)));
      renderer.setPixelRatio(ratio);
      renderer.setSize(width, height, false);
      renderer.getDrawingBufferSize(uniforms.uResolution.value);
      uniforms.uCell.value = Math.max(8, Math.round(CELL_CSS_PX * ratio));
    },

    render(time, progress, x, y) {
      uniforms.uTime.value = time;
      uniforms.uProgress.value = progress;
      uniforms.uPointer.value.set(x, y);
      renderer.render(scene, camera);
    },

    dispose() {
      geometry.dispose();
      material.dispose();
      glyphs.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
