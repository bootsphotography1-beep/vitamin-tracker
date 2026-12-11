"""Mike promo v7: the buddy faces as 3D objects, built from real screen captures.

Each face is cut from a 6x Playwright capture of the real face-only buddy (qa/promo-v7/capture/face-<buddy>-light@6x.png,
the app's own SVG renderer on t3/mascot-motion @ d49eb250). The capture is mapped by planar projection onto the front of a
puffy disc (a lathe profile with a slight dome and a rounded rim), so the front reads exactly as the screen pixels and the rim
and back give it thickness. Nothing is redrawn.

Usage (headless, Blender 5.2):
  B=/Applications/Blender.app/Contents/MacOS/Blender
  $B -b --factory-startup -P faces.py -- --buddy cap --shot lift --out /abs/frames/cap-lift --test 20
  $B -b --factory-startup -P faces.py -- --buddy cap --shot lift --out /abs/frames/cap-lift
  $B -b --factory-startup -P faces.py -- --buddy sprig --shot pop --out /abs/frames/sprig-pop
  $B -b --factory-startup -P faces.py -- --buddy cap --shot lift --expr smile --out /abs/frames/cap-lift-smile

Shots (30 fps, 800x800 RGBA, transparent film, EEVEE, 180 degree motion blur):
  lift  150 f  face-on for 4 f (matches the flat screen face), then one full turn with a tilt on the house MOVE ease
               (f4-f40), then a slow sway that eases in. The film moves and scales the layer; Blender owns the rotation.
  pop   120 f  arrives edge-on and turns to face the camera on backOut(1.6) while growing 0.6 -> 1, then the same sway.
Pose is a pure function of (possibly fractional) frame time, set from a frame_change_pre handler, so EEVEE's motion blur
samples true sub-frame poses (VIDEOCREATOR section 12).
"""
import bpy, bmesh, math, os, sys

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
def arg(name, default=None):
    return argv[argv.index(name) + 1] if name in argv else default

HERE = os.path.dirname(os.path.abspath(__file__))
BUDDY = arg("--buddy", "cap")
SHOT = arg("--shot", "lift")
OUT = arg("--out", os.path.join(HERE, "frames", f"{BUDDY}-{SHOT}"))
TEST = arg("--test")
SAMPLES = int(arg("--samples", "48"))
RES = int(arg("--res", "800"))
EXPR = arg("--expr", "")   # "" = the face at rest; "smile" (one tap) or "grin" (three taps): see capture/expr.mjs
TEX = os.path.join(HERE, "..", "capture", f"face-{BUDDY}-{EXPR + '-' if EXPR else ''}light@6x.png")
# Capture geometry: 40 css px face at 6x inside a 6 css px margin -> 312 px crop, face centre 156, radius 120 px.
CROP, CX, FACE_R = 312.0, 156.0, 120.0
# Side and back colours, sampled from the capture's lower rim (see sample_rim below); this is a fallback only.
FRAMES = {"lift": 150, "pop": 120}[SHOT]

# ---------- scene ----------
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)
sc = bpy.context.scene
for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
    try:
        sc.render.engine = eng
        break
    except TypeError:
        pass
sc.eevee.taa_render_samples = SAMPLES
sc.render.film_transparent = True
sc.render.resolution_x = sc.render.resolution_y = RES
sc.render.resolution_percentage = 100
sc.render.fps = 30
sc.render.use_motion_blur = True
sc.render.motion_blur_shutter = 0.5
sc.render.image_settings.file_format = "PNG"
sc.render.image_settings.color_mode = "RGBA"
sc.view_settings.view_transform = "Standard"   # UI colours must stay as captured; AgX desaturates them
sc.view_settings.look = "None"
sc.view_settings.exposure = 0
sc.frame_start, sc.frame_end = 0, FRAMES - 1

world = bpy.data.worlds.new("w")
sc.world = world
world.use_nodes = True
bg = world.node_tree.nodes["Background"]
bg.inputs[0].default_value = (1, 1, 1, 1)
bg.inputs[1].default_value = float(arg("--world", "0.18"))

