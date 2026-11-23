# Bloom — TestFlight PRE-FLIGHT (read-only capability inspection)

**Status:** PRE-FLIGHT ONLY. Nothing was created, registered, uploaded or published.
**Prepared:** 2026-11-16 · **Role:** research sub-agent (read-only inspection + documentation)
**Repo:** `/Users/fin/.t3/projects/vitamin-tracker` at commit `8741bc8` ("Initial commit"), branch `main`
**Companion file:** [`testflight-sources.json`](testflight-sources.json) (source list, IDs `TF1`–`TF17`)

> **Nothing in this document has been executed against Apple.** No app record, no bundle identifier
> registration, no certificate generation, no profile change, no upload, no tester invitation, no
> terms acceptance, no membership purchase. Every Apple-side action below is written as a *future*
> step for an approved worker, gated on the owner's pending answers.

---

## 0. Scope and hard boundaries of this pass

| Did (read-only) | Did **not** do |
| --- | --- |
| Read `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`, `.gitignore`, `src/`, `public/`, `backend/`, `supabase/`, `docs/backend/` (structure + headers only) | Did not modify `src/`, `backend/`, `supabase/`, `package.json`, `package-lock.json`, `README.md`, `docs/design/`, `docs/backend/`, `docs/research/`, `docs/verification/` |
| Ran `xcodebuild -version`, `-showsdks`, `-checkFirstLaunchStatus`, `xcrun --sdk … --show-sdk-version`, `xcrun --find …`, `xcrun simctl list runtimes/devicetypes/devices available` (listing only) | Did not run `simctl boot/launch/install/screenshot` or any simulator UI interaction; did not touch the 3 simulators currently Booted by other sessions |
| Ran `security find-identity -v -p codesigning` (metadata only) | Did not export private keys, did not dump keychain plists/accounts, did not scan for API keys, did not read any unrelated repo or home-directory path |
| Fetched 17 official Apple documentation pages (see `testflight-sources.json`) | Did not sign in to App Store Connect or the Apple Developer portal; did not verify membership, team, or roles |
| Created this file and `testflight-sources.json` (the only two writes) | Did not run `npm run build`, `npm test`, `npm run e2e` (a concurrent v5 code review owns the test suites); did not touch `dist/` |

---

## 1. Capability facts

### 1.1 Verified locally (2026-11-16)

**Toolchain**

| Item | Verified value | Command used |
| --- | --- | --- |
| Developer dir | `/Applications/Xcode.app/Contents/Developer` | `xcode-select -p` |
| Xcode | **27.2**, build **27B52** | `xcodebuild -version` |
| Swift | **6.4.2** (`swiftlang-6.4.2.1.9 clang-2100.4.1.1`), swift-driver 1.168.6 | `swift --version` |
| iOS device SDK | **27.2** (`iphoneos27.2`) | `xcodebuild -showsdks`, `xcrun --sdk iphoneos --show-sdk-version` |
| iOS simulator SDK | **27.2** (`iphonesimulator27.2`) | `xcrun --sdk iphonesimulator --show-sdk-version` |
| Other SDKs present | macOS 27.2, tvOS 27.2, visionOS 27.2, watchOS 27.2, DriverKit 27.2 | `xcodebuild -showsdks` |
| Xcode first-launch / license | **Accepted** (exit 0, no output) | `xcodebuild -checkFirstLaunchStatus` |
| Xcode vs App Store Connect minimum | Xcode **27.2** satisfies the current upload rule — an iOS app must be *built using* Xcode **26 or later** (upload itself accepts Xcode 14 or later) | `TF8` (upload-builds), supported Xcode versions table |

**Upload / export tooling (read-only availability only — nothing was uploaded)**

