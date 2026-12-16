#!/usr/bin/env python3
"""Build bundled Train exercise media from the Open Exercises Dataset.

Pipeline (stdlib + ffmpeg/cwebp only):
  download GIF -> decode frames (scale/pad to 320x240) -> white-background
  keying to alpha (pure Python over raw RGBA) -> dark-equipment lift
  (see lift_dark_equipment) -> 5120x240 sprite strip
  WebP (16 frames) + 160x120 frame-1 thumbnail -> TypeScript manifest.

Source: Open Exercises Dataset (https://github.com/laurentwu/open-exercises-dataset)
by Laurent Wu, CC BY 4.0. Downloads are treated as untrusted data and are
never executed.

Usage:
  python3 -I scripts/train-media/build-exercise-media.py [--only id,id]
      [--mapping PATH] [--raw-dir DIR] [--out-dir DIR] [--review-dir DIR]
      [--quality 62] [--no-download] [--no-reviews]
"""
import argparse
import json
import re
import struct
import subprocess
import sys
import tempfile
import urllib.request
import zlib
from pathlib import Path

REPO = "laurentwu/open-exercises-dataset"
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/main/"
CREDIT = (
    "Open Exercises Dataset (https://github.com/laurentwu/open-exercises-dataset) "
    "by Laurent Wu, licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)"
)

FRAME_W, FRAME_H = 320, 240
THUMB_W, THUMB_H = 160, 120
EXPECTED_FRAMES = 16
EXPECTED_DURATION_MS = 2880

# Keying parameters (see key_frame).
WHITE_T = 238            # candidate background when min(R,G,B) >= WHITE_T
ENCLOSED_T = 246         # enclosed pockets must also pass this stricter level:
                         # figure interiors sit at ~242-245, true background at 248-255
ENCLOSED_FRAC = 0.004    # enclosed candidate regions larger than this are background
FEATHER_PX = 2           # unblend opaque pixels within this (Chebyshev) distance
                         # of background against white, using the nearest more-
                         # interior pixel as the local foreground colour
FG_SEARCH_PX = 4         # ring search radius for that foreground colour

# Dark-equipment lift (see lift_dark_equipment): very dark, low-saturation
# foreground (weight plates, bar ends, dark equipment) is tone-mapped up to
# a mid charcoal so the same asset reads on light (#fff) and dark (#000 /
# #1c1c1e) surfaces. The curve never exceeds its input above LIFT_MAX_Y,
# so midtones and highlights are untouched.
LIFT_MAX_Y = 135         # luma at/above this is left alone
LIFT_CAND_MAX = 142      # prefilter: all channels below this are candidates
CHROMA_FULL = 22         # chroma at/below this gets the full lift
CHROMA_NONE = 48         # chroma at/above this gets no lift (muscle colour)
LIFT_POINTS = (          # (input luma -> output luma), piecewise linear
    (0, 104), (40, 114), (75, 122), (105, 128), (120, 132), (135, 135),
)

SAMPLE_IDS = [
    "leg-press",
    "barbell-back-squat",
    "cable-face-pull",
    "dumbbell-curl",
    "dead-bug",
    "seated-leg-curl",  # odd-size source, padded to 4:3
]


# --------------------------------------------------------------------------- #
# small helpers
# --------------------------------------------------------------------------- #
def run(cmd, **kw):
    return subprocess.run(cmd, check=True, **kw)


def probe(path):
    out = subprocess.run(
        [
            "ffprobe", "-v", "error", "-select_streams", "v:0",
            "-show_entries", "stream=width,height,nb_frames",
            "-show_entries", "format=duration", "-of", "json", str(path),
        ],
        check=True, capture_output=True, text=True,
    ).stdout
    data = json.loads(out)
    stream = (data.get("streams") or [{}])[0]
    dur = data.get("format", {}).get("duration")
    return {
        "width": stream.get("width"),
        "height": stream.get("height"),
        "nb_frames": stream.get("nb_frames"),
        "duration_s": float(dur) if dur else None,
    }


_OPAQUE_TABLE = bytes(0 if i == 0 else 1 for i in range(256))
_LOW_TABLE = bytes(1 if i < LIFT_CAND_MAX else 0 for i in range(256))
_ZERO_TABLE = bytes(1 if i == 0 else 0 for i in range(256))
_CAND_TABLE = bytes(1 if i >= WHITE_T else 0 for i in range(256))
_ENCLOSED_TABLE = bytes(1 if i >= ENCLOSED_T else 0 for i in range(256))


