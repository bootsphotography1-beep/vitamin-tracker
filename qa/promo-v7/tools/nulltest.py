"""Null test: HyperFrames' rendered mix vs the offline model of the same timeline (music x duck lane + VO + SFX with
their gains or lanes). A small residual proves the lanes are absolute levels as modelled. usage: nulltest.py film raw_mix.wav"""
import sys, json, os, numpy as np
sys.argv, film, raw = [sys.argv[0]], sys.argv[1], sys.argv[2]
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import vo as V
n = 17 * V.SR
html = open(os.path.join(V.HERE, "hf", film, "index.html")).read()
d = json.load(open(os.path.join(V.V2, "speech.json")))[film]
lane = V.duck_lane(d["phrases"], V.DUCK[film])[1]
music = V.music_stem(film, lane)
vo = V.decode(os.path.join(V.HERE, "hf", film, "assets", "audio", "vo.wav"))[:n]; vo = np.pad(vo, (0, n - len(vo)))
sfx = np.zeros(n, np.float32); lanes = V.cue_lanes(html); proj = os.path.join(V.HERE, "hf", film)
for i, src, st, du, vol in V.sfx_tags(html):
    y = V.cue_signal(proj, src, du, vol, lanes.get(i)); a = int(st * V.SR); sfx[a:a + len(y)] += y[: n - a]
model = music + vo + sfx
mix = V.decode(raw)[:n]; mix = np.pad(mix, (0, n - len(mix)))
# best gain and lag (the renderer may scale the sum)
lag = int(np.argmax(np.correlate(mix[V.SR:3 * V.SR], model[V.SR - 480:3 * V.SR + 480], "valid"))) - 480
m2 = np.roll(model, lag)
g = float(np.dot(mix, m2) / np.dot(m2, m2))
res = mix - g * m2
db = lambda x: 20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-12)
print(f"{film}: lag {lag} samples, gain {g:.3f} ({20*np.log10(g):+.2f} dB), mix {db(mix):.1f} dBFS, residual {db(res):.1f} dBFS ({db(res)-db(mix):.1f} dB under the mix)")
for name, lane_ok in (("music in the ducks vs gaps (from the rendered mix minus VO and SFX)", True),):
    m_est = mix / g - vo - sfx
    ph = d["phrases"]; gaps = [(ph[i][1] + 0.35, ph[i + 1][0] - 0.15) for i in range(len(ph) - 1)]
    ins = np.concatenate([m_est[int(a * V.SR):int(b * V.SR)] for a, b in ph]); out = np.concatenate([m_est[int(a * V.SR):int(b * V.SR)] for a, b in gaps if b - a > 0.2])
    print(f"  {name}: {db(ins) - db(out):+.1f} dB")