| Tool | `xcrun --find` result | Notes |
| --- | --- | --- |
| `xcodebuild` | found | `/Applications/Xcode.app/Contents/Developer/usr/bin/xcodebuild` |
| `altool` | found | Runs; self-reports **version 27.10.4 (2.2)**, real binary at `…/SharedFrameworks/ContentDelivery.framework/Resources/altool`. Supports `--validate-app` / `--upload-app`. **No upload was attempted.** |
| `notarytool` | found | Version **1.1.4 (43)** — macOS notarization only; irrelevant to TestFlight. |
| `stapler` | found | Notarization only; irrelevant to TestFlight. |
| `iTMSTransporter` | path found, **not usable** | `iTMSTransporter --version` answers: *iTMSTransporter is now part of Transporter* and asks for the Mac App Store app. `Transporter.app` is **not** installed under `Xcode.app/Contents/Applications/`. |
| `actool`, `ibtool`, `simctl` | found | Asset compiler, interface builder, simulator control. |
| `Transporter`, `xcassets` | **error** (exit 17664) | Not standalone binaries — expected, not a fault. |
| `xcrun` itself | error "Failed to locate 'xcrun'" | Expected: `xcrun` is a shim, not an SDK tool. |

**Simulator inventory (listing only — no device was booted, launched or interacted with)**