def _png_chunk(tag, payload):
    chunk = tag + payload
    return struct.pack(">I", len(payload)) + chunk + struct.pack(
        ">I", zlib.crc32(chunk) & 0xFFFFFFFF
    )


def write_png(path, width, height, filtered_scanlines):
    """filtered_scanlines: bytes with a filter byte (0) before each row."""
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)  # RGBA8
    data = (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", zlib.compress(filtered_scanlines, 6))
        + _png_chunk(b"IEND", b"")
    )
    Path(path).write_bytes(data)


def png_from_rgba(path, width, height, rgba):
    stride = width * 4
    rows = b"".join(
        b"\x00" + bytes(rgba[y * stride:(y + 1) * stride]) for y in range(height)
    )
    write_png(path, width, height, rows)


def tidy_step(text):
    s = re.sub(r"^\s*\d+\s*[\.\)]\s*", "", str(text))
    s = " ".join(s.split())
    s = s.rstrip(".").rstrip()
    if not s:
        return s
    for i, ch in enumerate(s):
        if ch.isalpha():
            s = s[:i] + ch.upper() + s[i + 1:]
            break
    return s + "."


# --------------------------------------------------------------------------- #
# keying
# --------------------------------------------------------------------------- #
_RUN_RE = re.compile(rb"\x01+")


def _merge(intervals):
    out = []
    for a, b in sorted(intervals):
        if out and a <= out[-1][1]:
            if b > out[-1][1]:
                out[-1] = (out[-1][0], b)
        else:
            out.append((a, b))
    return out


def _candidate_mask(frame, table):
    """Pixels whose channels all pass `table`, via C-speed plane translates
    and big-int AND (each lane byte is 0/1, so bitwise AND is per-pixel AND)."""
    n = len(frame) // 4
    return (
        int.from_bytes(bytes(frame[0::4]).translate(table), "little")
        & int.from_bytes(bytes(frame[1::4]).translate(table), "little")
        & int.from_bytes(bytes(frame[2::4]).translate(table), "little")
    ).to_bytes(n, "little")


def _label_runs(mask, W, H):
    """Run-length labelling of a 0/1 mask (4-connectivity via overlap of runs
    in adjacent rows, union-find over runs).

    Returns (runs, root_of_run, stats) where runs are (y, x0, x1), stats maps
    root -> [size, touches_border].
    """
    runs = []
    row_runs = []
    for y in range(H):
        idxs = []
        base = y * W
        for m in _RUN_RE.finditer(mask, base, base + W):
            idxs.append(len(runs))
            runs.append((y, m.start() - base, m.end() - base))
        row_runs.append(idxs)

    parent = list(range(len(runs)))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    for y in range(1, H):
        prev, cur = row_runs[y - 1], row_runs[y]
        i = j = 0
        while i < len(prev) and j < len(cur):
            _, pa0, pa1 = runs[prev[i]]
            _, pb0, pb1 = runs[cur[j]]
            if pa1 <= pb0:
                i += 1
            elif pb1 <= pa0:
                j += 1
            else:
                ra, rb = find(prev[i]), find(cur[j])
                if ra != rb:
                    parent[rb] = ra
                if pa1 < pb1:
                    i += 1
                elif pb1 < pa1:
                    j += 1
                else:
                    i += 1
                    j += 1

    stats = {}
    root_of_run = []
    for idx, (y, x0, x1) in enumerate(runs):
        root = find(idx)
        root_of_run.append(root)
        st = stats.setdefault(root, [0, False])
        st[0] += x1 - x0
        if y == 0 or y == H - 1 or x0 == 0 or x1 == W:
            st[1] = True
    return runs, root_of_run, stats


