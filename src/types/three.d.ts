/* Minimal local typings for three@0.187.0.
 *
 * This revision of three ships JavaScript only (no bundled declarations) and
 * @types/three is intentionally NOT installed — the 3D ring needs only a small
 * corner of the library, so the surface below is declared locally. Keep this
 * file in sync with the imports in ScoreRing3D.tsx. */

declare module "three" {
  export const AdditiveBlending: number;
  export const DoubleSide: number;

  export class Color {
    constructor(hex?: number | string);
    r: number;
    g: number;
    b: number;
    set(hex: number | string): this;
    setHex(hex: number): this;
    copy(color: Color): this;
    clone(): Color;
    lerp(color: Color, alpha: number): this;
    multiplyScalar(scalar: number): this;
    getHex(): number;
  }

  export class Vector3 {
    constructor(x?: number, y?: number, z?: number);
    x: number;
    y: number;
    z: number;
    set(x: number, y: number, z: number): this;
  }

  export class Euler {
    x: number;
    y: number;
    z: number;
    set(x: number, y: number, z: number): this;
  }

  export class Object3D {
    position: Vector3;
    rotation: Euler;
    scale: Vector3;
    visible: boolean;
    userData: Record<string, unknown>;
    children: Object3D[];
    add(...objects: Object3D[]): this;
    remove(...objects: Object3D[]): this;
    traverse(callback: (object: Object3D) => void): void;
  }

  export class Scene extends Object3D {
    constructor();
    background: Color | null;
  }

  export class Group extends Object3D {
    constructor();
  }

  export class PerspectiveCamera extends Object3D {
    constructor(fov?: number, aspect?: number, near?: number, far?: number);
    fov: number;
    aspect: number;
    near: number;
    far: number;
    updateProjectionMatrix(): void;
    lookAt(x: number, y: number, z: number): void;
  }

  export class Shape {
    constructor();
    moveTo(x: number, y: number): this;
    lineTo(x: number, y: number): this;
    absarc(x: number, y: number, radius: number, startAngle: number, endAngle: number, clockwise: boolean): this;
    closePath(): this;
  }

  export class BufferGeometry {
    dispose(): void;
  }

  export class ExtrudeGeometry extends BufferGeometry {
    constructor(
      shape: Shape,
      options?: {
        depth?: number;
        bevelEnabled?: boolean;
        bevelThickness?: number;
        bevelSize?: number;
        bevelOffset?: number;
        bevelSegments?: number;
        curveSegments?: number;
      },
    );
  }

  export class CircleGeometry extends BufferGeometry {
    constructor(radius?: number, segments?: number);
  }

  export class Material {
    color: Color;
    opacity: number;
    transparent: boolean;
    depthWrite: boolean;
    dispose(): void;
  }

  export class MeshStandardMaterial extends Material {
    constructor(params?: {
      color?: number | string | Color;
      emissive?: number | string | Color;
      emissiveIntensity?: number;
      metalness?: number;
      roughness?: number;
      transparent?: boolean;
      opacity?: number;
    });
    emissive: Color;
    emissiveIntensity: number;
    metalness: number;
    roughness: number;
  }

  export class MeshBasicMaterial extends Material {
    constructor(params?: {
      color?: number | string | Color;
      transparent?: boolean;
      opacity?: number;
      depthWrite?: boolean;
      blending?: number;
      side?: number;
    });
    blending: number;
  }

  export class Mesh<Geometry = BufferGeometry, MaterialType = Material | Material[]> extends Object3D {
    constructor(geometry?: Geometry, material?: MaterialType);
    geometry: Geometry;
    material: MaterialType;
    renderOrder: number;
  }

  export class AmbientLight extends Object3D {
    constructor(color?: number | string, intensity?: number);
    intensity: number;
  }

  export class DirectionalLight extends Object3D {
    constructor(color?: number | string, intensity?: number);
    intensity: number;
  }

  export class WebGLRenderer {
    constructor(params?: {
      canvas?: HTMLCanvasElement;
      antialias?: boolean;
      alpha?: boolean;
      powerPreference?: string;
    });
    domElement: HTMLCanvasElement;
    setPixelRatio(value: number): void;
    setSize(width: number, height: number, updateStyle?: boolean): void;
    setClearColor(color: number | Color, alpha?: number): void;
    render(scene: Scene, camera: PerspectiveCamera): void;
    dispose(): void;
    getContext(): WebGLRenderingContext | WebGL2RenderingContext | null;
  }

  export const MathUtils: {
    clamp(value: number, min: number, max: number): number;
    lerp(x: number, y: number, t: number): number;
    degToRad(degrees: number): number;
  };
}
