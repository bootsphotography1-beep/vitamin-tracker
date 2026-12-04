import {
  BoxGeometry,
  CanvasTexture,
  DirectionalLight,
  ExtrudeGeometry,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Shape,
  ShapeGeometry,
  SRGBColorSpace,
  WebGLRenderer,
} from "./assets/vendor/three-r187/three-landing.min.js";

const phoneHeight = 1956 / 900;
const radians = Math.PI / 180;

function roundedOutline(width, height, radius) {
  const x = width / 2;
  const y = height / 2;
  const shape = new Shape();
  shape.moveTo(-x + radius, -y);
  shape.lineTo(x - radius, -y);
  shape.quadraticCurveTo(x, -y, x, -y + radius);
  shape.lineTo(x, y - radius);
  shape.quadraticCurveTo(x, y, x - radius, y);
  shape.lineTo(-x + radius, y);
  shape.quadraticCurveTo(-x, y, -x, y - radius);
  shape.lineTo(-x, -y + radius);
  shape.quadraticCurveTo(-x, -y, -x + radius, -y);
  return shape;
}

function screenTexture(images) {
  const width = 512;
  const height = Math.round(width * phoneHeight);
  const inset = Math.round(width * .11);
  const atlas = document.createElement("canvas");
  atlas.width = width * images.length;
  atlas.height = height;

  const paint = atlas.getContext("2d");
  images.forEach((image, index) => {
    const x = index * width;
    paint.fillStyle = index === 0 ? "#252929" : "#f1f4f4";
    paint.fillRect(x, 0, width, height);
    paint.drawImage(image, 0, 0, image.naturalWidth, (height - inset) * image.naturalWidth / width,
      x, inset, width, height - inset);
  });

  const texture = new CanvasTexture(atlas);
  texture.colorSpace = SRGBColorSpace;
  texture.repeat.x = 1 / images.length;
  return texture;
}

function addPhone(parent, display) {
  const frameGeometry = new ExtrudeGeometry(roundedOutline(.974, phoneHeight - .026, .112), {
    depth: .078,
    bevelEnabled: true,
    bevelSize: .013,
    bevelThickness: .009,
    bevelSegments: 3,
    curveSegments: 7,
  });
  const back = new MeshStandardMaterial({ color: 0x161a1b, roughness: .72 });
  const rails = new MeshStandardMaterial({ color: 0x525b61, metalness: .32, roughness: .31 });
  const frame = new Mesh(frameGeometry, [back, rails]);
  frame.position.z = -.041;
  parent.add(frame);

  const glass = new Mesh(new ShapeGeometry(roundedOutline(.974, phoneHeight - .026, .112), 12),
    new MeshBasicMaterial({ color: 0x111617 }));
  glass.position.z = .047;
  parent.add(glass);

  const width = .938;
  const height = phoneHeight - .065;
  const panelGeometry = new ShapeGeometry(roundedOutline(width, height, .102), 12);
  const points = panelGeometry.getAttribute("position");
  const uv = panelGeometry.getAttribute("uv");
  for (let index = 0; index < points.count; index += 1) {
    uv.setXY(index, points.getX(index) / width + .5, points.getY(index) / height + .5);
  }
  const panel = new Mesh(panelGeometry, new MeshBasicMaterial({ map: display }));
  panel.position.z = .048;
  parent.add(panel);

  const island = new Mesh(new ShapeGeometry(roundedOutline(.224, .049, .024), 8), glass.material);
  island.position.set(0, height / 2 - .062, .049);
  parent.add(island);

  const switchMaterial = new MeshStandardMaterial({ color: 0x30383c, metalness: .2, roughness: .38 });
  const switchGeometry = new BoxGeometry(.014, .154, .034);
  for (const y of [.47, .26]) {
    const button = new Mesh(switchGeometry, switchMaterial);
    button.position.set(-.502, y, 0);
    parent.add(button);
  }
  const power = new Mesh(switchGeometry, switchMaterial);
  power.position.set(.502, .34, 0);
  power.scale.y = 1.4;
  parent.add(power);
}

function makeShadow() {
  const mask = document.createElement("canvas");
  mask.width = mask.height = 96;
  const paint = mask.getContext("2d");
  const fade = paint.createRadialGradient(48, 48, 3, 48, 48, 48);
  fade.addColorStop(0, "rgba(17, 20, 23, .26)");
  fade.addColorStop(.55, "rgba(17, 20, 23, .11)");
  fade.addColorStop(1, "rgba(17, 20, 23, 0)");
  paint.fillStyle = fade;
  paint.fillRect(0, 0, 96, 96);

  const map = new CanvasTexture(mask);
  map.colorSpace = SRGBColorSpace;
  return new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map, transparent: true, depthWrite: false }));
}

export function mountPhoneScene(depth, canvas, context, images) {
  const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  renderer.setClearColor(0, 0);

  const scene = new Scene();
  const camera = new PerspectiveCamera(36, 1, .1, 30);
  const pivot = new Group();
  const chassis = new Group();
  chassis.position.y = phoneHeight * .05;
  pivot.add(chassis);

  const display = screenTexture(images);
  display.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  addPhone(chassis, display);

  const shadow = makeShadow();
  const key = new DirectionalLight(0xffffff, 2.65);
  key.position.set(-3, 5, 4);
  const edge = new DirectionalLight(0xe6f0f5, 1.9);
  edge.position.set(4, -1, 1);
  scene.add(shadow, pivot, key, edge, new HemisphereLight(0xffffff, 0x484e52, 1.45));
  depth.append(canvas);

  return {
    resize(phoneWidth, perspective) {
      const width = canvas.clientWidth;
      const reserve = parseFloat(getComputedStyle(canvas).getPropertyValue("--phone-render-reserve")) || 0;
      const frameHeight = depth.clientHeight + reserve;
      if (!width || !frameHeight) return;
      // Keep the lower bezel in the buffer when the phone moves away from the footer.
      const overscan = Math.ceil(phoneWidth * phoneHeight * .55);
      const height = frameHeight + overscan;
      canvas.style.setProperty("--phone-overscan", `${overscan}px`);
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.75, Math.sqrt(1_350_000 / (width * height)));
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height, false);
      camera.fov = 2 * Math.atan(frameHeight / (2 * perspective)) / radians;
      camera.position.z = perspective / phoneWidth;
      camera.setViewOffset(width, frameHeight, 0, 0, width, height);
    },

    draw([x, y, pitch, yaw, roll, zoom], screenIndex) {
      pivot.position.set(x, -(y + .05) * phoneHeight, 0);
      pivot.rotation.set(-pitch * radians, yaw * radians, -roll * radians);
      pivot.scale.setScalar(zoom);
      display.offset.x = screenIndex / images.length;

      shadow.position.set(x + .085, pivot.position.y - .2, -.25);
      shadow.rotation.z = -roll * radians;
      shadow.scale.set(1.64 * zoom, (2.5 - pitch / 55) * zoom, 1);
      renderer.render(scene, camera);
    },

    dispose() {
      const geometries = new Set();
      const materials = new Set();
      scene.traverse((object) => {
        if (!object.isMesh) return;
        geometries.add(object.geometry);
        for (const material of [object.material].flat()) materials.add(material);
      });
      geometries.forEach((geometry) => geometry.dispose());
      materials.forEach((material) => material.dispose());
      display.dispose();
      shadow.material.map.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