def key_frame(frame):
    """Return a new RGBA bytearray (320x240) with the white background keyed.

    Background = candidate pixels (min channel >= WHITE_T) in a 4-connected
    region touching the border, plus enclosed pockets larger than
    ENCLOSED_FRAC of the frame that also pass the stricter ENCLOSED_T level.
    The stricter enclosed level matters: pale figure interiors (skin, white
    kit) sit around 242-245 and form large enclosed >=WHITE_T regions, while
    true background pockets sit at the frame's background level (248-255).
    Keying enclosed regions at WHITE_T alone eats torsos and legs.
    Opaque pixels within FEATHER_PX of the background are blends of the
    true edge colour with white (source antialiasing, widened by the
    downscale). They are unblended locally: the nearest pixel strictly
    further from the background supplies the foreground colour fg, and
    coverage follows from obs = fg*a + 255*(1-a) on fg's darkest channel
    (the largest 255-fg signal). A flat threshold cannot do this: blend
    pixels below it stay opaque and light, which is exactly the dotted
    halo seen on dark surfaces.
    """
    W, H = FRAME_W, FRAME_H
    n = W * H
    min_enclosed = ENCLOSED_FRAC * n

    out = bytearray(frame)
    bg_rows = [[] for _ in range(H)]  # row -> background runs

    def apply(runs, root_of_run, bad_roots):
        for run, root in zip(runs, root_of_run):
            if root in bad_roots:
                y, x0, x1 = run
                p0, p1 = y * W + x0, y * W + x1
                bg_rows[y].append((x0, x1))
                out[p0 * 4:p1 * 4] = b"\x00" * (4 * (x1 - x0))

    runs, roots, stats = _label_runs(_candidate_mask(frame, _CAND_TABLE), W, H)
    apply(runs, roots, {r for r, (_, touches) in stats.items() if touches})

    runs, roots, stats = _label_runs(_candidate_mask(frame, _ENCLOSED_TABLE), W, H)
    apply(runs, roots, {
        r for r, (size, touches) in stats.items()
        if not touches and size > min_enclosed
    })

    bg_rows = [_merge(row) for row in bg_rows]

    def dilate(px):
        horiz = [
            _merge([(max(0, a - px), min(W, b + px)) for a, b in bg_rows[y]])
            for y in range(H)
        ]
        return [
            _merge([iv for yy in range(max(0, y - px), min(H, y + px + 1))
                    for iv in horiz[yy]])
            for y in range(H)
        ]

    # Chebyshev distance to background, capped at FEATHER_PX + 1 (the
    # "core" sentinel: pixels at this distance are untouched foreground).
    core = FEATHER_PX + 1
    dist = bytearray([core]) * n
    band_rows = dilate(FEATHER_PX)
    for d in range(FEATHER_PX, 0, -1):
        for y, row in enumerate(dilate(d)):
            base = y * W
            for a, b in row:
                for x in range(a, b):
                    if dist[base + x] > d:
                        dist[base + x] = d
    for y in range(H):
        base = y * W
        for a, b in bg_rows[y]:
            for x in range(a, b):
                dist[base + x] = 0

    # Local colour-to-alpha unblend. `orig` is the pre-feather frame, so
    # foreground candidates keep their true colours.
    orig = bytes(out)
    for y in range(H):
        for a, b in band_rows[y]:
            for x in range(a, b):
                idx = y * W + x
                d = dist[idx]
                if d == 0:
                    continue
                # Foreground: nearest ring holding a pixel strictly further
                # from the background; darkest such pixel (by min channel)
                # wins, so a blend sitting on a dark outline unblends
                # against the outline, not the pale fill behind it.
                fg = -1
                fg_min = 256
                for r in range(1, FG_SEARCH_PX + 1):
                    for yy in range(max(0, y - r), min(H, y + r + 1)):
                        edge_row = yy == y - r or yy == y + r
                        xs = range(max(0, x - r), min(W, x + r + 1)) if edge_row \
                            else (x - r, x + r)
                        for xx in xs:
                            if xx < 0 or xx >= W:
                                continue
                            j = yy * W + xx
                            if dist[j] <= d:
                                continue
                            p = j * 4
                            mn = orig[p]
                            if orig[p + 1] < mn:
                                mn = orig[p + 1]
                            if orig[p + 2] < mn:
                                mn = orig[p + 2]
                            if mn < fg_min:
                                fg_min = mn
                                fg = p
                    if fg >= 0:
                        break
                if fg < 0 or fg_min > 250:
                    continue
                p = idx * 4
                ch = 0 if orig[fg] == fg_min else (1 if orig[fg + 1] == fg_min else 2)
                alpha = (255 - orig[p + ch]) / (255 - fg_min)
                if alpha >= 1.0:
                    continue
                # Snap to the 50% coverage contour: below it the pixel is
                # mostly background (transparent); above it the pixel takes
                # its unblended foreground colour at full opacity. Keeping
                # graded alpha instead would reintroduce a soft light seam
                # on dark surfaces and inflate the WebP alpha plane.
                if alpha < 0.5:
                    out[p:p + 4] = b"\x00\x00\x00\x00"
                    continue
                for c in range(3):
                    out[p + c] = max(0, min(255, round(255 - (255 - orig[p + c]) / alpha)))
                out[p + 3] = 255

    # Speck cleanup: dither/antialias remnants can survive as tiny opaque
    # components detached from the figure (no core pixel among them).
    # Real features (thin cables, handles) form far larger components.
    alpha_mask = bytes(out[3::4]).translate(_OPAQUE_TABLE)
    runs, roots, stats = _label_runs(alpha_mask, W, H)
    has_core = set()
    for (y, x0, x1), root in zip(runs, roots):
        base = y * W
        for x in range(x0, x1):
            if dist[base + x] > FEATHER_PX:
                has_core.add(root)
                break
    bad = {r for r, (size, _) in stats.items() if size <= 6 and r not in has_core}
    if bad:
        for (y, x0, x1), root in zip(runs, roots):
            if root in bad:
                p0, p1 = (y * W + x0) * 4, (y * W + x1) * 4
                out[p0:p1] = b"\x00" * (p1 - p0)
    return out