* Runtimes installed: **exactly 1** — `iOS 27.0 (27.0 - 24A434)` → `com.apple.CoreSimulator.SimRuntime.iOS-27-0`.
* Device types available: **133**. Devices available: **13** (iPhone 18 Pro, iPhone 18 Pro Max, iPhone 17e, iPhone Air, iPhone 17, iPad Pro 13-inch (M5), iPad Pro 11-inch (M5), iPad mini (A17 Pro), iPad Air 13-inch (M4), iPad Air 11-inch (M4), iPad (A16), plus two devices owned by another project's sessions: *Blotbook Capture iPad Pro 13* and *Blotbook XCTest Repair 20261105*).
* **3 of those devices are currently `Booted`** (iPhone 18 Pro, iPhone 17e, iPad Pro 11-inch (M5)). They belong to other sessions — **do not reuse, relaunch or close them**.
* ⚠️ **SDK/runtime mismatch:** the installed SDK is **27.2** but the only runtime is **27.0**. A 27.2-SDK build may not run cleanly on the 27.0 runtime. Installing the matching `iOS 27.2` runtime is a toolchain action, **not performed here**.

**Signing identity metadata (names/count only — no key material touched)**

`security find-identity -v -p codesigning` → **2 valid identities**:

```
1) "Apple Distribution: FINLEY GRAHAM BOOTS (DB7Z964WPV)"
2) "Apple Development: FINLEY GRAHAM BOOTS (2MMMHKB7YD)"
```

* A 10-character team-identifier-shaped token appears in each certificate subject. **The two tokens differ**, so the effective **Team ID is NOT confirmed** by this check and must be read from the Apple Developer account (see §3).
* One Apple Distribution certificate and one Apple Development certificate for the same human name. Their validity windows, expiry dates and which team they actually belong to were **not** inspected beyond the metadata line.

**Project shape (this repo)**

* **Web package only.** No `.xcodeproj`, `.xcworkspace`, `.swift`, `Package.swift`, `capacitor.config.*`, `.pbxproj`, `.plist` or `.entitlements` anywhere outside `node_modules` (searched to depth 3 → **0 matches**). There is **no iOS project to build, archive or upload**.
* Stack: React 18.3.1 + TypeScript 5.6.3 + Vite 6.0.3, plain CSS (`src/styles/global.css`). Scripts: `dev`, `build` (`tsc --noEmit -p tsconfig.json && vite build`), `typecheck`, `test` (vitest), `e2e` (playwright), `preview`.
* `vite.config.ts`: `@vitejs/plugin-react`, dev server port 5173 (`strictPort`), and the vitest block inline (`environment: "happy-dom"`, `include: "tests/**/*.test.{ts,tsx}"`, `setupFiles: "tests/setup.ts"`). **No `base` override** → default `/`.
* `dist/` **exists** (93 files, built 2026-11-16 19:30) and is git-ignored (`.gitignore:2`). It was **not** rebuilt or modified here.
* ⚠️ `dist/index.html` references assets with **absolute** paths (`/assets/index-*.js`, `/assets/index-*.css`, `/assets/icon-*.svg`). Under `file://` these resolve to the filesystem root and **will not load** inside a `WKWebView` unless Vite is built with `base: "./"` (or the bundle is served by a local scheme handler). This is the single most likely first-run failure for Path A.
* `public/` holds only `design-assets/` SVGs (v2 / v4 / v5 sets). No web-app manifest, no service worker → the current build **cannot be installed as a PWA**; a native wrapper is required for a home-screen app.
* `src/` (50 files) contains **no** `fetch(`, no `supabase`, no `import.meta.env` reference → the UI is fully self-contained and its data ships in the bundle.
* Persistence is `window.localStorage` only (`src/lib/storage.ts`, `src/lib/reminderSchedule.ts`).
* Notifications are **preview-only by construction**: `src/lib/notificationTransport.ts` never calls `Notification.requestPermission`, never schedules with the platform, and reports `capability: "preview_only"` / `scheduled: false`.
* **No barcode / camera path** in the app: no `BarcodeDetector`, no `getUserMedia`, no `PushManager`, no `navigator.serviceWorker` anywhere in `src/`. Barcode lookup exists only as a **server-side plan** in `backend/food-data/` + `docs/backend/food-data-and-barcodes.md`.
* Auth: `src/components/SigninScreen.tsx` states that managed auth is not configured in this preview; there is no auth provider wired in.
* Backend: `backend/` is a **spec/reference tree** (`food-data/`, `reminders/`, `src/data-adapter.ts`, `src/validation.ts`, `types/`) with **no server entry point and no `package.json`**. `supabase/` is a **local scaffold only** (`project_id = "bloom-local"`, Docker/Podman not available), **not deployed** and **not referenced from `src/`**. `.env.example` holds placeholders only.
* Glass treatment is a **web approximation**: `src/styles/global.css` uses `backdrop-filter: blur(20px) saturate(160%)` with an `@supports` fallback and a `prefers-reduced-motion`/engine branch. There is **no** Apple Liquid Glass API usage anywhere in the repo.

### 1.2 Explicitly NOT checked (cannot be verified locally)

* **Apple Developer Program membership** — paid/active, enrolment type (Individual vs Organization), expiry, and whether the enrolled agreements are signed. Locally unverifiable.
* **Team ID** — the authoritative 10-character team identifier. The certificate metadata shows two *different* candidate tokens; only the Apple Developer account settles this.
* **App Store Connect access and roles** — whether the owner's Apple ID is signed in to App Store Connect, and whether it holds Account Holder / Admin / App Manager / Developer / Marketing. Not signed in, not queried.
* **Whether an app record or SKU already exists** for the name "Bloom" — requires App Store Connect access.
* **Certificate validity windows / expiry**, profile inventory, and whether the existing certificates are cloud-managed — not inspected beyond the identity metadata line.
* **Two-factor authentication** state on the Apple Account (Apple requires it for App Store Connect sign-in).
* **Altool/Transporter credential path** — no App Store Connect API key, Issuer ID, Key ID or `.p8` was sought, read or created. If one is needed later, the coordinator handles it via `request_secret`; **never ask for it in chat**.
* No network upload, no validation round-trip, no build-processing observation was performed.

---

## 2. Minimal beta path per architecture choice

The owner's architecture answer is **pending**. Both paths below are *plans only* — **no wrapper, no Xcode project, no native code is written now**, and both are blocked on §3.

### Path A — Package the existing web app (recommended for the fastest first iPhone beta)

**Why it is the fastest:** the approved Figma-designed web flow already exists and is verified in `docs/verification/v5/`; a wrapper reuses it verbatim with no native UI rebuild. **No new UI or design work is implied by this path.**

Future steps (exact, in order):

1. **Decide the wrapper form** (owner-level choice, still pending): hand-rolled `WKWebView` shell (smallest, no new dependencies) **or** Capacitor (more batteries-included, adds a dependency and its own build step). Both need a real Xcode project — neither exists yet.
2. **Make the web bundle loadable offline.** `npm ci && npm run build` → `dist/`, and change Vite's `base` to `"./"` so `dist/index.html` resolves `./assets/…` instead of `/assets/…` under `file://`. (`vite.config.ts` is out of scope for *this* pass; it becomes an approved worker's file.)
3. **Create the iOS project** (Xcode → File → New → Project → iOS → App). Set `PRODUCT_BUNDLE_IDENTIFIER` to the **registered** bundle identifier from §3 — never a placeholder (§4). Set a deployment target and a display name; enable the App Icon asset catalog.
4. **Bundle the web assets**: add `dist/` to the target as a **folder reference** with "Copy items if needed" so it ships in the app bundle; point the `WKWebView` at `Bundle.main.url(forResource: "index", withExtension: "html")`.
5. **Signing**: in the target's Signing & Capabilities, select the team, keep automatic signing on (Xcode-managed certificates), and let Xcode create the provisioning profile. The bundle ID must match an **explicit App ID** already registered by that team.
6. **Version/build numbers**: `CFBundleShortVersionString` = user-visible version (e.g. `0.1.0`); `CFBundleVersion` = build number (e.g. `1`). Per Apple, the build key identifies the build iteration and is "required by the App Store" (`TF13`); every re-upload needs a **higher** build number for the same version.
7. **Run on the simulator** (no physical device needed): §4 commands. Then **UI verification must go through the T3 device flow** (§6), not `simctl`.
8. **Archive → distribute → upload**: §4 commands, or Xcode Organizer → *Distribute App* → *App Store Connect* → *Upload*.
9. **App Store Connect**: create the app record if it does not exist (§3, §4), then TestFlight → create an **internal** group → add the build → add internal testers → wait for build processing → testers receive the build.