# ---------- texture + rim colour ----------
img = bpy.data.images.load(TEX)
img.colorspace_settings.name = "sRGB"
W, H = img.size
px = list(img.pixels)
def pixel(x, y):
    i = (int(y) * W + int(x)) * 4
    return px[i:i + 3]
def sample_rim(lower=True):
    """Average colour of the face disc just inside its edge (r 96-110 px), lower half or all around."""
    acc, n = [0.0, 0.0, 0.0], 0
    for a in range(0, 360, 3):
        if lower and not (200 <= a <= 340):
            continue
        for r in (96, 102, 108):
            x = CX + r * math.cos(math.radians(a))
            y = (H - CX) + r * math.sin(math.radians(a))   # Blender pixel rows start at the bottom
            c = pixel(x, y)
            acc = [acc[k] + c[k] for k in range(3)]
            n += 1
    return [v / n for v in acc]
rim = sample_rim(lower=True)

def srgb_to_lin(c):
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c]

# ---------- puffy disc (lathe) ----------
R, T, E, DOME = 1.0, 0.30, 0.12, 0.05
prof = []
N1 = 16
for i in range(N1 + 1):                       # front cap, centre -> start of rim
    r = (R - E) * i / N1
    prof.append((r, T / 2 + DOME * (1 - (r / (R - E)) ** 2)))
for i in range(1, 9):                         # front rounded rim 90 -> 0 degrees
    a = math.radians(90 - 90 * i / 8)
    prof.append((R - E + E * math.cos(a), T / 2 - E + E * math.sin(a) + 0.0))
prof.append((R, -(T / 2 - E)))                 # straight wall
for i in range(1, 9):                         # back rounded rim 0 -> -90 degrees
    a = math.radians(-90 * i / 8)
    prof.append((R - E + E * math.cos(a), -(T / 2 - E) + E * math.sin(a)))
for i in range(1, N1 + 1):                    # flat back to the centre
    prof.append(((R - E) * (1 - i / N1), -T / 2))

mesh = bpy.data.meshes.new("puck")
bm = bmesh.new()
verts = [bm.verts.new((r, 0.0, z)) for r, z in prof]
edges = [bm.edges.new((verts[i], verts[i + 1])) for i in range(len(verts) - 1)]
bmesh.ops.spin(bm, geom=verts + edges, cent=(0, 0, 0), axis=(0, 0, 1), angle=math.tau, steps=128, use_duplicate=False)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
# Planar UV from the front: the capture's face circle (radius 120 px) shrunk to 112 px so the antialiased edge never shows.
uv = bm.loops.layers.uv.new("UVMap")
k = 112.0 / CROP / R
for f in bm.faces:
    nz = f.normal.z
    f.material_index = 0 if nz > 0.35 else (2 if nz < -0.35 else 1)
    for l in f.loops:
        x, y = l.vert.co.x, l.vert.co.y
        l[uv].uv = (CX / CROP + x * k, (CROP - CX) / CROP + y * k)
    f.smooth = True
bm.to_mesh(mesh)
bm.free()
puck = bpy.data.objects.new("puck", mesh)
sc.collection.objects.link(puck)