def downscale_half(rgba):
    """320x240 RGBA -> 160x120 RGBA by exact 2x2 premultiplied box average.

    Straight-channel averaging mixes the (0,0,0) RGB of transparent pixels
    into edges, darkening them (a grey fringe on light surfaces);
    premultiplied averaging weights each colour by its alpha.
    """
    W = FRAME_W
    out = bytearray(THUMB_W * THUMB_H * 4)
    for y in range(THUMB_H):
        for x in range(THUMB_W):
            acc = [0, 0, 0, 0]  # premultiplied R,G,B sums and alpha sum
            for dy in (0, 1):
                row = ((2 * y + dy) * W + 2 * x) * 4
                for dx in (0, 1):
                    p = row + dx * 4
                    a = rgba[p + 3]
                    acc[0] += rgba[p] * a
                    acc[1] += rgba[p + 1] * a
                    acc[2] += rgba[p + 2] * a
                    acc[3] += a
            q = (y * THUMB_W + x) * 4
            a_sum = acc[3]
            out[q + 3] = (a_sum + 2) // 4
            if a_sum:
                for c in range(3):
                    out[q + c] = (acc[c] + a_sum // 2) // a_sum
    return out


# --------------------------------------------------------------------------- #
# dark-equipment lift
# --------------------------------------------------------------------------- #
def _build_lift_lut():
    lut = list(range(256))
    for (x0, y0), (x1, y1) in zip(LIFT_POINTS, LIFT_POINTS[1:]):
        for y in range(x0, x1 + 1):
            lut[y] = round(y0 + (y1 - y0) * (y - x0) / (x1 - x0))
    return lut


_LIFT_LUT = _build_lift_lut()
# Rim target for the outer pixel of a lifted region: a mid-dark charcoal
# (~100-115) that still reads on white. The lifted interior (104-132) reads
# on both, the rim keeps the silhouette defined on white.
def _rim_target(y):
    return 100 + (15 * y) // 100


def _not_edge_cols_int():
    mask = bytearray(b"\x01") * (FRAME_W * FRAME_H)
    for y in range(FRAME_H):
        base = y * FRAME_W
        mask[base] = 0
        mask[base + FRAME_W - 1] = 0
    return int.from_bytes(bytes(mask), "little")


_NOT_EDGE_COLS = _not_edge_cols_int()


def _dilate4(mask_int):
    """4-neighbour dilation of a per-pixel 0/1 mask packed as a little-endian
    big int (one byte per pixel). Horizontal shifts wrap at row ends; the
    edge columns are masked out of the result."""
    wbits = FRAME_W * 8
    out = (
        mask_int
        | (mask_int << 8) | (mask_int >> 8)
        | (mask_int << wbits) | (mask_int >> wbits)
    )
    return out & _NOT_EDGE_COLS


def lift_dark_equipment(frame):
    """Tone-map very dark, low-saturation opaque pixels (plates, dumbbell
    heads, bar ends) up to a mid charcoal, preserving relative shading.

    The lift is a pure luma shift: each channel moves by the same delta,
    so hue/chroma differences are kept. The delta fades out as chroma
    rises to CHROMA_NONE, leaving coloured muscle highlights, skin tones
    and coloured kit intact; it also fades to zero at LIFT_MAX_Y. A pixel
    on the outer edge of a thick lifted region (adjacent to transparency
    with lifted interior behind it) is lifted only to the darker rim
    target, so plates keep a defined edge on white backgrounds. Thin
    features (cables, handles) have no lifted interior behind them and
    keep the full lift. Alpha and geometry are unchanged, and this runs
    after key_frame so the halo unblending is unaffected.
    """
    W, H = FRAME_W, FRAME_H
    n = W * H
    out = bytearray(frame)
    lut = _LIFT_LUT

    opaque = bytes(frame[3::4]).translate(_OPAQUE_TABLE)
    cand = (
        int.from_bytes(_candidate_mask(frame, _LOW_TABLE), "little")
        & int.from_bytes(opaque, "little")
    ).to_bytes(n, "little")

    strong = bytearray(n)  # eligible pixels with weight >= ~0.5 (rim input)
    for m in _RUN_RE.finditer(cand):
        for idx in range(m.start(), m.end()):
            p = idx * 4
            r, g, b = frame[p], frame[p + 1], frame[p + 2]
            chroma = max(r, g, b) - min(r, g, b)
            if chroma >= CHROMA_NONE:
                continue
            y = (299 * r + 587 * g + 114 * b) // 1000
            if y >= LIFT_MAX_Y:
                continue
            if chroma <= CHROMA_FULL:
                w_num = 26  # full weight, in 26ths
            else:
                w_num = CHROMA_NONE - chroma
            delta = (w_num * (lut[y] - y) + 13) // 26
            if delta <= 0:
                continue
            out[p] = min(255, r + delta)
            out[p + 1] = min(255, g + delta)
            out[p + 2] = min(255, b + delta)
            if w_num >= 13:
                strong[idx] = 1

    if not any(strong):
        return out
    trans = bytes(frame[3::4]).translate(_ZERO_TABLE)
    strong_int = int.from_bytes(bytes(strong), "little")
    adj_trans = _dilate4(int.from_bytes(trans, "little")) & int.from_bytes(opaque, "little")
    interior = strong_int & ~adj_trans
    rim = (strong_int & adj_trans & _dilate4(interior)).to_bytes(n, "little")
    for m in _RUN_RE.finditer(rim):
        for idx in range(m.start(), m.end()):
            p = idx * 4
            r, g, b = frame[p], frame[p + 1], frame[p + 2]
            chroma = max(r, g, b) - min(r, g, b)
            y = (299 * r + 587 * g + 114 * b) // 1000
            w_num = 26 if chroma <= CHROMA_FULL else CHROMA_NONE - chroma
            delta = (w_num * (_rim_target(y) - y) + 13) // 26
            out[p] = max(0, min(255, r + delta))
            out[p + 1] = max(0, min(255, g + delta))
            out[p + 2] = max(0, min(255, b + delta))
    return out


# --------------------------------------------------------------------------- #
# decode / encode
# --------------------------------------------------------------------------- #
def decode_frames(gif_path):
    vf = (
        f"scale={FRAME_W}:{FRAME_H}:force_original_aspect_ratio=decrease:flags=lanczos,"
        f"pad={FRAME_W}:{FRAME_H}:(ow-iw)/2:(oh-ih)/2:white,setsar=1"
    )
    proc = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(gif_path), "-vf", vf,
         "-fps_mode", "passthrough",
         "-f", "rawvideo", "-pix_fmt", "rgba", "-"],
        check=True, capture_output=True,
    )
    frame_bytes = FRAME_W * FRAME_H * 4
    count = len(proc.stdout) // frame_bytes
    return [
        proc.stdout[i * frame_bytes:(i + 1) * frame_bytes]
        for i in range(count)
    ]