**Capability boundary — stated honestly, because Path A is a web app in a shell:**

* ✅ **A locally bundled web app runs its UI offline.** The UI, the food/nutrient data and the diary all ship in the bundle; no network is required to open the app and use the diary.
* ❌ **A remote-website-loading wrapper is a different capability.** If the wrapper points at a live `https://` build instead of the bundled `dist/`, the app is only as good as that URL's reachability, needs ATS/network configuration, cannot be verified as a self-contained offline app, and there is currently **no hosted URL** for this build anyway. For TestFlight internal-only this is technically permissible, but it is **not** the same deliverable as a bundled offline app and would need an explicit owner decision.
* ❌ **The "glass dock" is a web approximation.** `backdrop-filter` in CSS is **not** Apple Liquid Glass. Path A must never be described as native Liquid Glass rendering; it is the approved web design rendered inside a `WKWebView`.
* ❌ **Backend auth / barcode / notifications remain unconfigured** in v5 and are **not** fixed by wrapping: no auth provider is wired, no camera/barcode API is used, the notification transport is preview-only with no push provider and no service worker, and the Supabase project is a local scaffold that was never deployed. **All data stays on the device** (`localStorage`). Building those capabilities is separate, later work.
* ⚠️ A web-app-in-shell is a legitimate **internal TestFlight** subject, but it attracts **App Review Guideline 4.2 (minimum functionality)** scrutiny at App Review. That matters only for a future public submission — **no App Store publication is implied by this plan**.

### Path B — Separate native SwiftUI app (steps only)

Future steps:

1. New Xcode project (iOS App, SwiftUI lifecycle), same identifier/signing/upload steps as Path A (§3, §4).
2. Implement the approved design natively: `docs/design/v5/tokens.json` + `docs/design/v5/contexts/*` + `docs/design/v5/screens/*` are the source of truth; SwiftUI components mirroring the v5 screens (daily plan, entry, meal idea, reminders, rhythm, timing) plus the account/nutrients/search surfaces already designed.
3. Replace the preview-only web capabilities with native ones: `UNUserNotificationCenter` for scheduled reminders (with `UNUserNotificationCenter` authorization), VisionKit/AVFoundation for barcode capture (`VNDetectBarcodesRequest`), Keychain + *Sign in with Apple* for the auth screen, SwiftData/Core Data or Keychain for persistence.
4. Then the same archive → distribute → upload → internal TestFlight flow (§4).

**Trade-off (honest):** Path B is materially slower to a first beta (full native rebuild of every v5 screen) but is the only path that yields native Liquid Glass, native notifications, native barcode capture, native accessibility/perf behaviour, and a defensible App Review story. Path A is faster to a first beta but ships the web approximation and none of the native capabilities.

