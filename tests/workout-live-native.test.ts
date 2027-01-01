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

  it("replaces a single time-sensitive request and only cancels it before expiry", () => {
    expect(readApp("App.entitlements")).toMatch(/com\.apple\.developer\.usernotifications\.time-sensitive<\/key>\s*<true\/>/);
    expect(alert).toContain('static let identifier = "mike-rest"');
    expect(alert).toMatch(/if sound \{[^}]*content\.interruptionLevel = \.timeSensitive/);
    expect(alert).toMatch(/pendingEnd > requestedAt\s*\{\s*center\.removePendingNotificationRequests/);
    expect(alert.match(/removePendingNotificationRequests/g)).toHaveLength(1);
    expect(alert).toContain("UNTimeIntervalNotificationTrigger(timeInterval: max(0.01, interval), repeats: false)");
    expect(alert).toContain("try await center.add(UNNotificationRequest(identifier: identifier");
  });

  it("keeps a deadline crossed in the background with iOS on immediate resume", () => {
    expect(sceneDelegate).toMatch(/sceneDidEnterBackground[^{}]+\{\s*MikeRestAlert.setForeground\(false\)/);
    expect(sceneDelegate).toMatch(/sceneWillEnterForeground[^{}]+\{\s*MikeRestAlert.setForeground\(true\)/);
    expect(alert).toContain('content.userInfo = ["endAt": endAt]');
    expect(alert).toContain("endAt < foregroundSince");
    expect(sceneDelegate).toContain("MikeRestAlert.systemOwnsBell(endAt: endAt) ? [.sound] : []");
    expect(plugin).toMatch(/call\.getDouble\("endAt"\), MikeRestAlert\.systemOwnsBell[^{}]+\{\s*call\.resolve\(\)\s*return/);
  });

  it("reads every field the bridge sends", () => {
    const bridge = notifications.slice(notifications.indexOf("@objc func setRestEnd"), notifications.indexOf("static let categoryIdentifier"));
    const fields = Object.keys(restAlert(undefined, true));
    expect(fields.sort()).toEqual(["body", "endAt", "sound", "template", "title", "tone"]);
    for (const field of fields) expect(bridge, field).toMatch(new RegExp(`call\\.get\\w+\\("${field}"\\)`));
  });

  it("shows the length of the rest, also for a rest the strap started on its own", () => {
    expect(alert).toContain("content.body = body ?? Self.body(seconds: Int(interval.rounded(.up)))");
    expect(alert).toContain('replacingOccurrences(of: "{time}", with: time)');
    expect(alert).not.toContain("Rest complete");
  });
});

describe("a rest that ends off screen with the silent switch on", () => {
  const ringer = lf(plugin).slice(lf(plugin).indexOf("enum MikeRestRinger"));
  const notifications = lf(readApp("MikeNotificationsPlugin.swift"));
  const scene = lf(sceneDelegate);

  it("may play audio in the background, and keeps awake only while a rest runs off screen", () => {
    expect(lf(infoPlist)).toMatch(/<key>UIBackgroundModes<\/key>\s*<array>\s*<string>audio<\/string>/);
    expect(scene).toMatch(/sceneWillResignActive[^{}]+\{\s*MikeRestRinger\.hold\(\)/);
    expect(scene).toMatch(/sceneDidBecomeActive[^{}]+\{\s*MikeRestRinger\.letGo\(\)/);
    expect(ringer).toContain("guard end > 0, left > 0, !MikeSpeechPlugin.isListening else { return }");
    expect(ringer).toContain("guard MikeRestChime.pendingEnd > 0 else { return letGo() }");
  });

  it("waits under other audio without lowering it", () => {
    expect(ringer).toMatch(/func mixOnly\(\) \{\s*try\? AVAudioSession\.sharedInstance\(\)\.setCategory\(\.playback, mode: \.default, options: \[\.mixWithOthers\]\)/);
  });

  it("rings once: the notification loses its sound only while the loop still plays", () => {
    expect(ringer).toMatch(/guard silence\?\.isPlaying == true, inBackground else \{ return \}\s*MikeRestAlert\.mute\(endAt: end\)/);
    expect(notifications).toContain("endAt < foregroundSince && endAt != muted?.endAt");
  });

  it("never ends in silence: the app takes the bell before the alert is muted, and gives it back if either step fails", () => {
    const mute = notifications.slice(notifications.indexOf("static func mute(endAt: Double)"), notifications.indexOf("static func ringInstead"));
    const taken = mute.indexOf("queue.sync { muted = (endAt, request?.content) }");
    expect(taken).toBeGreaterThan(-1);
    expect(taken).toBeLessThan(mute.indexOf("try await center.add("));
    expect(mute).toMatch(/\} catch \{\s*(?:\/\/[^\n]*\s*)?queue\.sync \{ muted = nil \}/);
    expect(notifications).toMatch(/static func ringInstead\(endAt: Double\)[\s\S]*guard let muted, muted\.endAt == endAt[\s\S]*UNNotificationRequest\(identifier: identifier, content: content, trigger: nil\)/);
    expect(lf(plugin)).toMatch(/endAt: endAt\) \{ played in\s*if !played \{ MikeRestAlert\.ringInstead\(endAt: endAt\) \}\s*MikeRestRinger\.letGo\(\)/);
  });
});