def encode_webp(png_path, out_path, quality):
    # -alpha_q 100: lossy alpha at 80 dot-smooths the unblended edge.
    # -exact: keep RGB intact through semi-transparent edge pixels instead
    # of letting the encoder rewrite colours near transparency.
    proc = subprocess.run(
        ["cwebp", "-q", str(quality), "-alpha_q", "100", "-exact",
         "-m", "4", str(png_path), "-o", str(out_path)],
        capture_output=True, text=True,
    )
    if proc.returncode != 0:
        raise RuntimeError(
            f"cwebp failed for {png_path}: {proc.stderr.strip() or proc.stdout.strip()}"
        )


def download(row, raw_dir):
    gif_rel = row.get("gif") or ""
    if not re.fullmatch(r"media/[A-Za-z0-9._-]+\.gif", gif_rel):
        raise ValueError(f"unexpected gif path for {row.get('dataset_id')}: {gif_rel!r}")
    dest = Path(raw_dir) / f"{row['dataset_id']}.gif"
    expected = row.get("gif_bytes") or 0
    if dest.exists() and expected and dest.stat().st_size == expected:
        return dest
    url = RAW_BASE + gif_rel
    with urllib.request.urlopen(url, timeout=120) as resp:  # noqa: S310 - fixed dataset host
        data = resp.read()
    if expected and len(data) != expected:
        print(f"  warn: {row['dataset_id']} downloaded {len(data)} bytes, "
              f"mapping says {expected}", file=sys.stderr)
    tmp = dest.with_suffix(".gif.part")
    tmp.write_bytes(data)
    tmp.replace(dest)
    return dest