---

## 3. Missing inputs required **before** any final Apple identifier or app record is created

Each item blocks a specific action. None may be guessed, and none may be substituted by a local placeholder.

| # | Missing input | Why it blocks | Exact owner-facing question |
| --- | --- | --- | --- |
| 1 | **Apple Developer Program membership status** (paid, active, not expired; Individual or Organization) | TestFlight upload requires the program; membership creates the App Store Connect account. If expired, the two local certificates cannot be used and no upload is possible. | "Is the Apple Developer Program membership paid and active right now, and is it Individual or Organization?" |
| 2 | **Authoritative Team ID** (10 characters) | It must be in every `ExportOptions.plist`, in the target's Signing team, and it decides which App IDs/profiles you can create. The two certificates show **different** tokens, so the local value cannot be trusted. | "What is the Team ID shown in App Store Connect → Users and Access → Membership?" |
| 3 | **Final owned bundle identifier** | Must be reverse-DNS over a domain the owner controls, registered as an **explicit App ID** by an Account Holder/Admin, and must **match the Xcode target's Summary bundle ID exactly** (`TF12`). Copying another app's identifier is invalid. | "Which domain do you own for the bundle ID (e.g. `com.<your-domain>.bloom`)?" |
| 4 | **Available display name** | App Store names are unique per localization; "Bloom" is **provisional** (it is also the working title of this project). If taken by another developer, you need trademark rights or a different name. | "Is the name 'Bloom' free to use, and do you have trademark rights if it isn't?" |
| 5 | **App Store Connect role of the operator** | Required role per action: create app record = Account Holder / Admin / **App Manager**; upload a build = Account Holder / Admin / App Manager / Developer; create an internal group = Account Holder / Admin / App Manager / Developer / Marketing; beta export-compliance = Account Holder / Admin / App Manager; register an App ID = **Account Holder or Admin** only. | "Which App Store Connect role does the person doing this work hold?" |
| 6 | **Does an app record / SKU already exist?** | You cannot create a second record for a name already in your account, and you cannot add an app at all until the Account Holder has signed the latest agreement in the Business section (`TF5`). | "Does an app record for this name already exist, and are the agreements signed?" |
| 7 | **Upload authentication method** | Either an App Store Connect **API key** (Issuer ID + Key ID + `.p8`, for `xcrun altool`/Transporter/Xcode Organizer) or an **app-specific password** for `altool -u/-p`. Never requested in chat — coordinator routes it via `request_secret`. | "Which credential should the upload use?" |
| 8 | **Two-factor auth on the Apple Account** | Apple requires 2FA for App Store Connect sign-in. | "Is 2FA enabled on the Apple Account for this team?" |
| 9 | **Deployment target / minimum iOS version** | Determines the minimum `IPHONEOS_DEPLOYMENT_TARGET` in the new project and the simulator OS you can test on (only **iOS 27.0** runtime exists locally). | "Which minimum iOS version should the beta support?" |

### Placeholder convention (explicitly **not** upload-ready)

If the owner wants to start local work before the real identifier exists, the only acceptable placeholder is a **clearly unregistered, clearly non-production** string on the reserved example domain, e.g.:

```
com.example.bloom        # placeholder — NOT registered, NOT upload-ready
```

* It is **not registered** in Certificates, Identifiers & Profiles; no App ID exists for it.
* It is **not upload-ready**: no provisioning profile can be issued for it, so no signed archive and no TestFlight upload can ever be produced from it.
* It is usable **only** for an **unsigned local/simulator build** to shake out the UI, and it must be replaced by the real identifier before any signing or upload step.
* It must **never** be confused with a real identifier, and it must never be reused from another app.

---

## 4. Readiness checklist with exact current commands

**Honest labels for every row:** an **unsigned archive is NOT a TestFlight upload**; nothing below has been created, registered or uploaded. Commands are written for the moment an iOS project exists (paths shown as `ios/Bloom.xcodeproj`); today they would fail with "no such project" because **no iOS project exists**.