def face_mat():
    m = bpy.data.materials.new("face")
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    t = nt.nodes.new("ShaderNodeTexImage"); t.image = img; t.interpolation = "Cubic"; t.extension = "EXTEND"
    nt.links.new(t.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(t.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = float(arg("--emis", "0.80"))
    bsdf.inputs["Roughness"].default_value = 0.38
    bsdf.inputs["Coat Weight"].default_value = 0.35
    bsdf.inputs["Coat Roughness"].default_value = 0.12
    return m
def solid_mat(name, rgb, emis=0.78):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    lin = srgb_to_lin(rgb) + [1]
    bsdf.inputs["Base Color"].default_value = lin
    bsdf.inputs["Emission Color"].default_value = lin
    bsdf.inputs["Emission Strength"].default_value = emis
    bsdf.inputs["Roughness"].default_value = 0.42
    bsdf.inputs["Coat Weight"].default_value = 0.3
    bsdf.inputs["Coat Roughness"].default_value = 0.15
    return m
side_rgb = [c * 0.92 for c in rim]
back_rgb = [c * 0.94 for c in rim]
mesh.materials.append(face_mat())
mesh.materials.append(face_mat() if BUDDY != "ringo" else solid_mat("side", side_rgb))  # Ringo's rim ring is multicolour
mesh.materials.append(solid_mat("back", back_rgb))

# ---------- light + camera ----------
def area(name, loc, energy, size, rot):
    l = bpy.data.lights.new(name, "AREA"); l.energy = energy; l.size = size
    o = bpy.data.objects.new(name, l); o.location = loc; o.rotation_euler = rot
    sc.collection.objects.link(o)
    return o
LK = float(arg("--light", "0.26"))
area("key", (-2.6, 3.0, 5.2), 260 * LK, 4.0, (math.radians(-28), math.radians(-24), 0))
area("fill", (3.4, -1.0, 4.0), 90 * LK, 5.0, (math.radians(10), math.radians(38), 0))
area("rim", (0.0, 4.5, -2.5), 180, 3.0, (math.radians(-125), 0, 0))
cam_data = bpy.data.cameras.new("cam"); cam_data.lens = 85; cam_data.sensor_width = 36
cam = bpy.data.objects.new("cam", cam_data); cam.location = (0, 0, 6.75)
sc.collection.objects.link(cam); sc.camera = cam

# ---------- motion (pure function of frame time) ----------
def bez(x1, y1, x2, y2):
    def f(x):
        if x <= 0: return 0.0
        if x >= 1: return 1.0
        lo, hi = 0.0, 1.0
        for _ in range(40):
            t = (lo + hi) / 2
            bx = 3 * (1 - t) ** 2 * t * x1 + 3 * (1 - t) * t * t * x2 + t ** 3
            lo, hi = (t, hi) if bx < x else (lo, t)
        t = (lo + hi) / 2
        return 3 * (1 - t) ** 2 * t * y1 + 3 * (1 - t) * t * t * y2 + t ** 3
    return f
MOVE = bez(.42, 0, .12, 1)
EASY = bez(.33, 0, .67, 1)
def back_out(x, s=1.6):
    x = min(max(x, 0.0), 1.0) - 1
    return x * x * ((s + 1) * x + s) + 1
PHASE = {"cap": 0.0, "sprig": 1.7, "ringo": 3.4}[BUDDY]

def sway(f, f0):
    ramp = EASY(min(max((f - f0) / 24.0, 0.0), 1.0))
    u = f - f0
    return (ramp * (-0.10 * math.sin(math.tau * u / 110 + 0.6 + PHASE) + 0.04),
            ramp * 0.22 * math.sin(math.tau * u / 84 + PHASE),
            ramp * 0.035 * math.sin(math.tau * u / 132 + 2 * PHASE))

def pose(f):
    if SHOT == "lift":
        u = min(max((f - 4) / 36.0, 0.0), 1.0)
        m = MOVE(u)
        rx = -0.42 * math.sin(math.pi * m)
        ry = math.tau * m
        rz = 0.14 * math.sin(math.pi * m)
        s = 1.0
        sx, sy, sz = sway(f, 40)
        rx += sx; ry += sy; rz += sz
    else:
        u = min(max(f / 18.0, 0.0), 1.0)
        ry = -math.pi / 2 * (1 - back_out(u))
        rx = -0.25 * (1 - MOVE(u))
        rz = 0.0
        s = 0.6 + 0.4 * MOVE(u)
        sx, sy, sz = sway(f, 18)
        rx += sx; ry += sy; rz += sz
    puck.rotation_euler = (rx, ry, rz)
    puck.scale = (s, s, s)

def handler(scene, depsgraph=None):
    pose(scene.frame_current + scene.frame_subframe)
bpy.app.handlers.frame_change_pre.clear()
bpy.app.handlers.frame_change_pre.append(handler)

os.makedirs(OUT, exist_ok=True)
if TEST is not None:
    sc.frame_set(int(TEST))
    sc.render.filepath = os.path.join(OUT, f"test-{int(TEST):04d}.png")
    bpy.ops.render.render(write_still=True)
else:
    sc.render.filepath = os.path.join(OUT, "f")
    bpy.ops.render.render(animation=True)
print("rim", [round(c, 3) for c in rim])