# --------------------------------------------------------------------------- #
# review sheets
# --------------------------------------------------------------------------- #
def decode_rgba(path, width, height):
    proc = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(path), "-f", "rawvideo",
         "-pix_fmt", "rgba", "-frames:v", "1", "-"],
        check=True, capture_output=True,
    )
    expected = width * height * 4
    if len(proc.stdout) < expected:
        raise RuntimeError(f"short decode of {path}: {len(proc.stdout)} < {expected}")
    return proc.stdout[:expected]


def composite(canvas, cw, ox, oy, rgba, w, h, bg):
    stride = cw * 4
    for y in range(h):
        src = y * w * 4
        dst = oy * stride + ox * 4 + y * stride
        for x in range(w):
            a = rgba[src + x * 4 + 3]
            if a == 255:
                canvas[dst + x * 4:dst + x * 4 + 3] = rgba[src + x * 4:src + x * 4 + 3]
            elif a:
                inv = 255 - a
                for c in range(3):
                    canvas[dst + x * 4 + c] = (
                        rgba[src + x * 4 + c] * a + bg[c] * inv + 127
                    ) // 255
            # a == 0: leave background


def make_reviews(media_dir, rows, review_dir):
    review_dir = Path(review_dir)
    review_dir.mkdir(parents=True, exist_ok=True)
    gap, margin = 4, 8

    for name, bg in (("thumbs-dark.png", (0x1C, 0x1C, 0x1E)),
                     ("thumbs-light.png", (0xFF, 0xFF, 0xFF))):
        cols = 10
        rows_n = (len(rows) + cols - 1) // cols
        cw = margin * 2 + cols * THUMB_W + (cols - 1) * gap
        ch = margin * 2 + rows_n * THUMB_H + (rows_n - 1) * gap
        canvas = bytearray(bytes((*bg, 255)) * (cw * ch))
        for i, row in enumerate(rows):
            thumb = Path(media_dir) / f"{row['dataset_id']}-thumb.webp"
            rgba = decode_rgba(thumb, THUMB_W, THUMB_H)
            ox = margin + (i % cols) * (THUMB_W + gap)
            oy = margin + (i // cols) * (THUMB_H + gap)
            composite(canvas, cw, ox, oy, rgba, THUMB_W, THUMB_H, bg)
        stride = cw * 4
        filtered = b"".join(b"\x00" + bytes(canvas[y * stride:(y + 1) * stride])
                            for y in range(ch))
        write_png(review_dir / name, cw, ch, filtered)
        print(f"review sheet: {review_dir / name}")

    # Frames 1, 5, 9, 13 (indices 0,4,8,12) of 6 loops, cropped from strips.
    bg = (0x1C, 0x1C, 0x1E)
    frames_idx = [0, 4, 8, 12]
    cw = margin * 2 + len(frames_idx) * FRAME_W + (len(frames_idx) - 1) * gap
    ch = margin * 2 + len(SAMPLE_IDS) * FRAME_H + (len(SAMPLE_IDS) - 1) * gap
    canvas = bytearray(bytes((*bg, 255)) * (cw * ch))
    by_dataset = {r["dataset_id"]: r for r in rows}
    for ri, ds in enumerate(SAMPLE_IDS):
        if ds not in by_dataset:
            print(f"  warn: sample {ds} not in mapping", file=sys.stderr)
            continue
        strip = Path(media_dir) / f"{ds}-strip.webp"
        sw = probe(strip)["width"] or FRAME_W * EXPECTED_FRAMES
        rgba = decode_rgba(strip, sw, FRAME_H)
        for ci, fi in enumerate(frames_idx):
            if (fi + 1) * FRAME_W > sw:
                continue  # source has fewer frames than the sample grid
            crop = bytearray(FRAME_W * FRAME_H * 4)
            for y in range(FRAME_H):
                src = (y * sw + fi * FRAME_W) * 4
                crop[y * FRAME_W * 4:(y + 1) * FRAME_W * 4] = rgba[src:src + FRAME_W * 4]
            ox = margin + ci * (FRAME_W + gap)
            oy = margin + ri * (FRAME_H + gap)
            composite(canvas, cw, ox, oy, crop, FRAME_W, FRAME_H, bg)
    stride = cw * 4
    filtered = b"".join(b"\x00" + bytes(canvas[y * stride:(y + 1) * stride])
                        for y in range(ch))
    write_png(review_dir / "loops-dark-sample.png", cw, ch, filtered)
    print(f"review sheet: {review_dir / 'loops-dark-sample.png'}")


# --------------------------------------------------------------------------- #
# main
# --------------------------------------------------------------------------- #
def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    repo_root = Path(__file__).resolve().parents[2]
    ap.add_argument("--mapping", default="/Users/fin/mike-ads-out/mike/train-plans-history/open-exercises-mapping.json")
    ap.add_argument("--raw-dir", default="/private/tmp/claude-501/mike-train-media/raw")
    ap.add_argument("--scratch-dir", default="/private/tmp/claude-501/mike-train-media")
    ap.add_argument("--out-dir", default=str(repo_root / "public" / "exercises" / "media"))
    ap.add_argument("--manifest", default=str(repo_root / "src" / "lib" / "train" / "exerciseMedia.ts"))
    ap.add_argument("--review-dir", default="/Users/fin/mike-ads-out/mike/train-build/media-check")
    ap.add_argument("--quality", type=int, default=62)
    ap.add_argument("--only", default="", help="comma-separated dataset ids (test mode)")
    ap.add_argument("--no-download", action="store_true")
    ap.add_argument("--no-reviews", action="store_true")
    args = ap.parse_args(argv)

    mapping = json.loads(Path(args.mapping).read_text())
    rows = mapping["rows"]
    if args.only:
        wanted = set(args.only.split(","))
        rows = [r for r in rows if r["dataset_id"] in wanted or r["our_id"] in wanted]
        if not rows:
            raise SystemExit("no rows matched --only")

    raw_dir = Path(args.raw_dir)
    raw_dir.mkdir(parents=True, exist_ok=True)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    scratch = Path(args.scratch_dir)
    scratch.mkdir(parents=True, exist_ok=True)

    entries = {}
    problems = []

    for row in rows:
        ds = row["dataset_id"]
        print(f"[{ds}] ...", flush=True)
        if args.no_download and (raw_dir / f"{ds}.gif").exists():
            gif_path = raw_dir / f"{ds}.gif"
        else:
            gif_path = download(row, raw_dir)

        info = probe(gif_path)
        if (info["width"], info["height"]) != (512, 384):
            print(f"  warn: source {info['width']}x{info['height']} "
                  f"(padded to 4:3, not stretched)", file=sys.stderr)
            problems.append(
                f"{row['our_id']} ({ds}): source {info['width']}x{info['height']} "
                f"padded onto 320x240 canvas")

        frames = decode_frames(gif_path)
        if len(frames) != EXPECTED_FRAMES:
            msg = f"{row['our_id']} ({ds}): {len(frames)} frames decoded, expected 16"
            print(f"  warn: {msg}", file=sys.stderr)
            problems.append(msg)
        if not frames:
            raise RuntimeError(f"no frames decoded for {ds}")

        keyed = [lift_dark_equipment(key_frame(f)) for f in frames]
        duration_ms = (
            round(info["duration_s"] * 1000) if info["duration_s"]
            else len(keyed) * (EXPECTED_DURATION_MS // EXPECTED_FRAMES)
        )
        if duration_ms != EXPECTED_DURATION_MS:
            msg = f"{row['our_id']} ({ds}): duration {duration_ms} ms, expected 2880"
            print(f"  warn: {msg}", file=sys.stderr)
            problems.append(msg)

        with tempfile.TemporaryDirectory(dir=scratch) as td:
            td = Path(td)
            # Sprite strip PNG: 16 frames left-to-right.
            strip_w = FRAME_W * len(keyed)
            stride = FRAME_W * 4
            scan = bytearray()
            for y in range(FRAME_H):
                scan.append(0)
                for fr in keyed:
                    scan += fr[y * stride:(y + 1) * stride]
            strip_png = td / "strip.png"
            write_png(strip_png, strip_w, FRAME_H, bytes(scan))
            strip_out = out_dir / f"{ds}-strip.webp"
            encode_webp(strip_png, strip_out, args.quality)

            thumb_rgba = downscale_half(keyed[0])
            thumb_png = td / "thumb.png"
            png_from_rgba(thumb_png, THUMB_W, THUMB_H, thumb_rgba)
            thumb_out = out_dir / f"{ds}-thumb.webp"
            encode_webp(thumb_png, thumb_out, 65)

        strip_bytes = strip_out.stat().st_size
        thumb_bytes = thumb_out.stat().st_size
        entries[row["our_id"]] = {
            "datasetId": ds,
            "match": row["match"],
            "strip": f"exercises/media/{ds}-strip.webp",
            "thumb": f"exercises/media/{ds}-thumb.webp",
            "frames": len(keyed),
            "durationMs": duration_ms,
            "steps": [tidy_step(s) for s in row.get("steps_en", [])],
            "bytes": strip_bytes + thumb_bytes,
        }
        print(f"  strip {strip_bytes} B, thumb {thumb_bytes} B", flush=True)

    if args.only:
        print("test mode (--only): manifest/license/reviews skipped")
        return 0

    if len(entries) != 100:
        raise SystemExit(f"expected 100 entries, got {len(entries)}")

    total = sum(e["bytes"] for e in entries.values())
    manifest = Path(args.manifest)
    manifest.parent.mkdir(parents=True, exist_ok=True)
    header = f"""/**
 * Exercise media manifest — generated by scripts/train-media/build-exercise-media.py.
 * Do not edit by hand; re-run that script to regenerate.
 *
 * Source: {CREDIT}
 * Changes made: resized and re-encoded to 320x240 sprite strips (all source
 * frames left to right; usually 16, i.e. 5120x240) plus 160x120 frame-1 thumbnails; white
 * background keyed to transparent so figures sit correctly on dark surfaces;
 * very dark, low-saturation equipment pixels (plates, bar ends) lightened
 * to a mid charcoal so they read on both light and dark surfaces (dark
 * equipment lightened for dark mode); steps reformatted for display.
 * See public/exercises/media/LICENSE-NOTICE.md.
 */

export interface ExerciseMediaEntry {{
  datasetId: string;
  match: "exact" | "close";
  strip: string;
  thumb: string;
  frames: number;
  durationMs: number;
  steps: string[];
  bytes: number;
}}

export const EXERCISE_MEDIA_DIR = "exercises/media";

export const EXERCISE_MEDIA: Record<string, ExerciseMediaEntry> = """
    body = json.dumps(entries, ensure_ascii=False, indent=2)
    manifest.write_text(header + body + ";\n")

    license_text = f"""{CREDIT}

Changes made: GIF frames were resized and re-encoded as 320x240 sprite
strips (all source frames left to right - usually 16, i.e. 5120x240 WebP,
lossy) plus 160x120
frame-1 thumbnails; the near-white background was keyed to transparent
(with a colour-to-alpha feathered edge) so the figures sit correctly on
both light and dark surfaces; very dark, low-saturation equipment pixels
(plates, bar ends, dark equipment parts) were lightened to a mid charcoal
so the same images read on both light and dark surfaces (dark equipment
lightened for dark mode); step text was reformatted for display
(trimmed, sentence case, single trailing period, numbering removed).

No other third-party exercise media is bundled. This folder contains only
media derived from the Open Exercises Dataset above.
"""
    (out_dir / "LICENSE-NOTICE.md").write_text(license_text)

    if not args.no_reviews:
        make_reviews(out_dir, mapping["rows"], args.review_dir)

    print(f"\nTotal media bytes (strips+thumbs): {total} ({total / 1e6:.2f} MB)")
    if problems:
        print("Problems/warnings:")
        for p in problems:
            print(f"  - {p}")
    else:
        print("No problems.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
