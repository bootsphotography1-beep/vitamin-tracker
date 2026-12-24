#!/usr/bin/env node
// Synthesizes Mike's rest timer sounds: `node scripts/rest-sounds.mjs`.
// Writes 44.1 kHz 16-bit mono WAVs for iOS (native/ios/App/App/Sounds) and, with ffmpeg on
// the PATH, matching MP3s for the web (public/sfx). Output is the same on every run.
// "Classic bell" (rest-chime) is older than this script and is not rebuilt here.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RATE = 44100;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const TAU = Math.PI * 2;

/** One struck note: partials are [ratio, level, seconds to fall by 60 dB]. */
const note = (at, freq, level, partials, attack = 0.003) => time => {
  const t = time - at;
  if (t < 0) return 0;
  const strike = t < attack ? 0.5 - 0.5 * Math.cos(Math.PI * t / attack) : 1;
  return level * strike * partials.reduce((sum, [ratio, gain, fall]) =>
    sum + gain * Math.sin(TAU * freq * ratio * t) * Math.exp(-6.908 * t / fall), 0);
};

/** A tone held flat, with rounded edges. */
const beep = (at, length, freq, partials) => time => {
  const t = time - at;
  if (t < 0 || t > length) return 0;
  const edge = Math.min(1, t / 0.006, (length - t) / 0.012);
  return (0.5 - 0.5 * Math.cos(Math.PI * edge)) * partials.reduce((sum, [ratio, gain]) => sum + gain * Math.sin(TAU * freq * ratio * t), 0);
};

const soft = [[1, 1, 1.5], [2, 0.22, 0.8], [3, 0.06, 0.4]];
const bar = [[1, 1, 0.55], [3.93, 0.4, 0.16], [9.2, 0.1, 0.05]];
const wood = [[1, 1, 0.42], [2.76, 0.35, 0.14], [5.4, 0.12, 0.05]];
const glass = [[1, 1, 1.7], [2.32, 0.5, 1.1], [4.25, 0.28, 0.6], [6.63, 0.12, 0.3]];
const gong = [[1, 1, 2.6], [1.004, 0.5, 2.6], [1.52, 0.6, 2], [2.03, 0.6, 1.6], [2.74, 0.35, 1.1], [3.61, 0.2, 0.7]];
const air = [[1, 1, 1.3], [1.006, 0.8, 1.3], [2.01, 0.3, 0.7]];
const pulse = [[1, 1, 0.9], [2, 0.8, 0.75], [3, 0.45, 0.5], [4, 0.2, 0.3]];

/** All ten should sound about as loud as each other. `drive` rounds off the peaks of a thin
 *  sound to bring its body up; `peak` (dBFS) holds a dense one back. */
const sounds = {
  "soft-chime": { seconds: 1.6, parts: [note(0, 659.26, 0.8, soft, 0.012), note(0.16, 987.77, 1, soft, 0.012)] },
  "double-tap": { seconds: 0.7, drive: 1.6, parts: [note(0, 1046.5, 0.85, wood, 0.002), note(0.15, 1396.91, 1, wood, 0.002)] },
  "crisp-ping": { seconds: 0.7, parts: [note(0, 2093, 1, [[1, 1, 0.7], [2, 0.18, 0.25], [3.01, 0.1, 0.12]], 0.002)] },
  "warm-gong": { seconds: 2.4, drive: 1.6, parts: [note(0, 311.13, 1, gong, 0.012)] },
  "bright-marimba": { seconds: 1.1, drive: 1.6, parts: [note(0, 783.99, 0.85, bar), note(0.11, 987.77, 0.9, bar), note(0.22, 1174.66, 1, bar)] },
  "airy-ding": { seconds: 1.4, parts: [note(0, 1318.51, 1, air, 0.03)] },
  "digital-beep": { seconds: 0.6, peak: -10, parts: [0, 0.16, 0.32].map(at => beep(at, 0.1, 1760, [[1, 1], [3, 0.2], [5, 0.06]])) },
  "glass-tone": { seconds: 1.7, parts: [note(0, 1567.98, 1, glass, 0.002)] },
  "deep-pulse": { seconds: 1.2, drive: 1.8, parts: [note(0, 293.66, 0.9, pulse, 0.008), note(0.28, 293.66, 1, pulse, 0.008)] },
};

/** −3 dBFS peak, like the bell, and a tail that reaches zero. */
function render({ seconds, parts, drive = 0, peak = -3 }) {
  const count = Math.round(seconds * RATE);
  const fade = Math.round(0.08 * RATE);
  const top = list => list.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
  let samples = Array.from({ length: count }, (_, i) =>
    parts.reduce((sum, part) => sum + part(i / RATE), 0) * Math.min(1, (count - 1 - i) / fade));
  if (drive) {
    const loudest = top(samples);
    samples = samples.map(v => Math.tanh(v / loudest * drive));
  }
  const scale = 10 ** (peak / 20) * 32767 / top(samples);
  return samples.map(v => Math.round(v * scale));
}

function wav(samples) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + samples.length * 2, 4); buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(RATE, 24); buf.writeUInt32LE(RATE * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, i) => buf.writeInt16LE(v, 44 + i * 2));
  return buf;
}

const wavDir = join(root, "native/ios/App/App/Sounds");
const mp3Dir = join(root, "public/sfx");
mkdirSync(wavDir, { recursive: true });
for (const [id, sound] of Object.entries(sounds)) {
  const path = join(wavDir, `rest-${id}.wav`);
  writeFileSync(path, wav(render(sound)));
  const mp3 = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-i", path, "-map_metadata", "-1", "-b:a", "96k", "-ac", "1", join(mp3Dir, `rest-${id}.mp3`)], { stdio: "inherit" });
  if (mp3.status !== 0) { console.error("ffmpeg is needed for the web copies"); process.exit(1); }
  console.log(`rest-${id}: ${sound.seconds} s`);
}
