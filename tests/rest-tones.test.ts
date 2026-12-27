import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REST_TONES, restTone } from "../src/lib/train/restTones";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const project = read("native/ios/App/App.xcodeproj/project.pbxproj");
const workout = read("native/ios/App/App/MikeWorkoutPlugin.swift");
const notifications = read("native/ios/App/App/MikeNotificationsPlugin.swift");

/** The App target's Copy Bundle Resources phase. */
const resources = project.match(/504EC3021FED79650016851F \/\* Resources \*\/ = \{[\s\S]*?\n\t\t\};/)![0];

const waves = REST_TONES.map(tone => {
  const buf = readFileSync(`native/ios/App/App/Sounds/${tone.file}.wav`);
  const data = buf.indexOf("data", 12, "ascii");
  const samples = Array.from({ length: buf.readUInt32LE(data + 4) / 2 }, (_, i) => buf.readInt16LE(data + 8 + i * 2));
  return { ...tone, buf, samples };
});

describe("the ten rest timer sounds", () => {
  it("are ten, each with its own name and file", () => {
    expect(REST_TONES).toHaveLength(10);
    for (const key of ["id", "file", "label"] as const) expect(new Set(REST_TONES.map(tone => tone[key])).size).toBe(10);
    expect(readdirSync("native/ios/App/App/Sounds").sort()).toEqual(REST_TONES.map(tone => `${tone.file}.wav`).sort());
  });

  it("fall back to the classic bell", () => {
    expect(restTone(undefined).id).toBe("classic-bell");
    expect(restTone("nope").id).toBe("classic-bell");
  });

  it.each(REST_TONES)("$file.wav reaches the App target through Copy Bundle Resources", ({ file }) => {
    const build = resources.match(new RegExp(`([0-9A-F]{24}) /\\* ${file}\\.wav in Resources \\*/,`));
    expect(build, "in the phase").not.toBeNull();
    const ref = project.match(new RegExp(`${build![1]} /\\* .*? \\*/ = \\{isa = PBXBuildFile; fileRef = ([0-9A-F]{24}) `));
    expect(ref, "build file").not.toBeNull();
    const entry = project.match(new RegExp(`${ref![1]} /\\* .*? \\*/ = \\{isa = PBXFileReference;[^}]*path = "([^"]+)"`));
    expect(entry![1]).toBe(`Sounds/${file}.wav`);
    // Once as the group's child, besides the definition and the build file's own mention.
    expect(project.match(new RegExp(`\\n\\t+${ref![1]} /\\* ${file}\\.wav \\*/,`, "g"))).toHaveLength(1);
    expect(existsSync(`public/sfx/${file}.mp3`)).toBe(true);
  });

  it("use every Xcode id once", () => {
    const defined = [...project.matchAll(/^\t\t([0-9A-F]{24}) \/\*.*?\*\/ = \{/gm)].map(m => m[1]);
    expect(new Set(defined).size).toBe(defined.length);
  });

  it.each(waves)("$file.wav is something iOS plays for a notification: 16-bit PCM, under 5 seconds", ({ buf, samples }) => {
    expect([buf.toString("ascii", 0, 4), buf.toString("ascii", 8, 12)]).toEqual(["RIFF", "WAVE"]);
    expect([buf.readUInt16LE(20), buf.readUInt16LE(22), buf.readUInt32LE(24), buf.readUInt16LE(34)]).toEqual([1, 1, 44100, 16]);
    expect(samples.length / 44100).toBeGreaterThan(0.5);
    expect(samples.length / 44100).toBeLessThan(5);
  });

  it.each(waves)("$file.wav is loud enough, never clips and has no click at either end", ({ samples }) => {
    const peak = 20 * Math.log10(samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0) / 32767);
    expect(peak).toBeGreaterThan(-10.5);
    expect(peak).toBeLessThan(-2.9);
    expect(Math.abs(samples[0]!)).toBeLessThan(40);
    expect(Math.abs(samples[samples.length - 1]!)).toBeLessThan(40);
  });
});

describe("the iOS side", () => {
  it("knows exactly the sounds the app offers", () => {
    const listed = [...workout.match(/let tones: Set<String> = \[([\s\S]*?)\]/)![1]!.matchAll(/"([^"]+)"/g)].map(m => m[1]);
    expect(["classic-bell", ...listed]).toEqual(REST_TONES.map(tone => tone.id));
    expect(workout).toContain('else { return "rest-chime.wav" }');
    for (const { id, file } of REST_TONES.slice(1)) expect(file).toBe(`rest-${id}`);
    expect(workout).toContain('return "rest-\\(tone).wav"');
  });

  it("asks for sound and gives the notification the chosen file", () => {
    expect(notifications).toMatch(/requestAuthorization\(options: \[[^\]]*\.sound/);
    expect(notifications).toContain('MikeRestAlert.saveTone(call.getString("tone"))');
    expect(notifications).toMatch(/if sound \{\s*let file = MikeRestChime\.fileName\(for: UserDefaults\.standard\.string\(forKey: toneKey\)\)\s*content\.sound = UNNotificationSound\(named: UNNotificationSoundName\(file\)\)/);
  });

  it("arms native foreground playback before checking notification permissions and consumes a deadline only after playback starts", () => {
    expect(notifications).toContain('MikeRestAlert.saveVolume(call.getDouble("volume") ?? 1)');
    expect(notifications).toMatch(/MikeRestChime\.schedule\(endAt:[\s\S]*await apply\(endAt:[\s\S]*await center\.notificationSettings/);
    expect(workout).toContain("pending?.cancel()");
    expect(workout).toMatch(/playedEnd == endAt[\s\S]*next\.play\(\) else[\s\S]*playedEnd = endAt/);
  });

  it("plays the chosen file in the app, cutting off a preview still ringing", () => {
    expect(workout).toContain('MikeRestChime.play(tone: call.getString("tone"), volume: call.getDouble("volume") ?? 1,');
    expect(workout).toContain('endAt: call.getDouble("endAt")) { played in');
    expect(workout).toContain("next.volume = Float(min(max(volume, 0), 1))");
    expect(workout).toMatch(/player\?\.stop\(\)[\s\S]{0,80}player = next/);
  });
});
