import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { ScoreRing3DHandle } from "../src/components/ScoreRing3D";
import { ScoreRing3D } from "../src/components/ScoreRing3D";
import { SCORE_NUTRIENT_IDS } from "../src/components/diaryNutrientPreviewModel";

const mock = vi.hoisted(() => {
  const state = { meshes: [] as any[], sprites: [] as any[], renders: 0 };
  class Vector {
    x = 0; y = 0; z = 0;
    set(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z; return this; }
  }
  class Object3D {
    position = new Vector(); rotation = new Vector(); scale = new Vector(); visible = true;
    children: any[] = [];
    add(...items: any[]) { this.children.push(...items); }
  }
  class Color {
    constructor(public hex = 0) {}
    setHex(hex: number) { this.hex = hex; }
  }
  class Material {
    color = new Color(); emissive = new Color(); opacity = 1; emissiveIntensity = 0;
    constructor(options: any = {}) { this.opacity = options.opacity ?? 1; }
    dispose() {}
  }
  class Mesh extends Object3D {
    constructor(public geometry: any, public material: any) { super(); state.meshes.push(this); }
  }
  class Sprite extends Object3D {
    constructor(public material: any) { super(); state.sprites.push(this); }
  }
  class Group extends Object3D {}
  class Shape { moveTo() {} lineTo() {} absarc() {} closePath() {} }
  class Geometry { translate() {} dispose() {} }
  class Camera extends Object3D {
    aspect = 1; updateProjectionMatrix() {} lookAt() {}
    constructor(_fov: number, _aspect: number, _near: number, _far: number) { super(); }
  }
  class Renderer {
    constructor(public options: any) {}
    setClearColor() {} setPixelRatio() {} setSize() {}
    render() { state.renders += 1; }
    dispose() {} forceContextLoss() {}
  }
  return { state, module: {
    NormalBlending: 1, AdditiveBlending: 2, Scene: Group, Group, Mesh, Sprite, Shape,
    ExtrudeGeometry: Geometry, CanvasTexture: class { dispose() {} }, PerspectiveCamera: Camera,
    MeshStandardMaterial: Material, SpriteMaterial: Material,
    AmbientLight: class extends Object3D { constructor(..._args: any[]) { super(); } },
    DirectionalLight: class extends Object3D { constructor(..._args: any[]) { super(); } },
    WebGLRenderer: Renderer,
  } };
});
vi.mock("three", () => mock.module);

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it("imperatively hides and restores the first segments' mesh and halo without React state", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((kind: string) => {
    if (kind === "2d") return { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, set fillStyle(_value: unknown) {} } as any;
    return { createShader() {}, getExtension: () => null } as any;
  }) as never);
  window.matchMedia = (() => ({ matches: true, addEventListener() {}, removeEventListener() {} })) as any;
  const ref = createRef<ScoreRing3DHandle>();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const segments = SCORE_NUTRIENT_IDS.map((id) => ({ id, coverage: 1 } as any));
  await act(async () => {
    root.render(<ScoreRing3D ref={ref} segments={segments} />);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(mock.state.meshes).toHaveLength(SCORE_NUTRIENT_IDS.length);
  expect(mock.state.sprites).toHaveLength(SCORE_NUTRIENT_IDS.length);
  const before = mock.state.renders;
  act(() => ref.current?.setHiddenSegments(3));
  expect(mock.state.renders).toBeGreaterThan(before);
  for (let index = 0; index < mock.state.meshes.length; index += 1) {
    expect(mock.state.meshes[index].visible).toBe(index >= 3);
    expect(mock.state.sprites[index].visible).toBe(index >= 3);
  }
  act(() => ref.current?.setHiddenSegments(0));
  expect(mock.state.meshes.every((mesh) => mesh.visible)).toBe(true);
  expect(mock.state.sprites.every((sprite) => sprite.visible)).toBe(true);
  await act(async () => root.unmount());
});
