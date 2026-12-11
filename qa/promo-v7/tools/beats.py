"""Tempo, first downbeat estimate and 0.5 s loudness profile of a music file (numpy only; audio read through ffmpeg)."""
import subprocess, sys, numpy as np
path = sys.argv[1]
sr = 22050
raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"], capture_output=True).stdout
x = np.frombuffer(raw, dtype=np.float32)
hop = 256
n = len(x) // hop
frames = x[: n * hop].reshape(n, hop)
spec = np.abs(np.fft.rfft(frames * np.hanning(hop), axis=1))
flux = np.maximum(np.diff(np.log1p(spec), axis=0), 0).sum(axis=1)
low = np.log1p(spec[:, :6]).sum(axis=1)  # < ~500 Hz
lowflux = np.maximum(np.diff(low), 0)
fps = sr / hop
f = flux - np.convolve(flux, np.ones(16) / 16, mode="same")
ac = np.correlate(f, f, mode="full")[len(f) - 1:]
lo, hi = int(fps * 60 / 180), int(fps * 60 / 70)
lag = lo + np.argmax(ac[lo:hi])
bpm = 60 * fps / lag
period = lag / fps
# phase: which offset in [0, period) maximises low-band flux summed on the grid
best, bestoff = -1, 0
for off in np.arange(0, period, 0.005):
    idx = ((off + np.arange(0, len(x) / sr - period, period)) * fps).astype(int)
    idx = idx[idx < len(lowflux)]
    s = lowflux[idx].sum()
    if s > best: best, bestoff = s, off
print(f"duration {len(x)/sr:.2f}s  bpm {bpm:.2f}  beat {period:.4f}s  beat-phase {bestoff:.3f}s  bar(4) {4*period:.3f}s")
rms = [float(np.sqrt(np.mean(x[i:i + sr // 2] ** 2))) for i in range(0, len(x) - sr // 2, sr // 2)]
print("rms dB per 0.5 s:", " ".join(f"{20*np.log10(r+1e-9):.0f}" for r in rms))
# strongest low-band onsets
top = np.argsort(lowflux)[::-1][:12]
print("strong low onsets:", " ".join(f"{t/fps:.2f}" for t in sorted(top)))
