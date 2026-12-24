import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { restAlert } from "../src/lib/train/workoutActivity";

/**
 * Static contracts for the workout Live Activity and rest chime native wiring.
 *
 * The JS bridge (src/lib/nativeWorkout.ts) talks to the app-local MikeWorkout
 * Capacitor plugin; the Live Activity UI lives in the MikeWidgets extension.
 * These tests read the Swift sources and the Xcode project file directly and
 * assert the wiring matches what the TypeScript side expects. All reads
 * tolerate CRLF line endings.
 */

const IOS_DIR = join(__dirname, "..", "native/ios/App");
const APP_DIR = join(IOS_DIR, "App");
const WIDGETS_DIR = join(IOS_DIR, "MikeWidgets");
const PBXPROJ = join(IOS_DIR, "App.xcodeproj/project.pbxproj");

const readApp = (name: string) => readFileSync(join(APP_DIR, name), "utf8");
const readWidget = (name: string) => readFileSync(join(WIDGETS_DIR, name), "utf8");

const infoPlist = readApp("Info.plist");
const sceneDelegate = readApp("SceneDelegate.swift");
const plugin = readApp("MikeWorkoutPlugin.swift");
const attributes = readWidget("MikeWorkoutAttributes.swift");
const liveActivity = readWidget("MikeWorkoutLiveActivity.swift");
const bundle = readWidget("MikeWidgetsBundle.swift");
const pbxproj = readFileSync(PBXPROJ, "utf8");
const nativeWorkoutTs = readFileSync(join(__dirname, "..", "src/lib/nativeWorkout.ts"), "utf8");
const workoutActivityTs = readFileSync(join(__dirname, "..", "src/lib/train/workoutActivity.ts"), "utf8");

/** Strips CR so regexes work the same on CRLF and LF checkouts. */
const lf = (s: string) => s.replace(/\r\n/g, "\n");

describe("Info.plist", () => {
  it("declares NSSupportsLiveActivities as true", () => {
    const text = lf(infoPlist);
    expect(text).toMatch(/<key>NSSupportsLiveActivities<\/key>\s*\n\s*<true\/>/);
  });
});

