# Bloom — Native Packaging (Stage 1: scaffold · Stage 2: device run)

**Status:** STAGE 1 COMPLETE (scaffold + tooling) · **STAGE 2 COMPLETE (bundle + device run + unsigned archive rehearsal)** — see §10.
**Prepared:** 2026-11-16 · **Role:** research/build sub-agent (native packaging)
**Repo:** `/Users/fin/.t3/projects/vitamin-tracker` · **Shell root:** [`native/`](/Users/fin/.t3/projects/vitamin-tracker/native)
**Companion docs:** [`TESTFLIGHT-PREFLIGHT.md`](TESTFLIGHT-PREFLIGHT.md) (capability pre-flight) · [`testflight-sources.json`](testflight-sources.json) · [`../verification/ios-testflight/STAGE2-DEVICE-RUN.md`](../verification/ios-testflight/STAGE2-DEVICE-RUN.md) (stage 2 evidence)

> **Nothing was published.** No app record, no bundle identifier registration, no certificate,
> no provisioning profile, no upload, no App Store Connect or Apple Developer account action, and
> no membership purchase. The bundle identifier is still a **placeholder** (`com.example.bloom`).
> Stage 2's archive is an **unsigned rehearsal** — not a distribution build and not a TestFlight upload.
> Stage 1's simulator build was an ad-hoc-signed Debug build for a generic simulator destination.

---

## 1. Owner decisions this stage implements

| Owner answer | Stage-1 consequence |
| --- | --- |
| **Active paid Apple Developer Program; this Mac is signed into that team** | The toolchain is ready to *build*; **no** Apple-side action was taken and none is authorised by this stage. The local team remains unconfirmed (see §6). |
| **Path A: package the existing web app** — Capacitor iOS shell, bundled web assets, offline persistence; **not** a remote website, **not** a live dev server, **not** a SwiftUI rewrite | The scaffold is a Capacitor iOS project whose WebView loads **only** the bundled local assets. No `server.url` is configured, so no remote page can ever be loaded. |

---

## 2. Pinned dependency versions

| Package | Pinned | Published | Why this version |
| --- | --- | --- | --- |
| `@capacitor/core` | **8.6.2** | 2026-11-12 | Current stable major (**8**). `latest` dist-tag; `next` is `9.0.0-rc.0` (release candidate — not pinned). |
| `@capacitor/ios` | **8.6.2** | 2026-11-12 | Same train as core; its peer dependency is `@capacitor/core: ^8.6.0`, satisfied by 8.6.2. |
| `@capacitor/cli` | **8.6.2** | 2026-11-12 | Same train. Declares `engines.node >= 22.0.0`; this machine runs Node **v26.11.1** ✓. |
| `capacitor-swift-pm` (SPM) | **8.6.2** (exact) | — | Pinned by the generated `ios/App/CapApp-SPM/Package.swift` and recorded in the committed `Package.resolved`. |

**Xcode/SDK compatibility:** Capacitor's iOS documentation states that **iOS 15+ is supported** and that **Xcode 26.0+ is required**. This machine has **Xcode 27.2 (27B52)** with the **iOS 27.2** device SDK and the **iOS 27.2** simulator SDK, and the generated project targets `IPHONEOS_DEPLOYMENT_TARGET = 15.0` — comfortably inside Capacitor 8's supported range.

**Package manager:** Capacitor 8 generated an **SPM-based** project by default (`ios/App/CapApp-SPM/Package.swift`), so **CocoaPods is not used** (CocoaPods 1.17.0 happens to be installed on this machine, but nothing depends on it).

### Documentation consulted (all fetched 2026-11-16)

| ID | Source | What it justified |
| --- | --- | --- |
| `CP1` | `https://capacitorjs.com/docs/ios` — *Capacitor iOS Documentation* | iOS 15+ support; Xcode 26.0+ requirement; `npx cap add ios` / `cap open ios` / `cap run ios` workflow; WKWebView runtime |
| `CP2` | `https://capacitorjs.com/docs/config` — *Capacitor Configuration* | `appId` / `appName` / `webDir` schema and semantics; `server.url` is for live-reload only; `server.allowNavigation` defaults to `[]` so external URLs open outside the WebView; `server.cleartext` defaults to `false` |
| `CP3` | `https://capacitorjs.com/docs/getting-started/environment-setup` — *Environment Setup* | NodeJS 22+ requirement; macOS required for iOS |
| `CP4` | `https://capacitorjs.com/docs/ios/spm` — *Swift Package Manager* | `--packagemanager SPM` support since Capacitor 6; how the CLI manages `CapApp-SPM` |
| `CP5` | `https://capacitorjs.com/docs/guides/splash-screens-and-icons` — *Splash Screens and Icons* | `@capacitor/assets` conventions (icon source ≥ 1024×1024) — consulted for reference; **not** used, so the Capacitor default splash/launch screen is untouched |
| `CP6` | `https://capacitorjs.com/docs/guides/security` — *Security Best Practices for Capacitor* | Never embed secrets in app code; keep privileged operations server-side |
| `CP7` | `https://registry.npmjs.org/@capacitor/core` (and `/cli`, `/ios`) — npm registry | Authoritative published versions and publish timestamps; `latest` = 8.6.2, `next` = 9.0.0-rc.0 |
| `CP8` | `native/node_modules/@capacitor/ios/Capacitor/Capacitor/WebViewDelegationHandler.swift` — the installed Capacitor source | The **actual** external-link behaviour (see §5) |