### 4.1 Web build (needed for Path A, and for verifying the bundle is loadable)

```sh
cd /Users/fin/.t3/projects/vitamin-tracker
npm ci
npm run build          # tsc --noEmit && vite build  ->  dist/
```

*⚠️ Required one-line change before shipping `dist/` in a `WKWebView`: set `base: "./"` in `vite.config.ts`, otherwise `dist/index.html`'s absolute `/assets/...` references will not resolve under `file://`.*
*Label: produces static web output only. Not an iOS build, not an archive, not an upload.*

### 4.2 Simulator run (once the Xcode project exists) — no physical device required

```sh
xcodebuild -project ios/Bloom.xcodeproj -scheme Bloom \
  -configuration Debug \
  -destination 'platform=iOS Simulator,name=iPhone 18 Pro,OS=27.0' \
  build
```

*Label: an unsigned, un-signed-for-device Debug build for a local simulator. It proves the UI loads and the bundled assets resolve. **It is not a beta build and cannot be uploaded.***
*⚠️ Only the **iOS 27.0** runtime is installed while the SDK is **27.2**; if the build refuses to run, the matching runtime must be installed — a toolchain action, not done here.*

### 4.3 Unsigned archive (no membership / no team required)

```sh
xcodebuild -archivePath ./build/Bloom-unsigned.xcarchive \
  -project ios/Bloom.xcodeproj -scheme Bloom \
  -configuration Release -destination 'generic/platform=iOS' \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" \
  archive
```

*Label: **an unsigned archive is NOT a TestFlight upload.** It exists only to prove the Release configuration compiles and packages for a generic iOS device. It cannot be distributed and cannot be uploaded.*

### 4.4 Signed archive (requires §3 items 1, 2, 3, 5)

```sh
xcodebuild -archivePath ./build/Bloom.xcarchive \
  -project ios/Bloom.xcodeproj -scheme Bloom \
  -configuration Release -destination 'generic/platform=iOS' \
  archive
```

*Label: a **development-signed or distribution-signed** archive, depending on the signing style chosen in the target. Still **not** an upload on its own.*

### 4.5 Export for App Store Connect (requires §3 items 2 and 7)

`ios/ExportOptions.plist` (create later; needs the real Team ID from §3 item 2):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>teamID</key><string>TEAM_ID_FROM_OWNER</string>
  <key>signingStyle</key><string>automatic</string>
  <key>destination</key><string>export</string>
  <key>uploadSymbols</key><false/>
</dict></plist>
```

```sh
xcodebuild -exportArchive \
  -archivePath ./build/Bloom.xcarchive \
  -exportOptionsPlist ios/ExportOptions.plist \
  -exportPath ./build/export
