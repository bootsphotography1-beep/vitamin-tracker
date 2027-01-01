/** Puts Now, A, B and C side by side: node qa/dither/boards.mjs <shotsDir> [surfaces=empty,chart,loader] [width=390] [crop=iw:ih:0:0] */
import { execFile } from "node:child_process";
const [dir, surfaces = "empty,chart,loader", width = "390", crop] = process.argv.slice(2);
await Promise.all(surfaces.split(",").flatMap(s => ["dark", "light"].map(t => new Promise((ok, no) => execFile("ffmpeg", ["-loglevel", "error", "-y",
  ...["now", "a", "b", "c"].flatMap(v => ["-i", `${dir}/${s}_${v}_${t}.png`]), "-filter_complex",
  `${[0, 1, 2, 3].map(i => `[${i}]${crop ? `crop=${crop},` : ""}scale=${width}:-1:flags=area[v${i}]`).join(";")};[v0][v1][v2][v3]hstack=4`, `${dir}/board-${s}-${t}.png`], e => (e ? no(e) : ok()))))));
