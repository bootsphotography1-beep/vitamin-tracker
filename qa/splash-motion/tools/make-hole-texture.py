# usage: make-hole-texture.py <out.png> <canvas hex e.g. FFFFFF> [size, default 1536]   (run with a Python that has numpy)
# The iris hole as a bitmap: a square, canvas-coloured, with a transparent circle inscribed in it (anti-aliased by 4x4 supersampling). It is the layer the
# iris scales: a bitmap is uploaded to the compositor once and scaled by the GPU, so nothing is rasterised while the hole opens.
import struct, sys, zlib
import numpy as np
out, hexc = sys.argv[1], sys.argv[2]
n = int(sys.argv[3]) if len(sys.argv) > 3 else 1536
r, g, b = int(hexc[0:2], 16), int(hexc[2:4], 16), int(hexc[4:6], 16)
ss = 4
ys, xs = np.mgrid[0:n * ss, 0:n * ss]
inside = ((xs + 0.5 - n * ss / 2) ** 2 + (ys + 0.5 - n * ss / 2) ** 2) <= (n * ss / 2) ** 2
cov = inside.reshape(n, ss, n, ss).mean(axis=(1, 3))  # share of the pixel that is hole
alpha = np.round((1 - cov) * 255).astype(np.uint8)
rgba = np.zeros((n, n, 4), dtype=np.uint8)
rgba[..., 0], rgba[..., 1], rgba[..., 2], rgba[..., 3] = r, g, b, alpha
raw = b"".join(b"\x00" + rgba[y].tobytes() for y in range(n))
def chunk(t, d): c = struct.pack(">I", len(d)) + t + d; return c + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", n, n, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
open(out, "wb").write(png)
print(out, len(png), "bytes")