```

*Label: produces a signed `.ipa` staged locally for upload. **Still not uploaded.** Changing `destination` to `upload` makes `xcodebuild` upload directly, but that is a network action and must not run until §3 is complete and explicitly authorized.*

### 4.6 Upload to App Store Connect (requires §3 items 1, 3, 5, 6, 7 — and an app record first)

Preferred, no password in the command line (Xcode-managed / API key):

```
Xcode → Window → Organizer → Archives → select archive → Distribute App → App Store Connect → Upload
```

Command-line alternative (app-specific password; never pass a real password through chat):

```sh
xcrun altool --upload-app -f ./build/export/Bloom.ipa -t ios -u <apple-id> -p <app-specific-password>
```

*`xcrun iTMSTransporter -f …` is **not** available on this machine (Transporter.app not installed) — verified above.*

*Label: this is the step that would create a **TestFlight build** in App Store Connect. **It has not been run.** The build then goes through Apple's processing; an email arrives when it appears.*

### 4.7 App record (only after §3 items 1–6 are answered)

UI path: App Store Connect → **Apps** → **+** → **New App** → select platform, enter name, SKU, bundle ID, primary language, category → **Create**. Then TestFlight → create an **internal** group → add the build.

*Label: creates a permanent, externally visible record in the team. **Nothing has been created.** Note Apple's precondition: you cannot add an app until the Account Holder has signed the latest agreement in the Business section (`TF5`).*

---

## 5. Internal-testing-first scope, and internal vs external review

**Scope of this programme (agreed intent): INTERNAL team testing first.**

* Internal testers are App Store Connect users on the team, capped at **100** (`TF2`, `TF16`), and are added as team members — no email addresses, no public link, no outside person.
* **Explicitly out of scope until the owner asks in a later turn:** external testers, email invitations, public invitation links, tester criteria, and any App Store publication or App Review submission for release.
* Nothing in this plan implies App Store availability. The only distribution channel in scope is an internal TestFlight group.

**The distinction that matters:**

| | Internal testing | External testing |
| --- | --- | --- |
| Who | Team members with App Store Connect access (≤ 100) | People you invite by email or public link (≤ 10,000 per app) |
| Beta App Review | **Not required.** The build is processed by Apple and distributed to the group | **Required.** Apple states that when the first build is added to a group it is sent to App Review; "A review is required only for the first build" (`TF1`) |
| Metadata burden | Beta app description / what-to-test | Beta review information is required before sharing externally |
| Group dependency | A group can be created directly | **An internal group must exist first** (`TF3`) |
| Action needed | Create internal group → add build → add testers | Create external group → add build → *Submit Review* → wait for approval → invite |

*Consequence for planning:* on the internal path there is **no beta review queue to wait in**; the wait is Apple's **build processing** after upload (an email is sent when the build appears in App Store Connect). On the external path there are **two** different waits — build processing *and* TestFlight App Review — and only one build per version can be in review at a time.

---

## 6. Device verification note (for later — no device preflight performed now)

* **No device, simulator or UI session was opened during this pass.** `simctl` was used **only** for listing (`list runtimes`, `list devicetypes`, `list devices available`).
* When real device UI verification becomes necessary, it must use the **T3 device flow**:
  `device_list` → `device_open(hostId, id)` → run the returned **`agent-device`** command for **every** app launch or relaunch, deep link, tap, text entry, alert, setting, screenshot and recording. Snapshots/screenshots/inputs require `open <app>` first (`help <command>` lists the options).
* **Never** drive UI with `xcrun simctl`, `adb`, `ssh` or hand-written wrappers around them. `simctl`/`adb`/`ssh` remain acceptable only for builds, installs, code sync, Metro, port forwards, logs and project test runners — and only for the platform in use.
* **Do not** reuse or close the three simulators that are already `Booted` (iPhone 18 Pro, iPhone 17e, iPad Pro 11-inch (M5)); they belong to other sessions and their automation leases must not be touched.
* The primary will pass the chosen `hostId`/`deviceId` later. **No hostId or deviceId is pre-selected here**, and no device preflight was needed for this task.

---

## 7. Sources

Full metadata — publisher, access date, the source's own revision marker where the page exposes one, and retrieval status — is in [`testflight-sources.json`](testflight-sources.json).

* All 17 sources are **official Apple documentation** (`developer.apple.com`), fetched **2026-11-16**.
* **Retrieval status:** all 17 fetched successfully (HTTP 200). No source was left unverified.
* **Revision dates:** Apple's App Store Connect Help pages expose an internal article version token (`_v="26L"` etc.) rather than a human-readable publication date; where the page shows no revision marker at all (the DocC JSON articles), the JSON records `"revision_shown": null` with a note. **No publication dates were invented.**
* Quoted material is paraphrased; any direct quotation is kept short and per-URL within the 25-word limit.

---

## 8. Explicit non-claims

* ❌ No TestFlight app, app record, build, group or tester was created.
* ❌ No bundle identifier or App ID was registered; no certificate was generated; no profile was created, revoked or modified.
* ❌ No upload, validation or notarization was attempted; no network call reached Apple on the owner's behalf.
* ❌ No membership, team, role or agreement state was verified — all of those remain owner-pending (§3).
* ❌ No wrapper, native project, Swift file, Xcode project or UI/design change was written. The two files in `docs/ios/` are the only additions to this repository.
* ❌ Nothing here claims the web build renders Apple Liquid Glass, delivers notifications, scans barcodes, authenticates users, or talks to a backend.