describe("project.pbxproj build phases", () => {
  /** Extracts the `files = ( ... );` list of the build phase with the given id. */
  function phaseFiles(phaseId: string): string {
    const re = new RegExp(escapeRegExp(phaseId) + " /\\* [^*]+ \\*/ = \\{[^}]*?files = \\(([^)]*)\\)", "s");
    const match = lf(pbxproj).match(re);
    expect(match, `build phase ${phaseId} should exist`).not.toBeNull();
    return match![1];
  }

  function escapeRegExp(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  // App target: Sources = 504EC3001FED79650016851F, Resources = 504EC3021FED79650016851F
  // MikeWidgets target: Sources = AA0000080000000000000008
  const APP_SOURCES = "504EC3001FED79650016851F";
  const APP_RESOURCES = "504EC3021FED79650016851F";
  const WIDGET_SOURCES = "AA0000080000000000000008";

  it("compiles MikeWorkoutAttributes.swift in both the App and MikeWidgets Sources phases", () => {
    const appSources = phaseFiles(APP_SOURCES);
    const widgetSources = phaseFiles(WIDGET_SOURCES);
    expect(appSources).toMatch(/MikeWorkoutAttributes\.swift in Sources/);
    expect(widgetSources).toMatch(/MikeWorkoutAttributes\.swift in Sources/);
  });

  it("compiles MikeWorkoutPlugin.swift in the App Sources phase only", () => {
    expect(phaseFiles(APP_SOURCES)).toMatch(/MikeWorkoutPlugin\.swift in Sources/);
    expect(phaseFiles(WIDGET_SOURCES)).not.toMatch(/MikeWorkoutPlugin\.swift/);
  });

  it("compiles MikeWorkoutLiveActivity.swift in the MikeWidgets Sources phase only", () => {
    expect(phaseFiles(WIDGET_SOURCES)).toMatch(/MikeWorkoutLiveActivity\.swift in Sources/);
    expect(phaseFiles(APP_SOURCES)).not.toMatch(/MikeWorkoutLiveActivity\.swift/);
  });

  it("copies rest-chime.wav in the App Resources phase", () => {
    expect(phaseFiles(APP_RESOURCES)).toMatch(/rest-chime\.wav in Resources/);
  });

  it("defines every AC00… id it references", () => {
    const text = lf(pbxproj);
    const referenced = new Set(text.match(/AC00[0-9A-F]{20}/g) ?? []);
    expect(referenced.size).toBeGreaterThan(0);
    // A id is "defined" when it appears as the key of an entry: `ID /* ... */ = {`
    for (const id of referenced) {
      const defined = new RegExp(escapeRegExp(id) + " /\\* [^*]+ \\*/ = \\{").test(text);
      expect(defined, `${id} is referenced but never defined`).toBe(true);
    }
  });
});

describe("rest-chime.wav", () => {
  const path = join(APP_DIR, "Sounds", "rest-chime.wav");
  const buf = readFileSync(path);

  it("exists in App/Sounds", () => {
    expect(buf.length).toBeGreaterThan(0);
  });

  it("is a PCM RIFF/WAVE file", () => {
    expect(buf.toString("ascii", 0, 4)).toBe("RIFF");
    expect(buf.toString("ascii", 8, 12)).toBe("WAVE");
    // Walk chunks to find "fmt " and read the audio format tag.
    let pos = 12;
    let audioFormat = -1;
    let sampleRate = 0;
    let channels = 0;
    let bitsPerSample = 0;
    let dataSize = 0;
    while (pos + 8 <= buf.length) {
      const chunkId = buf.toString("ascii", pos, pos + 4);
      const chunkSize = buf.readUInt32LE(pos + 4);
      if (chunkId === "fmt ") {
        audioFormat = buf.readUInt16LE(pos + 8);
        channels = buf.readUInt16LE(pos + 10);
        sampleRate = buf.readUInt32LE(pos + 12);
        bitsPerSample = buf.readUInt16LE(pos + 22);
      } else if (chunkId === "data") {
        dataSize = chunkSize;
        break;
      }
      pos += 8 + chunkSize + (chunkSize % 2);
    }
    expect(audioFormat).toBe(1); // PCM
    expect(sampleRate).toBeGreaterThan(0);
    expect(channels).toBeGreaterThan(0);
    expect(bitsPerSample).toBeGreaterThan(0);
    expect(dataSize).toBeGreaterThan(0);
  });

  it("is shorter than 30 seconds", () => {
    let pos = 12;
    let sampleRate = 0;
    let channels = 0;
    let bitsPerSample = 0;
    let dataSize = 0;
    while (pos + 8 <= buf.length) {
      const chunkId = buf.toString("ascii", pos, pos + 4);
      const chunkSize = buf.readUInt32LE(pos + 4);
      if (chunkId === "fmt ") {
        channels = buf.readUInt16LE(pos + 10);
        sampleRate = buf.readUInt32LE(pos + 12);
        bitsPerSample = buf.readUInt16LE(pos + 22);
      } else if (chunkId === "data") {
        dataSize = chunkSize;
        break;
      }
      pos += 8 + chunkSize + (chunkSize % 2);
    }
    const bytesPerSecond = sampleRate * channels * (bitsPerSample / 8);
    const durationSeconds = dataSize / bytesPerSecond;
    expect(durationSeconds).toBeGreaterThan(0);
    expect(durationSeconds).toBeLessThan(30);
  });
});

describe("rest ding", () => {
  const buf = readFileSync(join(APP_DIR, "Sounds", "rest-chime.wav"));
  const data = buf.indexOf("data", 12, "ascii");
  const samples = Array.from({ length: buf.readUInt32LE(data + 4) / 2 }, (_, i) => buf.readInt16LE(data + 8 + i * 2));

  it("is a short mono 44.1 kHz 16-bit ding", () => {
    expect(buf.readUInt16LE(22)).toBe(1);
    expect(buf.readUInt32LE(24)).toBe(44100);
    expect(samples.length / 44100).toBeGreaterThanOrEqual(0.6);
    expect(samples.length / 44100).toBeLessThanOrEqual(0.9);
  });

  it("peaks near -3 dBFS and starts and ends at silence (no clicks)", () => {
    const peak = samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
    expect(20 * Math.log10(peak / 32767)).toBeCloseTo(-3, 1);
    expect(samples[0]).toBe(0);
    expect(samples[samples.length - 1]).toBe(0);
  });
});

describe("audio session never interrupts other apps", () => {
  const speech = lf(readApp("MikeSpeechPlugin.swift"));

  it("launches in the ambient category", () => {
    expect(lf(readApp("AppDelegate.swift"))).toMatch(/setCategory\(\.ambient\)/);
  });

  it("plays the ding mixed over other audio, ducking it only while it rings", () => {
    const text = lf(plugin);
    expect(text).toMatch(/setCategory\(\.playback, mode: \.default, options: \[\.mixWithOthers, \.duckOthers\]\)/);
    expect(text).toMatch(/setActive\(false, options: \.notifyOthersOnDeactivation\)\s*\n\s*try\? session\.setCategory\(\.ambient\)/);
  });

  it("restores the mixing category after dictation", () => {
    expect(speech).toMatch(/if deactivateSession && !MikeRestChime\.isPlaying \{\s*\n\s*MikeRestChime\.releaseSession\(\)/);
    expect(speech).not.toMatch(/setActive\(false/);
  });
});

describe("SceneDelegate", () => {
  it("registers MikeWorkoutPlugin on the bridge", () => {
    expect(lf(sceneDelegate)).toMatch(/registerPluginInstance\(MikeWorkoutPlugin\(\)\)/);
  });
});

describe("plugin method names match nativeWorkout.ts", () => {
  it("exports exactly the methods the JS bridge calls", () => {
    const text = lf(plugin);
    // The JS bridge calls syncActivity and playRestChime on Plugins.MikeWorkout.
    expect(nativeWorkoutTs).toMatch(/syncActivity/);
    expect(nativeWorkoutTs).toMatch(/playRestChime/);
    // The plugin registers both as CAPPluginMethod and implements them as @objc funcs.
    expect(text).toMatch(/CAPPluginMethod\(name: "syncActivity"/);
    expect(text).toMatch(/CAPPluginMethod\(name: "playRestChime"/);
    expect(text).toMatch(/@objc func syncActivity\(/);
    expect(text).toMatch(/@objc func playRestChime\(/);
    // The jsName is what window.Capacitor.Plugins uses.
    expect(text).toMatch(/jsName = "MikeWorkout"/);
  });
});

describe("widget bundle", () => {
  it("lists MikeWorkoutLiveActivity()", () => {
    expect(lf(bundle)).toMatch(/MikeWorkoutLiveActivity\(\)/);
  });
});

describe("Snapshot reads every WorkoutActivity key", () => {
  it("reads each key of the WorkoutActivity interface from the dictionary", () => {
    // Extract the keys from the TS interface.
    const iface = lf(workoutActivityTs).match(/export interface WorkoutActivity \{([^}]*)\}/s);
    expect(iface, "WorkoutActivity interface should be found").not.toBeNull();
    const keys = [...iface![1].matchAll(/^\s*(\w+)[?]?:/gm)].map(m => m[1]);
    expect(keys.length).toBeGreaterThan(0);
    // Each key must appear as object["key"] in the Swift Snapshot init.
    const snapshot = lf(plugin).match(/init\?\(_ object: \[String: Any\]\) \{([\s\S]*?)\n    \}/);
    expect(snapshot, "Snapshot init should be found in MikeWorkoutPlugin.swift").not.toBeNull();
    for (const key of keys) {
      expect(snapshot![1], `Snapshot should read "${key}"`).toContain(`object["${key}"]`);
    }
  });
});

describe("Live Activity view", () => {
  it("renders an ActivityConfiguration for MikeWorkoutAttributes", () => {
    expect(lf(liveActivity)).toMatch(/ActivityConfiguration\(for: MikeWorkoutAttributes\.self\)/);
  });

  it("defines the attributes struct as ActivityAttributes", () => {
    expect(lf(attributes)).toMatch(/struct MikeWorkoutAttributes: ActivityAttributes/);
  });

  it("counts the rest down in digits in every place it can show, the shared Dynamic Island included", () => {
    const view = lf(liveActivity);
    const struct = (name: string) => view.match(new RegExp(`struct ${name}: View \\{[\\s\\S]*?\\n\\}`))![0];
    for (const name of ["MikeWorkoutReadout", "MikeWorkoutCompactTrailing", "MikeWorkoutMinimal"]) {
      expect(struct(name), name).toMatch(/case \.resting:[\s\S]*?if let rest = [\w.]*state\.rest \{\s*Text\(timerInterval: rest, countsDown: true\)/);
    }
  });
});

describe("the alert at the end of a rest", () => {
  const notifications = lf(readApp("MikeNotificationsPlugin.swift"));
  const alert = notifications.slice(notifications.indexOf("enum MikeRestAlert"));

  it("reads every field the bridge sends", () => {
    const bridge = notifications.slice(notifications.indexOf("@objc func setRestEnd"), notifications.indexOf("static let categoryIdentifier"));
    const fields = Object.keys(restAlert(undefined, true));
    expect(fields.sort()).toEqual(["body", "endAt", "sound", "template", "title", "tone", "volume"]);
    for (const field of fields) expect(bridge, field).toMatch(new RegExp(`call\\.get\\w+\\("${field}"\\)`));
  });

  it("shows the length of the rest, also for a rest the strap started on its own", () => {
    expect(alert).toContain("content.body = body ?? Self.body(seconds: Int(interval.rounded(.up)))");
    expect(alert).toContain('replacingOccurrences(of: "{time}", with: time)');
    expect(alert).not.toContain("Rest complete");
  });
});

describe("a rest that ends while the person is in another app", () => {
  const notifications = lf(readApp("MikeNotificationsPlugin.swift"));
  const alert = notifications.slice(notifications.indexOf("enum MikeRestAlert"));
  const ringer = lf(plugin).slice(lf(plugin).indexOf("enum MikeRestRinger"));

  it("may play audio in the background, and watches from launch", () => {
    expect(lf(readApp("Info.plist"))).toMatch(/<key>UIBackgroundModes<\/key>\s*<array>\s*<string>audio<\/string>\s*<string>bluetooth-central<\/string>/);
    expect(lf(readApp("AppDelegate.swift"))).toContain("MikeRestRinger.start()");
  });

  it("holds the session without lowering or stopping other audio, then rings the chosen sound at the chosen volume", () => {
    expect(ringer).toMatch(/func mixOnly\(\) \{\s*try\? AVAudioSession\.sharedInstance\(\)\.setCategory\(\.playback, mode: \.default, options: \[\.mixWithOthers\]\)/);
    expect(ringer).toContain("MikeRestChime.play(tone: MikeRestAlert.tone, volume: MikeRestAlert.volume)");
    expect(alert).toContain("MikeRestRinger.setRest(endAt: sound ? endAt : 0)");
  });

  it("never rings twice: the alert is muted only while the loop still plays, and the app stays quiet just after", () => {
    expect(ringer).toMatch(/guard silence\?\.isPlaying == true, inBackground else \{ return \}\s*MikeRestAlert\.mute\(endAt: end\)/);
    expect(lf(plugin)).toMatch(/func playRestChime\([\s\S]{0,160}guard !MikeRestRinger\.justRang else/);
  });

  it("never removes an alert that is already due", () => {
    const due = alert.indexOf("if endAt == 0 && pendingEnd > 0 && pendingEnd <= now * 1000 { return }");
    expect(due).toBeGreaterThan(-1);
    expect(due).toBeLessThan(alert.indexOf("center.removePendingNotificationRequests"));
  });
});
