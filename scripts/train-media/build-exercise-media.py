#!/usr/bin/env python3
"""Build bundled Train exercise media from the Open Exercises Dataset.

Pipeline (stdlib + ffmpeg/cwebp only):
  download GIF -> decode frames (scale/pad to 320x240) -> white-background
  keying to alpha (pure Python over raw RGBA) -> 5120x240 sprite strip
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
FEATHER_T = 238          # white threshold t for colour-to-alpha feathering
ENCLOSED_FRAC = 0.004    # enclosed candidate regions larger than this are background
FEATHER_PX = 2           # feather opaque pixels within this distance of background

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
    Opaque pixels within FEATHER_PX of the background are colour-to-alpha
    feathered against white so no white fringe shows on a dark surface.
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

    # Feather: opaque pixels within FEATHER_PX (Chebyshev) of background.
    horiz = [
        _merge([(max(0, a - FEATHER_PX), min(W, b + FEATHER_PX)) for a, b in bg_rows[y]])
        for y in range(H)
    ]
    denom = 255 - FEATHER_T
    for y in range(H):
        dilated = _merge(
            [iv for yy in range(max(0, y - FEATHER_PX), min(H, y + FEATHER_PX + 1))
             for iv in horiz[yy]]
        )
        if not dilated:
            continue
        # dilated minus this row's background runs = feather band segments
        segments = []
        bg = bg_rows[y]
        bi = 0
        for a, b in dilated:
            cur = a
            while bi < len(bg) and bg[bi][1] <= a:
                bi += 1
            k = bi
            while k < len(bg) and bg[k][0] < b:
                if bg[k][0] > cur:
                    segments.append((cur, min(bg[k][0], b)))
                cur = max(cur, bg[k][1])
                if cur >= b:
                    break
                k += 1
            if cur < b:
                segments.append((cur, b))
        for a, b in segments:
            for x in range(a, b):
                p = (y * W + x) * 4
                r, g, bl = out[p], out[p + 1], out[p + 2]
                alpha = (255 - min(r, g, bl)) / denom
                if alpha >= 1.0:
                    continue
                if alpha <= 0.0:
                    out[p:p + 4] = b"\x00\x00\x00\x00"
                    continue
                out[p] = max(0, min(255, round(255 - (255 - r) / alpha)))
                out[p + 1] = max(0, min(255, round(255 - (255 - g) / alpha)))
                out[p + 2] = max(0, min(255, round(255 - (255 - bl) / alpha)))
                out[p + 3] = round(alpha * 255)
    return out


def downscale_half(rgba):
    """320x240 RGBA -> 160x120 RGBA by exact 2x2 box average."""
    W = FRAME_W
    out = bytearray(THUMB_W * THUMB_H * 4)
    for y in range(THUMB_H):
        for x in range(THUMB_W):
            s = 0
            acc = [0, 0, 0, 0]
            for dy in (0, 1):
                row = ((2 * y + dy) * W + 2 * x) * 4
                for dx in (0, 1):
                    p = row + dx * 4
                    for c in range(4):
                        acc[c] += rgba[p + c]
            q = (y * THUMB_W + x) * 4
            for c in range(4):
                out[q + c] = (acc[c] + 2) // 4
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
    proc = subprocess.run(
        ["cwebp", "-q", str(quality), "-alpha_q", "80",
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

        keyed = [key_frame(f) for f in frames]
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
 * steps reformatted for display. See public/exercises/media/LICENSE-NOTICE.md.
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
both light and dark surfaces; step text was reformatted for display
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