---

## 3. Project layout

```
native/
├── .gitignore                  # node_modules/, web/, artifacts/, build/, DerivedData/, exports/, secrets
├── package.json                # pinned Capacitor deps + task scripts
├── package-lock.json           # committed: exact transitive resolution
├── capacitor.config.ts         # appId / appName / webDir + production posture
├── assets/
│   └── icon-1024.png           # raster of the unchanged assets/icon.svg (opaque, 1024x1024)
├── web-placeholder/
│   └── index.html              # committed stage-1 placeholder (clearly labelled)
├── web/                        # GENERATED bundle dir (git-ignored) = Capacitor webDir
├── artifacts/                  # GENERATED manifests (git-ignored)
├── scripts/
│   ├── build-web-bundle.sh     # placeholder | bundle | verify
│   └── rasterize-icon.mjs      # SVG -> 1024px opaque PNG -> asset catalog
└── ios/                        # Capacitor-generated Xcode project (SPM)
    ├── App/App.xcodeproj
    ├── App/App/Info.plist
    ├── App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png
    ├── App/App/Base.lproj/LaunchScreen.storyboard   # Capacitor default, unchanged
    ├── App/App/public/         # GENERATED copy of web/ (git-ignored)
    └── App/CapApp-SPM/Package.swift                 # pins capacitor-swift-pm 8.6.2
```

**Two bundle directories on purpose:** `web-placeholder/` is the **committed source** of the stage-1 placeholder; `web/` is the **generated** bundle directory that Capacitor actually loads (`webDir: "web"`). Stage 2 replaces the contents of `web/` with the real v5 build.

---

## 4. The bundle-copy/build script (`native/scripts/build-web-bundle.sh`)

Three modes: `placeholder` (stage 1), `bundle` (stage 2), `verify` (re-check).

### Why it cannot mutate the repository root

| Root-safety property | How it is achieved |
| --- | --- |
| The root's `dist/` is never written | The build writes **only** to `native/web/` (`--outDir` pointing at an absolute path inside `native/`). The root `dist/` is neither written, emptied nor read. |
| The root's `vite.config.ts` / `index.html` are never edited | `--base=./` is a **command-line** override. Vite reads the root config and emits relative asset URLs without any file being changed on disk. The root's own `npm run build` keeps its current behaviour. |
| No dependency is installed or changed | The script invokes the root's **already-installed** `node_modules/.bin/vite`. It never runs `npm install` and never touches any root manifest. |
| No git state is changed | Only read commands are used: `git rev-parse`, `git status --porcelain`, `git diff --stat`. Nothing is committed, staged, stashed, checked out or cleaned. |
| The output is reproducible and attributable | Every build writes `native/artifacts/bundle-manifest.json`. |

### The `base: './'` handling

The root app's current build emits **absolute** asset URLs (`/assets/index-*.js`, `/assets/index-*.css`) because `vite.config.ts` sets no `base`. A `WKWebView` loading the bundle from `capacitor://localhost` would resolve `/assets/...` against the app origin and get nothing back. The script therefore builds with `--base=./`, which rewrites those references to `./assets/...` so they resolve relative to the bundle's `index.html`.

This was **verified mechanically on a synthetic fixture** (a throwaway `index.html` + `/assets/*` references in a scratch directory — *not* Bloom source): the same CLI form produced `./assets/index-*.js` and `./assets/index-*.css` in the output `index.html`. The script additionally **fails loudly** if the produced `index.html` still contains `src="/` or `href="/`.

### The provenance manifest (`native/artifacts/bundle-manifest.json`)

Records, for the exact source state that was copied:

* `gitHead`, `gitBranch`, `gitWorkingTreeDirty`, `gitTrackedDiffStat` (read-only git).
* SHA-256 of the tracked build inputs: `index.html`, `vite.config.ts`, `package.json`, `package-lock.json`, plus a tree hash and file count for `src/` and `public/`.
* For the output: `base: "./"`, the file count, a `treeSha256` over the sorted per-file hash list, and the **per-file SHA-256 of every bundled file** with its path.
* `bundleKind` distinguishes a `vite-build` bundle from the stage-1 placeholder, so a placeholder can never be mistaken for a real bundle.

`bash scripts/build-web-bundle.sh verify` re-hashes `native/web/` and compares it with the recorded `treeSha256`, failing on any mismatch.

**Stage 1 deliberately did NOT run `bundle` mode** — the v5 source is still being edited by the correction writer, so the real bundle must be produced from the settled source in stage 2.

---

## 5. Capability honesty (what the shell does and does not do)

| Requirement | Implementation | Evidence |
| --- | --- | --- |
| **No camera / barcode** | No camera or barcode plugin is installed; `@capacitor/core` + `@capacitor/ios` only. The built `Info.plist` contains **no** `NSCameraUsageDescription` (and no microphone/photos/location/health/notifications strings). | Verified in the built `App.app/Info.plist`. |
| **No push notifications** | No push plugin, no `aps-environment` entitlement, no `NSUserNotificationUsageDescription`. The web app's own transport stays preview-only (`src/lib/notificationTransport.ts` never schedules with the platform). | Config `plugins: {}`; built plist scan. |
| **No HealthKit / no login auth** | No plugin, no entitlement, no usage strings. The web app's sign-in screen remains a display-only screen with no managed auth. | Config + plist scan. |
| **No broad ATS exceptions** | The built `Info.plist` has **no `NSAppTransportSecurity` key at all**. `server.cleartext` is explicitly `false`. | `PlistBuddy: NSAppTransportSecurity -> Does Not Exist`. |
| **No remote website loading** | `server.url` is **not set**, so the WebView loads only the bundled local assets. The scaffold was built and run against a local placeholder, never a dev server. | `capacitor.config.ts`, generated `capacitor.config.json`. |
| **External links open in the system browser, not in-app** | `server.allowNavigation: []` (the Capacitor default). The installed Capacitor source (`WebViewDelegationHandler.swift`) cancels any top-level navigation that is not the app's own URL and hands it to `UIApplication.shared.open`, i.e. the **system browser**. The web app's NIH/USDA/ecfr source links therefore leave the app instead of replacing the local bundle. | `CP8` + config. |
| **No JS bridge surface for untrusted URLs** | No plugins are installed, so the Capacitor bridge exposes no plugin API; the bridge is injected into the app's own origin only, and no untrusted content is ever loaded into the WebView. | `plugins: {}`, `package.json`. |
| **No secrets in the bundle** | The bundle contains only built web assets. A scan of the built `App.app/public/` for `service_role`, `SUPABASE_SERVICE`, `USDA_API_KEY`, `ANON_KEY`, `PRIVATE_KEY` found **nothing**. The root `.env.example` holds placeholders only, and nothing reads `import.meta.env` at build time. | Scan output: "clean". |
| **Offline persistence** | The web app persists to `window.localStorage` (`src/lib/storage.ts`, `src/lib/reminderSchedule.ts`). A `WKWebView` keeps `localStorage` for the app's origin across launches, so the diary survives relaunch — **to be confirmed on device in stage 2**, not asserted here. | Stage-2 verification item. |
| **Glass is a web approximation** | The `backdrop-filter` treatment in `src/styles/global.css` is CSS. The shell does **not** render Apple Liquid Glass, and no claim of native Liquid Glass is made anywhere in this scaffold. | — |

### One deliberate change to a generated file

`ios/App/App/Info.plist`: the Capacitor template ships `UIRequiredDeviceCapabilities = [armv7]`. That is a stale 32-bit-ABI requirement; arm64-only devices (A11 and later) do not satisfy it. It was changed to `[arm64]`. This is a **build/install compatibility fix, not a design change** — no UI, colour, layout or launch screen was touched. The launch screen remains the untouched Capacitor default (`UILaunchStoryboardName = LaunchScreen`, Capacitor's own `LaunchScreen.storyboard` and `Splash.imageset`).

---

## 6. Bundle identifier status — PLACEHOLDER, PENDING

| Item | Value | Status |
| --- | --- | --- |
| `appId` in `native/capacitor.config.ts` | **`com.example.bloom`** | **PLACEHOLDER.** On the IANA-reserved example domain. Not registered in Certificates, Identifiers & Profiles; **not upload-ready** — no provisioning profile can be issued for it, so no signed archive and no TestFlight upload can be produced from it. Usable only for an unsigned/local build. |
| Candidate real identifier | `com.bootsphotography.bloom` | **PENDING primary confirmation.** Proposed only; **not registered, not claimed, not used**. |
| Team ID | **UNCONFIRMED locally** | The pre-flight found an *Apple Distribution* identity under `DB7Z964WPV` and an *Apple Development* identity under a **different** token, `2MMMHKB7YD`. The owner states this Mac is signed into the paid team, but the authoritative 10-character Team ID must be read from App Store Connect (Users and Access → Membership) before it is written into `ExportOptions.plist` or a signing target. |
| Display name | `Bloom` | Provisional (also the project's working title). App Store names are unique per localization. |

**Do not** register, assume, or claim either identifier before the primary confirms the team. The scaffold builds and runs with the placeholder; nothing else may proceed with it.

---

## 7. What was verified locally in stage 1

| Check | Result |
| --- | --- |
| `npx cap add ios` | ✔ Succeeded — generated `native/ios/` (SPM-based) and copied the placeholder into `ios/App/App/public/`. |
| `npx cap sync ios` | ✔ Succeeded — re-copied web assets and regenerated `capacitor.config.json`. |
| SPM resolution | ✔ `capacitor-swift-pm` resolved from GitHub at exactly **8.6.2**; `Package.resolved` committed. |
| Simulator build | ✔ **`BUILD SUCCEEDED`** — `xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug -destination 'generic/platform=iOS Simulator' build` (Xcode 27.2, iOS SDK 27.2). Ad-hoc ("Sign to Run Locally") signature, `TeamIdentifier=not set`, no embedded provisioning profile, no distribution certificate used. |
| Built bundle identity | `CFBundleIdentifier = com.example.bloom`, `CFBundleShortVersionString = 1.0`, `CFBundleVersion = 1`. |
| Built app capabilities | No ATS key, no camera/mic/photos/location/health/notification usage strings, no secrets in `public/`. |
| App icon pipeline | The rasterized 1024×1024 icon reached the built app (Xcode emitted `AppIcon60x60@2x.png` at 120×120 with the original indigo mark and glyph). |
| `--base=./` mechanism | ✔ Verified on a synthetic fixture in a scratch directory (absolute `/assets/...` in → relative `./assets/...` out). The real bundle was **not** built. |
| **Not** verified | No app launched; no device or simulator UI was touched; no relaunch/persistence check; no archive; no export; no upload; no TestFlight group; no external-link tap test. |

The 205 MB DerivedData build cache was deleted after verification, and the scratch fixture directories were removed.

---

## 8. Stage 2 — remaining steps (exact)

**Gate:** stage 2 starts only after the v5 correction writer has settled `src/`, `tests/` and `docs/verification/v5/`, and after the primary confirms the Team ID (and therefore the real bundle identifier).

1. **Confirm identity.** Primary reads the authoritative Team ID from App Store Connect and confirms the final bundle identifier. Update `native/capacitor.config.ts` (`appId`) and the Xcode target's `PRODUCT_BUNDLE_IDENTIFIER` to the confirmed values, and update `MARKETING_VERSION` / `CURRENT_PROJECT_VERSION` for the first beta.
2. **Build the real bundle.** `bash native/scripts/build-web-bundle.sh bundle` — builds the settled root web app into `native/web/` with `--base=./`, then writes `native/artifacts/bundle-manifest.json` with the source git state, the tracked-input hashes and the per-file hashes of the bundle.
3. **Verify the bundle.** `bash native/scripts/build-web-bundle.sh verify` (must pass), plus a manual read of `native/web/index.html` confirming relative asset paths and the presence of the real v5 entry point.
4. **Re-sync the native project.** `cd native && npx cap sync ios` — copies the real bundle into `ios/App/App/public/`.
5. **Secret scan the bundle.** `grep -rIl -E "service_role|SUPABASE_SERVICE|USDA_API_KEY|ANON_KEY|PRIVATE_KEY" native/ios/App/App/public/` must return nothing.
6. **Simulator build.** `xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug -destination 'generic/platform=iOS Simulator' -derivedDataPath native/build/DerivedData build`.
7. **Device run + UI verification (T3 device flow only).** Use the recorded device: `hostId 'local'`, `deviceId '359EC926-1A26-4A7E-9BE7-A7796A54FA36'` (iPhone 18 Pro, iOS 27.0). Stage 2 must call **`device_open` for its own bound `agent-device` command** and drive **all** UI through it — launch, tap, text entry, alerts, screenshots — plus `device_screenshot`. **`simctl`/`adb`/`ssh` must never be used for UI**; `simctl`/`xcodebuild` remain acceptable for build/install only where `agent-device` cannot. Never touch another session's device or automation lease.
8. **Smoke checks on device:** the app launches to the real v5 UI from the local bundle; the diary persists across a relaunch (`localStorage` survives); an external source link (e.g. an NIH factsheet in the Education screen) opens in the **system browser** and leaves the app; the app works with the network disabled; no console error appears that indicates a missing asset.
9. **Captures.** Screenshots into `docs/verification/ios-testflight/` (reserved for stage 2) — nothing was created there in stage 1.
10. **Signing + archive + export.** Only after the Team ID and identifier are confirmed: set the signing team, archive (`xcodebuild -archivePath … -destination 'generic/platform=iOS' archive`), then `xcodebuild -exportArchive` with an `ExportOptions.plist` (`method: app-store-connect`, `teamID: <confirmed>`, `destination: export`), and upload via Xcode Organizer or `xcrun altool --upload-app`. **An unsigned archive is not a TestFlight upload**, and the app record must exist in App Store Connect before the first upload.
11. **TestFlight, internal only.** Create an internal group, add the build, add internal testers (team members only). No external testers, no public link, no App Store publication.

---

## 9. Explicit non-claims (as recorded at the end of stage 1 — partly superseded by §10)

* ❌ No app record, bundle identifier registration, certificate, provisioning profile, upload, App Store Connect action, agreement acceptance, or membership change occurred.
* ❌ No archive or distribution build was produced; the only build was an ad-hoc-signed Debug build for a generic simulator destination.
* ❌ No app was launched and no device or simulator UI was driven or touched.
* ❌ The real v5 bundle was **not** built or copied — `native/web/` currently holds only the stage-1 placeholder.
* ❌ The bundle identifier is a placeholder (`com.example.bloom`); the team remains unconfirmed locally.
* ❌ No native UI, design, layout, colour or icon identity was created or redesigned.

---

## 10. Stage 2 — the settlement run (2026-11-16)

Authorised once the v5 source settled (coordinator verification: typecheck 0, build 0,
252/252 unit, 71/71 e2e). Full evidence, hash tables, smoke matrix and captures:
[`docs/verification/ios-testflight/STAGE2-DEVICE-RUN.md`](../verification/ios-testflight/STAGE2-DEVICE-RUN.md).

Executed, with real exit codes:

| Step | Command | Result |
| --- | --- | --- |
| 1 | `bash native/scripts/build-web-bundle.sh bundle` | **0** — real v5 bundle, 93 files, 1.2 MB, `treeSha256 4d615081…c7bfb` |
| 2 | `bash native/scripts/build-web-bundle.sh verify` | **0** — manifest re-hash matches |
| 3 | `npx cap sync ios` | **0** — 95 files in `public/`, all 93 shared files byte-identical |
| 4 | secret + absolute-path scan | clean — no keys, no dev URLs, no absolute build-asset paths |
| 5 | `xcodebuild … -destination 'generic/platform=iOS Simulator' build` | **0** — `BUILD SUCCEEDED` |
| 6 | device install + launch via the bound `agent-device` from `device_open` | **PASS** — iPhone 18 Pro, iOS 27.0 |
| 7 | 17-check on-device smoke | **17/17 PASS** — diary, search, portion, persistence, plan, rhythm, reminders, timing light/dark, external links, safe area |
| 8 | unsigned archive rehearsal (`CODE_SIGNING_ALLOWED=NO`) | **0** — `ARCHIVE SUCCEEDED`, unsigned, no profile, 9.6 MB |

Still true after stage 2: no signing, no export, no upload, no Apple account action, and the
bundle identifier is **still the placeholder** — so §9's non-claims about publication all hold.
The upload gate now sits on one input: the primary's confirmation of the Team ID
(`DB7Z964WPV`, candidate id `com.bootsphotography.bloom`) and acceptance of the final
v5 + native artifact.

Two findings worth carrying into the beta (detail in the stage-2 doc):

- **F1 (fix before beta).** `.search-input` and `.field-input` at `font-size: 14px` make iOS WebKit
  zoom the viewport on focus, clipping the right column and pushing the dock off-screen until
  the app is relaunched. A 16 px minimum on form controls resolves it. This is invisible to
  desktop-browser testing, which is why the settled web suite did not catch it.
- **F2.** The dock's XCTest-reported accessibility frames overlap and are far too wide, so
  ref-based hits land on the wrong item; the rendered geometry is correct. Affects assistive
  and automated interaction, not the visual layout.
