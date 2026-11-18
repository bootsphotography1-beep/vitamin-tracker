# Xcode Cloud + Supabase — what is actually required for Mike

**Written:** 2026-11-17
**Scope:** documentation only. This file creates nothing, configures nothing, and changes no
git state. It answers two owner questions: *"Now how do I set up Xcode Cloud"* and *"what do I
need to do for Supabase"* — against what this repository actually contains today, not against
what a generic Capacitor project might contain.
**Companions:** [`NATIVE-PACKAGING.md`](NATIVE-PACKAGING.md) (stage records),
[`TESTFLIGHT-PREFLIGHT.md`](TESTFLIGHT-PREFLIGHT.md) (signing identity evidence),
[`../backend/SETUP.md`](../backend/SETUP.md) (Supabase owner checklist),
[`../verification/ios-testflight/STAGE2-DEVICE-RUN.md`](../verification/ios-testflight/STAGE2-DEVICE-RUN.md)
(device smoke run).

**Latest verified state (2026-11-17).** Xcode and Capacitor use `com.bootsphotography.Mike` with the same capitalization, and Xcode uses automatic signing with team `DB7Z964WPV`. The first app-source snapshot includes the shared `App` scheme, Xcode Cloud manifest, and executable post-clone hook. The hook passed in a clean local checkout of that snapshot, including embedded web asset verification. The earlier hosted error came from a commit that contained no app source. Push the app source to `main`, then start a new Archive from `main` and verify delivery to Mike's matching App Store Connect record. Older placeholder references below refer to development builds.

---

## 1. Honest current state — and why Xcode Cloud cannot build this repo today

### 1.1 What exists, verified in the working tree on 2026-11-17

| Thing | Where | State |
| --- | --- | --- |
| Root web app | `src/`, `index.html`, `vite.config.ts`, `package.json` | Builds via `npm run build` (`tsc --noEmit` + `vite build`). Prototype, not final. |
| Capacitor scaffold | `native/package.json`, `native/capacitor.config.ts` | Capacitor **8.6.2** pinned exactly (core, ios, cli). `appId: "com.bootsphotography.Mike"`. |
| iOS Xcode project | `native/ios/App/App.xcodeproj/project.pbxproj` | `PRODUCT_BUNDLE_IDENTIFIER = com.bootsphotography.Mike`, `MARKETING_VERSION = 1.0`, `CURRENT_PROJECT_VERSION = 1`. |
| Local SPM package | `native/ios/App/CapApp-SPM/Package.swift` | Depends on `ionic-team/capacitor-swift-pm` at `exact: "8.6.2"`. |
| SPM lock | `native/ios/App/App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved` | Pinned, revision `b945758eaf3f034cea377e3138a60611cb40a88b`. **Not tracked in git yet** (everything under `native/` is untracked). |
| Web-bundle pipeline | `native/scripts/build-web-bundle.sh` | Modes `placeholder` / `bundle` / `verify`. Builds the root app with `--base=./` into `native/web/`, writes `native/artifacts/bundle-manifest.json`. |
| iOS smoke evidence (current) | `docs/verification/ios-testflight/v6/V6-DEVICE-RUN.md` | v6 native run, **16/16 checks PASS** on an iPhone 18 Pro simulator (iOS 27.0), unsigned, `com.example.bloom` placeholder. Covers F1 (text-field focus without viewport zoom — `.field-input { font-size: 16px }`), F2 (distinct dock accessibility frames), F3 (wordmark clear of the status area / Dynamic Island). **All pass claims are provisional** until the source is settled (the bundle manifest itself records `gitWorkingTreeDirty: true`). |
| iOS smoke evidence (historical) | `docs/verification/ios-testflight/STAGE2-DEVICE-RUN.md` | **v5** record: 17/17 checks, unsigned-archive rehearsal (§8: ARCHIVE SUCCEEDED, 95 bundled web files inside the archived app, not uploadable). Historical only — it carries the v5 **top-safe-area defect (F3)** and the pre-fix F1/F2 state. Do not read it as current status. |
| Open defects (reported, not in the v6 record) | source: primary ticket findings; further reports may follow | **P1** — numeric Keyboard (root/header clipping). **P2** — Saved/Meals invisible with a recent selection mismatch. |
| Local prep (2026-11-17) | `native/ios/App/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme` + `native/ios/App/ci_scripts/ci_post_clone.sh` | Shared scheme + CI post-clone script created and verified. Simulator build SUCCEEDED (Debug, iPhone 18 Pro). Unsigned archive SUCCEEDED (Release). Archive embedded index.html hash matches source. See `docs/verification/ios-testflight/v6/time-and-glass/cloud-prep/cloud-prep-20261117-112218/REPORT.md`. |

### 1.2 The four hard blockers — each verified, not assumed

**Blocker A — RESOLVED (2026-11-17).** Shared scheme now exists at
`native/ios/App/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme` (target UUID
`504EC3031FED79650016851F`, Archive action enabled, Release build configuration). Verified via
`xcodebuild -list` (lists `App` scheme), simulator build (Debug, iPhone 18 Pro, BUILD SUCCEEDED),
and unsigned archive (Release, generic/platform=iOS, ARCHIVE SUCCEEDED). The scheme file still
needs to be committed/pushed (owner-authorized step) before Xcode Cloud can consume it.

**Blocker B — the GitHub remote does not contain the app.**
`origin` is `https://github.com/bootsphotography1-beep/vitamin-tracker`. A read-only
`git ls-remote` shows a single `refs/heads/main` at
`8741bc8f9db7ae893e862e31ac3d1d8544212bd2`, and `git ls-tree -r origin/main` lists exactly two
paths: `README.md` and `assets/icon.svg`. The app source and Xcode project are staged locally.
Xcode Cloud gets them after the first source commit is pushed to that branch.

**Blocker C — Xcode Cloud must generate the web bundle.**
Capacitor's iOS target loads `native/web/` (via `webDir: "web"`, copied to
`native/ios/App/App/public` by `cap sync`); `native/.gitignore` ignores `web/`,
`artifacts/`, and `App/App/public`. The staged `ci_post_clone.sh` generates and verifies the
embedded assets in a clean checkout. The first hosted run will verify that step in Xcode Cloud.

**Blocker D — local identity set; hosted signing still to verify.**
The app target and Capacitor use `com.bootsphotography.Mike`, with team `DB7Z964WPV` selected in
Xcode. Verify that the App Store Connect record under that team has the same bundle identifier.

### 1.3 Ordered prerequisites

The **account/console chain is ordered**: 1 → 3 → 4 → 5. **Step 2 (code prep) is NOT
sequenced behind it** — it is local, reversible repo work that needs no owner answer except the
bundle-identifier value itself, and it is not blocked on publish.

1. **Owner decides** (account/console) the paid Apple Developer Program team ID, the final
   bundle identifier, and whether to publish the source to the GitHub remote. (§4 rows 1–2 and 5.)
2. **Code prep (local, reversible, authorised after source settles — no commit/push):** create
   the shared `App` scheme file at
   `native/ios/App/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme` with Archive enabled;
   add `native/ios/App/ci_scripts/ci_post_clone.sh` (pin/install Node >= 22, root `npm ci` +
   `native/` `npm ci`, bundle build + VERIFY, `cap sync`, fail-closed on missing
   `App/App/public/index.html`); keep `Package.resolved` present and include it in the tracked
   set when a commit is authorised; apply the owner-confirmed bundle identifier only when it
   is confirmed. The scheme file is created **locally now**; committing/pushing it is a
   separate, not-yet-authorised step (§4 row 5).
3. **Cloud config**: App Store Connect app record for that identifier; then an Xcode Cloud
   workflow pointing at the GitHub repo/branch with the `App` scheme.
4. **TestFlight**: internal tester group, then the workflow's post-action.
5. **Then** the first real cloud build — and only then is anything about CI "working".

Steps 1 and 3 involve owner accounts and consoles. Step 2 is ordinary repo work that a worker
can do after source settles; reversible code prep is not gated on owner account decisions, and
no commit/push is performed by this worker. (Correction 2026-11-17.)

---

## 2. Proposed default workflow, mapped to concrete files

Apple's model: a workflow = an environment (Xcode/macOS image), a start condition, one or more
actions (build / analyze / test / archive), and optional post-actions (TestFlight,
notarisation, custom scripts). The proposal below is the minimum that can produce an internal
TestFlight build of this repo.

### 2.1 Repository layout for Xcode Cloud

| Apple concept | This repo, concretely |
| --- | --- |
| Project or workspace | `native/ios/App/App.xcodeproj` |
| Scheme to build | `App` — **must be created and shared** at `native/ios/App/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme` (Blocker A) |
| `ci_scripts` directory | `native/ios/App/ci_scripts/` — sibling of the `.xcodeproj`, as Apple requires. Does not exist yet. |
| Only script Xcode Cloud needs | `ci_post_clone.sh` (+ `chmod +x`, shebang on line 1) |
| SPM dependency | `native/ios/App/CapApp-SPM/Package.swift` → `capacitor-swift-pm` 8.6.2, resolved by the committed `Package.resolved` |
| Web assets | not in git by design → produced by `ci_post_clone.sh` |

Apple's rules for build scripts (A4, "Writing custom build scripts", accessed 2026-11-17), quoted
where the wording decides the design:

- **Location / naming.** Scripts live in a `ci_scripts` directory "located in the same
  directory as your Xcode project or workspace", and Xcode Cloud "runs your custom build scripts
  with this directory as the root directory". Only `ci_post_clone.sh`, `ci_pre_xcodebuild.sh`
  and `ci_post_xcodebuild.sh` are recognised; any other file there is a **helper script**.
- **Shebang / exec bit.** "Xcode Cloud respects the shebang if the file is executable. If you
  don't include a shebang as the first line … or forget to make the file executable, Xcode Cloud
  runs the script as `zsh $filename`."
- **Deletion and script-to-script availability.** "Files you create with a custom build script
  aren't available to other custom build scripts, and Xcode Cloud deletes any files a custom
  build script creates. As a result, downloadable Xcode Cloud build artifacts don't include
  files you create with custom build scripts."
- **Temporary environment.** "Custom build scripts run in a temporary build environment where
  your source code may not be available. As a result, you need to place all resources your
  custom scripts access in the `ci_scripts` directory."
- **Reaching a repository file.** "create a symbolic link to the file in the `ci_scripts`
  directory. Xcode Cloud detects the symbolic link and makes it available within the `ci_scripts`
  directory in a subsequent phase of the running action."
- **No admin rights.** A5 (A5 §"Install a third-party dependency with a custom script"):
  "you can't obtain administrator privileges by using `sudo`."
- **Failure handling.** "if a command fails, return a nonzero exit code".

**What the official text does not state (uncertainty recorded, not resolved by inference):**
whether files a script writes into the source tree — e.g. `native/ios/App/App/public` after
`cap sync ios` — are present in the built `.app`. The official rule above covers script-to-script
availability, deletion of script-created files, and the contents of downloadable artifacts; it is
not a statement about the built app's bundle contents. Do not assert either "definitely available
to the build" or "definitely removed from the `.app`". **The first Cloud archive is the proof**
(§2.3). No additional build phase is assumed here; and if a `ci_pre_xcodebuild.sh` variant is
ever used, it must **fully regenerate** the bundle rather than consume output produced by
`ci_post_clone.sh`, because files created by one custom script are not available to another.

### 2.2 Dependency resolution

Xcode Cloud does not resolve Swift packages the way a local machine does: "Xcode Cloud doesn't
use automatic package resolution and instead relies on the `Package.resolved` file to resolve
your dependencies" (A5, accessed 2026-11-17). A5 also states the required location exactly:
"make sure the `Package.resolved` file resides at `$filename.xcodeproj/project.workspace/
xcshareddata/swiftpm/Package.resolved`", and that it must be "include[d] … in your Git
repository and commit[ted]", never `.gitignore`d.

This repo's copy is at
`native/ios/App/App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved` —
i.e. **exactly the documented path** for `App.xcodeproj` (the embedded project workspace), so
there is no open question about the lock location and no separate top-level `App.xcworkspace`
is needed. `native/.gitignore` carries an explicit comment saying the lock is intentionally
committed, and it does not ignore it.

**Remaining gap (and the only one):** the lock file is **not yet committed** — the whole
`native/` tree is still untracked locally. Committing it is part of the eventual commit list
(§4 row 5), which is the owner's decision; no git mutation is performed by this worker.
(Correction 2026-11-17: the previously flagged "unverified lock location / workspace-level
fallback" was a misreading of A5 and is withdrawn.)

### 2.3 `ci_post_clone.sh` — specification (script deliberately NOT created here)

Target path: `native/ios/App/ci_scripts/ci_post_clone.sh`.

Design constraints that must survive implementation:

- `#!/bin/sh` (or zsh) on line 1; `chmod +x` before committing; no `sudo`; exit non-zero on
  every failure so the build fails instead of shipping an empty WebView.
- Begin with `cd "$CI_PRIMARY_REPOSITORY_PATH"` — Xcode Cloud does not guarantee the working
  directory, and the script must not depend on it. (Other documented variables useful for
  logging: `CI_WORKSPACE_PATH`, `CI_PROJECT_FILE_PATH`, `CI_BUILD_NUMBER`, `CI_TEAM_ID`,
  `CI_XCODE_SCHEME`, `CI_XCODEBUILD_ACTION`, `CI_ARCHIVE_PATH`,
  `CI_APP_STORE_SIGNED_APP_PATH`.)
- Steps, mirroring what was rehearsed locally:
  0. **Node >= 22 via the documented Homebrew mechanism.** A5 states that the Xcode Cloud build
     environment "doesn't include third-party tools or dependencies. However, it includes
     [Homebrew](https://brew.sh), an open source package manager you can use to install
     additional software", and the documented way to "install a tool with Homebrew" is to add
     the commands to an executable `ci_post_clone.sh` inside the `ci_scripts` directory next to
     the project/workspace. `sudo` is unavailable there. Implementation decision (not an Apple
     requirement): install a **pinned supported major** (`brew install node@22`), export that
     keg's `bin` on `PATH`, and fail if `node --version` is below 22 — root `package.json` pins
     no Node version, `native/package.json` requires `>=22.0.0`, and locally Node is v26.11.1.
     Do not rely on "the image will have Node" and do not discover the version from the first
     build log.
  1. `npm ci` in the repo root.
  2. `npm ci` in `native/`.
  3. `npm run bundle:build` in `native/` (i.e. `bash native/scripts/build-web-bundle.sh bundle`)
     — typechecks with the root `tsc`, builds with the root `vite` using `--base=./`, output
     into `native/web/`, writes the provenance manifest. The script already refuses to touch
     the root `dist/` and only reads git state.
  4. **`npm run bundle:verify` in `native/`** — the repo's own verify mode
     (`build-web-bundle.sh verify`) — run **explicitly, after the build and before `cap sync`**,
     so a bad bundle fails the build instead of shipping. Fail loudly on a non-zero exit.
  5. `npx cap sync ios` in `native/` — copies `native/web/` to `native/ios/App/App/public`.
  6. Fail loudly if `native/ios/App/App/public/index.html` is absent afterwards.
- Must **not** use `npm install` (pins would drift) and must **not** write into the root app's
  own build output.

**Runtime verification required on the first cloud build:** whether the synced `App/App/public`
is present in the built `.app`. Apple's documented rule governs script-to-script availability,
deletion of script-created files, and downloadable artifacts; it does not state the built app's
bundle contents, so survival is **neither guaranteed nor excluded** by the documentation
(§2.1). Inspect the archive's `App/App/public/index.html` on the first Cloud build — **that
archive is the proof**. If it is absent, the fix is a `ci_pre_xcodebuild.sh` that **fully
regenerates** the bundle (Node >= 22 via Homebrew, root + `native/` `npm ci`, `bundle:build`,
`bundle:verify`, `cap sync ios`, fail-closed) rather than one that consumes output produced by
`ci_post_clone.sh`, because files created by one custom script are not available to another.
Do not assert either behaviour until an archive is inspected, and do not assume an extra build
phase is required. (Corrections 2026-11-17: removed the unsupported implication that generation
cannot enter the app; added the regenerate-don't-consume rule and the first-archive-as-proof
statement.)

### 2.4 Workflow definition to create in Xcode / App Store Connect

| Field | Proposed value |
| --- | --- |
| Repository | `bootsphotography1-beep/vitamin-tracker` (already a GitHub remote) |
| Branch start condition | `main`, "changes to files matching" left empty (build every push) |
| Environment | latest stable Xcode image; no custom environment variables needed for the archive itself |
| Action | **Archive** with scheme `App` (`CI_XCODE_SCHEME=App`, `CI_XCODEBUILD_ACTION=archive`) |
| Post-action | TestFlight — internal testing only |
| Distribution | internal tester group (must be created **before** the post-action can deliver) |

Apple includes 25 compute hours per month with Developer Program membership, and assigns
`CFBundleVersion` itself: cloud builds are numbered by Xcode Cloud starting at 1, independent
of `CURRENT_PROJECT_VERSION = 1` in `project.pbxproj`, and App Store Connect keys builds to
*that* number. Expect the first cloud build to overwrite the local build number's meaning;
`MARKETING_VERSION` stays the app version.

Note that `CODE_SIGN_STYLE = Automatic` is already set on both build configurations in
`project.pbxproj`, which is the precondition for Xcode Cloud's managed signing — but see §3:
automatic style without a confirmed team is not signing.

---

## 3. Signing — what is known, what is not

| Item | Value today | Status |
| --- | --- | --- |
| Apple Distribution identity | present, team `DB7Z964WPV` | **Team not confirmed as the paid program team** |
| Apple Development identity | present, team `2MMMHKB7YD` | Different team token — hence the ambiguity |
| `DEVELOPMENT_TEAM` in `project.pbxproj` | `DB7Z964WPV` | Owner-selected team saved in Debug and Release |
| `CODE_SIGN_STYLE` | `Automatic` (both configurations) | Correct precondition for cloud signing |
| `PRODUCT_BUNDLE_IDENTIFIER` | `com.bootsphotography.Mike` | Matches `appId` in `native/capacitor.config.ts` |
| Suggested App Store Connect SKU | `MIKE-IOS-001` | Internal identifier for the new app record |
| App Store Connect app record | Verify in App Store Connect | Must use the same bundle identifier as the target |
| Signed archive / TestFlight upload | never performed | Unsigned archive rehearsal only |

Consequences, stated plainly:

- Xcode Cloud's managed ("cloud") signing removes the need to hand-manage provisioning
  profiles, but it still needs a team with program membership and an app record whose bundle ID
  matches the target. Verify the record in App Store Connect before distributing a build.
- Do **not** set `DEVELOPMENT_TEAM`, register an identifier, or create an app record on a
  guess. Confirming the team is owner work (§4 row 1). **What is blocked until then:** the
  signing/account-dependent steps — the App Store Connect app record, the Xcode Cloud
  workflow, the TestFlight upload, and applying the final bundle identifier. **What is NOT
  blocked:** the reversible local code prep in §4 row 3 (shared scheme file, `ci_scripts/`,
  keeping `Package.resolved` present), which is authorised after source settles and involves
  no account, no signing and no commit/push. (Correction 2026-11-17.)
- The two identities under different tokens are not a signing bug to fix — they are evidence
  that the local keychain holds material from more than one team. Differing tokens alone do not
  establish which is the paid program team; that requires real account/access verification
  (e.g. confirming program membership / team in the Apple Developer portal). It is not
  something that can be concluded from the token strings alone, nor solely by the owner's
  assertion without verification. That verification means **accessing an existing Apple account
  with the required role** and reading the team/program state from it — not creating new
  credentials, and not requesting new credentials to be supplied. (Corrections 2026-11-17.)
- Real signing material (`.p8`, `.p12`, `.mobileprovision`) is gitignored in `native/.gitignore`;
  keep it that way. Nothing in this document requires a certificate to be placed in the repo.

---

## 4. Prerequisite sequencing

| # | Step | Who | Depends on | Verified today? |
| --- | --- | --- | --- | --- |
| 1 | Select the Apple Developer team and the bundle identifier in Xcode | owner | — | `DB7Z964WPV` and `com.bootsphotography.Mike` are saved locally |
| 2 | Decide whether the app source is published to `origin` (`bootsphotography1-beep/vitamin-tracker`) | owner | 1 | No — remote holds only `README.md` + `assets/icon.svg` |
| 3 | **Local code prep — authorised after source settles, no commit/push:** create the shared `App` scheme file (`xcshareddata/xcschemes/App.xcscheme`, Archive enabled); add `native/ios/App/ci_scripts/ci_post_clone.sh` per §2.3 (Node ≥ 22 via portable official distribution with SHA-256 verification, root + `native/` `npm ci`, `bundle:build`, `bundle:verify` **before** `cap sync ios`, fail-closed on missing/corrupt embedded assets) and make it executable; keep `Package.resolved` present | code worker | source settles (not on 1/2) | **Three distinct statuses (2026-11-17):** (a) **Script created + strengthened** — ci_post_clone.sh exists, executable 0755, with embedded-asset hash verification helper; (b) **Clean local pipeline proven** — full script ran end-to-end in disposable clean copy, exit 0, all stages recorded (Node v22.14.0, root npm ci 116 pkgs, native npm ci 98 pkgs, bundle build+verify, cap sync, embedded verification 94 files); negative checks (corrupt/missing asset) correctly rejected with exit 1; (c) **Actual Xcode Cloud run NOT performed** — requires owner account/console steps (rows 1, 2, 5-8). Evidence: `docs/verification/ios-testflight/v6/time-and-glass/cloud-prep/cloud-prep-20261117-112936/REPORT.md` |
| 4 | Match the Capacitor bundle identifier to both Xcode build configurations | code worker | 1 | Yes, `com.bootsphotography.Mike` |
| 5 | **Commit + push** the prepared app-source snapshot | code worker, after owner says yes | 1, 2, 3 | Staged and verified locally; the remote still has only `README.md` and `assets/icon.svg` |
| 6 | Create the App Store Connect **app record** for the confirmed bundle id | cloud console (owner account) | 1 | No |
| 7 | Create the Xcode Cloud **workflow** (repo, branch, scheme `App`, Archive action) | cloud console | 4, 5, 6 | No |
| 8 | Create an **internal TestFlight tester group**, then attach the TestFlight internal post-action | cloud console | 6, 7 | No |
| 9 | First cloud build; inspect the dependency log, inspect the archive for `App/App/public/index.html` (the runtime proof for §2.3), then re-run the device smoke checks on the **settled** source (§6 row 5) | review | 3, 5, 7, 8 | No — nothing has ever been built by Xcode Cloud |

Row 9 is the first point at which "the CI works" may be claimed. Until then the correct
description is: *the repository is not buildable by Xcode Cloud; the workflow above is the
proposed plan.*

### 4.1 Eventual commit list (NOT performed here — no commit/push by this worker)

The commit must contain **everything needed to build**, not only `native/scripts`. Based on the
repo's own ignore rules (root `.gitignore`, `native/.gitignore`):

**Include**

- Root web app: `src/`, `public/`, `assets/`, `index.html`, `vite.config.ts`, `tsconfig.json`,
  `package.json`, **`package-lock.json`** (root lock), `playwright.config.ts`, `.env.example`,
  `.gitignore`, `README.md`.
- Capacitor layer: `native/package.json`, **`native/package-lock.json`**, `native/capacitor.config.ts`,
  `native/scripts/` (incl. `build-web-bundle.sh`), and any other native config/manifest the
  build reads.
- iOS project: `native/ios/App/App.xcodeproj/` — `project.pbxproj` and the embedded
  `project.xcworkspace/xcshareddata/swiftpm/Package.resolved`; `native/ios/App/App/` (app
  sources, `Info.plist`, `Assets.xcassets`); `native/ios/App/CapApp-SPM/Package.swift`;
  `native/ios/App/ci_scripts/` (the new script, executable).
- **Shared scheme**: `native/ios/App/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme` with the
  Archive action enabled.
- Data/docs/tests: `supabase/migrations/`, `supabase/tests/`, `supabase/seed.sql`,
  `supabase/config.toml`, `docs/`, `tests/`.

**Exclude (generated, ignored, or secret — never commit)**

- `node_modules/`, root `dist/`, `coverage/`, `test-results/`, `playwright-report/`.
- `native/web/`, `native/artifacts/` (incl. the generated `bundle-manifest.json`),
  `native/ios/App/App/public/`, `native/ios/App/capacitor-cordova-ios-plugins/`.
- `native/ios/App/Pods/`, `native/Pods/`, `DerivedData/`, `build/`, `exports/`, `*.ipa`,
  `*.dSYM.zip`, `*.xcarchive/`.
- Xcode user state: `xcuserdata/`, `*.xcuserstate`.
- Signing material and secrets: `*.p8`, `*.p12`, `*.cer`, `*.mobileprovision`,
  `*.provisionprofile`, `*.key`, `secrets/`, `.env`, `.env.*` (except `.env.example`).

---

## 5. Supabase — what the owner must do (from `docs/backend/SETUP.md`)

Short version: **holding keys activates nothing.** The keys are not the blocker; the missing
client wiring and the unexecuted database work are.

### 5.1 What is genuinely absent in the app

| Fact | Evidence |
| --- | --- |
| No Supabase client dependency | `@supabase/supabase-js` is absent from root `package.json` (dependencies are React, React DOM, Inter) |
| No env usage in the app | `src/` contains **no** `import.meta.env` reference at all; the only mention of Supabase in `src/` is a comment in `src/data/planVersions.ts` naming a migration file |
| No Edge Functions | there is no `supabase/functions/` directory |
| Migrations never executed | 5 files under `supabase/migrations/` (`202611150001` … `202611160005`), written only |
| pgTAP suites never executed | `supabase/tests/rls_tenant_isolation.sql`, `supabase/tests/rls_meal_reminders.sql` (the **62 assertions belong to the meal-reminders suite only**; the tenant-isolation suite is a separate file) |
| Seed never loaded | `supabase/seed.sql` (10 nutrients, 28 USDA SR Legacy foods) |
| Providers disabled | `supabase/config.toml`: Apple + Google blocks present, `enabled = false`, empty credentials |

So the ordered work is: enable the hosted project → place values correctly → start a local
stack and prove the schema/tests → only then wire the client and turn on a provider.

### 5.2 Where each value goes (and what must never leak)

- `.env.example` defines 15 names. Two of them — `VITE_SUPABASE_URL` and
  `VITE_SUPABASE_ANON_KEY` — are inlined into the browser bundle by Vite and therefore **become
  public**. The publishable/anon key is the only key allowed there.
- `SUPABASE_SERVICE_ROLE_KEY` bypasses RLS: server-side only, **never** in a `VITE_*` variable
  and never in the app bundle. The same applies to `USDA_API_KEY` (server-side ingestion only)
  and `GOOGLE_CLIENT_SECRET`.
- `APPLE_PRIVATE_KEY_PATH` stores a **path**, and the `.p8` file must live outside this repo.
  `.gitignore` already covers `.env`, `.env.*`, `*.p8`, `*.key`, `supabase/.temp/`,
  `supabase/functions/secret.env`.
- The publishable-vs-secret key naming change noted in `SETUP.md` §2a means the dashboard
  labels differ from older guides; copy the two keys from Project Settings → API Keys, not from
  a tutorial.

### 5.3 The redirect-URL distinction that trips most setups

Two different URLs, two different consoles — they are not interchangeable:

| Console | URL to register | Why |
| --- | --- | --- |
| Apple Developer console (Services ID website URLs) / Google Cloud OAuth client | `https://<project-ref>.supabase.co/auth/v1/callback` — locally `http://127.0.0.1:54321/auth/v1/callback` | The provider sends the user back to **Supabase**, which then completes the exchange |
| Supabase dashboard → Authentication → URL Configuration (**Site URL** + redirect allowlist) | the app's own landing routes, e.g. production origin plus `/auth/callback`, and `http://localhost:5173/**` for dev | Where **Supabase** returns the user afterwards |

`supabase/config.toml` already carries `site_url = "http://localhost:5173"` and allowlist
entries for `http://localhost:5173/auth/callback` and
`http://127.0.0.1:5173/auth/callback`; `vite.config.ts` pins the dev port with
`strictPort: true`, so those agree. The `/auth/callback` (and `/auth/confirm` for magic-link
PKCE) routes **do not exist in `src/` yet** — that is Phase 1 frontend work, not setup.

### 5.4 Local stack — Docker is a local-only prerequisite

`supabase start` needs a container runtime; neither Docker nor Podman is installed on this
machine (verified: `docker: command not found`, `podman: command not found`). The Supabase CLI
is present at 2.122.0 and offers v3.2.0 (updating is a separate, unapproved action). Installing
a container runtime is an **owner action** — it is not authorised by this document, and it says
nothing about the hosted project. Hosted Supabase does not need Docker at all. Ports from
`config.toml`: API/Auth 54321, Postgres 54322, shadow DB 54320, Studio 54323, inbucket
(Mailpit) 54324.

Sequence once a runtime exists: `supabase start` → apply the five migrations →
`supabase test db` for the two pgTAP suites → confirm RLS actually denies cross-tenant reads →
load the seed → only then consider a hosted project.

### 5.5 Hosted project, when the owner gets there

Creating a second (development) Supabase project is an owner console action. Free-tier limits
and the exact dashboard route are described in `SETUP.md` §1; nothing here claims a project
exists. No provider is enabled by any document in this repo, and no sign-in flow has ever been
exercised against a hosted project.

---

## 6. Remaining code and testing work

Independent of Xcode Cloud and Supabase, the repo's own gaps:

| # | Work | Where |
| --- | --- | --- |
| 1 | F1 — iOS focus auto-zoom on text inputs | **Fixed and verified in v6** (`.field-input { font-size: 16px }`, no zoom on focus) — see `docs/verification/ios-testflight/v6/V6-DEVICE-RUN.md` checks 2–3 | root web |
| 2 | F2 — dock accessibility frames | **Fixed and verified in v6** (five distinct dock AX frames) — see the v6 record, check 11 | root web |
| 3 | F3 — at-rest top safe area (wordmark under the status bar / Dynamic Island) | **Fixed and verified in v6** (wordmark AX rect top = 73 pt, below the Dynamic Island) — see the v6 record, check 1. The v5 record (STAGE2 §8) still carries this defect and is historical | root web |
| 4 | **P1** — numeric Keyboard: root/header clipping | open; source is the primary ticket's findings, not the v6 record. New reports may follow | root web |
| 5 | **P2** — Saved/Meals invisible with a recent selection mismatch | open; source is the primary ticket's findings, not the v6 record. New reports may follow | root web |
| 6 | Supabase client wiring: add `@supabase/supabase-js`, read `VITE_SUPABASE_*` at runtime, add `/auth/callback` + `/auth/confirm` routes | `src/`, `package.json` |
| 7 | Execute migrations and both pgTAP suites; record real results rather than "written" | `supabase/` |
| 8 | **Final smoke on the SETTLED source**: run the device checks again against the settled source, writing to **new** run paths (e.g. a new dated run directory) and leaving existing history immutable. Do not require the old 17-check v5 matrix, and do not imply a clean HEAD or that untracked source is committed — the v6 manifest itself records `gitWorkingTreeDirty: true` | `docs/verification/ios-testflight/` (new run path) |
| 9 | Decide the final app identity copy (name/bundle id) before the app record is created | owner + `native/capacitor.config.ts` |
| 10 | Keep the Playwright e2e suite green after web changes | `tests/`, `playwright.config.ts` |

---

## 7. Sources

All fetched **2026-11-17**. Apple hosts these as DocC articles; the public JSON endpoint
(`https://developer.apple.com/tutorials/data/documentation/xcode/<slug>.json`) was used because
the HTML pages are client-rendered. Statements above are paraphrases; nothing longer than a
short phrase is quoted.

| # | Source | URL |
| --- | --- | --- |
| A1 | Configuring your first Xcode Cloud workflow | `https://developer.apple.com/documentation/xcode/configuring-your-first-xcode-cloud-workflow` |
| A2 | Setting up your project to use Xcode Cloud (shared scheme + Archive action) | `https://developer.apple.com/documentation/xcode/setting-up-your-project-to-use-xcode-cloud` |
| A3 | Configuring Xcode Cloud for your team | `https://developer.apple.com/documentation/xcode/configuring-xcode-cloud-for-your-team` |
| A4 | Writing custom build scripts (`ci_scripts`, script-created files removed) | `https://developer.apple.com/documentation/xcode/writing-custom-build-scripts` |
| A5 | Making dependencies available to Xcode Cloud (committed `Package.resolved`) | `https://developer.apple.com/documentation/xcode/making-dependencies-available-to-xcode-cloud` |
| A6 | Distributing builds through TestFlight (internal group must exist) | `https://developer.apple.com/documentation/xcode/distributing-your-xcode-cloud-builds-through-testflight` |
| A7 | Environment variable reference (`CI_*`) | `https://developer.apple.com/documentation/xcode/environment-variable-reference` |
| A8 | Setting the next build number (Xcode Cloud assigns `CFBundleVersion`) | `https://developer.apple.com/documentation/xcode/setting-the-next-build-number-for-xcode-cloud-builds` |
| A9 | Customizing the build schemes for a project | `https://developer.apple.com/documentation/xcode/customizing-the-build-schemes-for-a-project` |
| A10 | Xcode Cloud product page (25 compute hours/month with membership) | `https://developer.apple.com/xcode-cloud/` |
| S1 | Supabase — Redirect URLs | `https://supabase.com/docs/guides/auth/redirect-urls` |
| S2 | Supabase — Local development (`supabase start` needs a container runtime) | `https://supabase.com/docs/guides/local-development` |
| S3 | Supabase — Login with Apple (`.p8`, Services ID, callback URL) | `https://supabase.com/docs/guides/auth/social-login/auth-apple` |
| S4 | Supabase — Login with Google (client ID/secret, callback URL) | `https://supabase.com/docs/guides/auth/social-login/auth-google` |

**Failed fetch:** `https://developer.apple.com/documentation/xcode/setting-up-xcode-cloud`
returned 404 (the current slug is A2). Not relied upon.

### Unverified claims, flagged in place

1. Whether script-generated `App/App/public` is present in the built `.app` (and separately,
   absent from downloadable artifacts by Apple's rule) — §2.1, §2.3. **The first Cloud archive
   is the proof.**
2. Nothing about compute-hour consumption beyond Apple's stated monthly inclusion.

**Withdrawn on 2026-11-17** (were listed as open questions, now settled by the cited official
text):

- ~~Whether Xcode Cloud honours `Package.resolved` inside a project bundle's embedded
  `project.xcworkspace/`~~ — A5 documents exactly
  `$filename.xcodeproj/project.workspace/xcshareddata/swiftpm/Package.resolved`, which is this
  repo's path. Not an open question; only the commit is pending (§2.2).
- ~~Whether the Xcode Cloud image ships Node ≥ 22, to be decided from the first build log~~ —
  A5 documents Homebrew as available in the build environment and the `ci_post_clone.sh`
  mechanism to install a tool with it; the plan is now to install a pinned supported major and
  verify it in the script, not to read the image's version from a build log (§2.3).

---

## 8. OWNER ANSWER CHECKLIST

Copy this and tick it off. Tags: **`[owner]`** = only you can do it; **`[code-later]`** = a
worker does it after you answer; **`[cloud-console]`** = a console/account action.

**Before any cloud work**

- [ ] `[owner]` Confirm which team ID is your **paid Apple Developer Program** team — locally
      two exist (`DB7Z964WPV` distribution, `2MMMHKB7YD` development) — by checking an
      **existing** Apple account that has the required role (Apple Developer portal / App Store
      Connect). Do not create new credentials for this, and do not ask for new credentials to be
      supplied.
- [x] `[owner]` Select the bundle identifier in Xcode (`com.bootsphotography.Mike`).
- [ ] `[owner]` Decide whether to commit and publish the app to
      `bootsphotography1-beep/vitamin-tracker` — the remote currently holds only `README.md`
      and `assets/icon.svg`, so Xcode Cloud has nothing to build until this happens.
- [x] `[owner]` Choose the **app display name** (Mike).

**Repository preparation (`[code-later]` — local + reversible, authorised after source settles; NO commit/push)**

- [ ] `[code-later]` Create the shared scheme file
      `native/ios/App/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme` with the **Archive**
      action enabled, locally (no `.xcscheme` exists anywhere today). It must be **shared**
      (`xcshareddata/`) for reliable Cloud selection. Committing it is a separate step once a
      commit is authorised (§4 row 5).
- [x] `[code-later]` Match the selected bundle identifier in `native/capacitor.config.ts` and
      both Xcode build configurations (`com.bootsphotography.Mike`).
- [ ] `[code-later]` Add `native/ios/App/ci_scripts/ci_post_clone.sh` per §2.3 (`cd
      "$CI_PRIMARY_REPOSITORY_PATH"` → install Node ≥ 22 **with Homebrew** (documented
      mechanism, no `sudo`) and put it on `PATH` → `npm ci` → `npm ci` in `native/` →
      `npm run bundle:build` in `native/` → `npm run bundle:verify` in `native/` → `npx cap sync
      ios` → fail if `App/App/public/index.html` is missing), `chmod +x`, shebang, no `sudo`.
- [ ] `[code-later]` Ensure
      `native/ios/App/App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved`
      is present and included in the tracked set when a commit is authorised (it pins
      `capacitor-swift-pm` 8.6.2). Its path already matches Apple's documented location — no
      workspace-level lock is needed.
- [ ] `[code-later]` F1/F2/F3 are **fixed and verified in v6**
      (`docs/verification/ios-testflight/v6/V6-DEVICE-RUN.md`, 16 checks). Fix the open
      **P1** (numeric Keyboard: root/header clipping) and **P2** (Saved/Meals invisible with a
      recent selection mismatch) before the first TestFlight build.
- [ ] `[code-later]` When a commit is authorised, commit the **whole necessary app** per the
      §4.1 list — root app + root lock, the native project/config/manifests/locks, the shared
      scheme, `ci_scripts/`, `supabase/`, `docs/`, `tests/` — excluding generated output and
      signing material.

**Cloud configuration (`[cloud-console]`, owner account)**

- [ ] `[cloud-console]` Create the **App Store Connect app record** for the confirmed bundle id.
- [ ] `[cloud-console]` Create the **Xcode Cloud workflow**: repo `vitamin-tracker`, branch
      `main`, scheme `App`, action **Archive**, environment = current stable Xcode image.
- [ ] `[cloud-console]` Create an **internal TestFlight tester group first**, then attach the
      TestFlight internal post-action (the post-action cannot deliver to a group that does not
      exist).
- [ ] `[cloud-console]` Run the first build and open its dependency + script logs; verify the
      two open questions in §7 (lock-file location, whether synced web assets reach the
      archive).

**Supabase (independent of Xcode Cloud)**

- [ ] `[owner]` Decide whether to create a separate **development** Supabase project (free tier
      limits are in `docs/backend/SETUP.md` §1) — no project exists today.
- [ ] `[owner]` When the project exists, copy only the **publishable/anon** key into
      `VITE_SUPABASE_ANON_KEY`; the service-role key, `USDA_API_KEY` and
      `GOOGLE_CLIENT_SECRET` stay server-side and must never appear in a `VITE_*` variable.
- [ ] `[owner]` Register the **provider** callback `https://<project-ref>.supabase.co/auth/v1/callback`
      in the Apple/Google consoles, and the **app** URLs in Supabase → Authentication → URL
      Configuration (Site URL + `http://localhost:5173/**` for dev). These are two different
      things — see §5.3.
- [ ] `[owner]` Install a container runtime (Docker or Podman) **only** if you want the local
      stack; hosted Supabase does not need it. Not authorised by this document.
- [ ] `[code-later]` After the local stack runs: apply the 5 migrations, run both pgTAP suites,
      then wire `@supabase/supabase-js` and the `/auth/callback` + `/auth/confirm` routes.

**Honest status lines to keep**

> Xcode Cloud is **not** configured, and this repo could **not** be built by it today: no
> shared scheme, no app source on the remote, no web assets in a clean clone, no confirmed
> team, no app record.
>
> Supabase is **not** connected: no client dependency, no env reads in `src/`, migrations and
> pgTAP suites unexecuted, providers disabled. Keys alone activate nothing.

---

## 13. Dated corrections (2026-11-17)

Preserve historic facts above; corrections below supersede only the specific claims named.

1. **Script-created web assets (§2.1/§2.3) — superseded by item 9 below.** This entry previously
   asserted that script-written in-tree files "are available to the build". That inference is
   withdrawn; item 9 replaces it with the exact official wording and an explicit uncertainty.

2. **Shared scheme vs "no scheme at all" (§1.2 Blocker A).** Corrected inline: the headline now
   reads "no shared scheme, so Cloud has no shared scheme to select and archive". A clone has
   no shared scheme in the repository; Xcode may auto-generate an unshared local scheme, and no
   claim is made that the auto scheme is undiscoverable from a clone. The required deliverable
   is a shared scheme with the Archive action enabled — created locally now, committed only
   once a commit is authorised.

3. **Reversible code prep is not gated on owner/account decisions (§1.3, §4, §8).** Corrected
   inline: the account/console chain (1 → 3 → 4 → 5) is ordered, but **code prep is not
   sequenced behind it**. §4 row 3 is now the local, reversible code-prep step (shared scheme
   file + `ci_scripts/ci_post_clone.sh` + `Package.resolved` present), authorised after source
   settles with **no commit/push**; commit + push moved to §4 row 5, still the owner's call.
   §8's repository-preparation block no longer says "Commit the shared scheme" — it says
   create it locally, with the commit as a separate later step.

4. **F1/F2 v6 status (§1.1/§6) — superseded by item 10 below.** This entry described v6 as
   "baseline built/reviewed"; the accurate statement is that v6 is a **16-check run record**
   with F1/F2/F3 verified, and that P1/P2 are separately reported open defects.

5. **Team-token ambiguity (§3).** Corrected inline: differing distribution (`DB7Z964WPV`) vs
   personal-development (`2MMMHKB7YD`) tokens alone do not establish which is the paid program
   team. Resolution requires real account/access verification (Apple Developer portal), not
   inference from token strings or owner assertion alone. Placeholder `com.example.bloom` and
   candidate `com.bootsphotography.mike` remain unconfirmed; no app record or Cloud workflow
   is asserted to exist.

6. **"Everything downstream is blocked" (§3 signing consequences) — corrected inline.** The
   blocked set is now named precisely: the App Store Connect app record, the Xcode Cloud
   workflow, the TestFlight upload, and applying the final bundle identifier. The reversible
   local code prep (§4 row 3) is explicitly **not** blocked and needs no account, signing, or
   commit/push. (Correction 2026-11-17.)

7. **Capability gap, not OAuth-only (see `FIGMA-MCP-XCODE.md` §6).** The Figma-in-Xcode install
   step is blocked in the setup lane on a **missing native-CUA capability**
   (`mcp__cua_repl.js` / `cua.getApp` absent from that worker's tool inventory; verified by
   exact-name search, namespace search, and MCP server listing). Only the subsequent
   OAuth/consent/auth step is genuinely user-only. No Xcode-hosted agent is installed yet, so
   no consumption/OAuth/`tools/list`/read-only-call proof exists. This does not affect the
   Xcode Cloud / Supabase items in this document.

8. **Supabase (§5) — accurate per SETUP.md + food-data-and-barcodes.md.** No SDK/env consumers
   or callback wiring exist in `src/` yet; keys alone activate nothing. Migrations, RLS and both
   pgTAP suites are written but NOT executed (no container runtime; hosted Supabase needs no
   Docker). Provider callback URL (`https://<project-ref>.supabase.co/auth/v1/callback`) is
   distinct from the app's own return URLs (Site URL + `/auth/callback`). Only
   `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` (publishable) may reach the browser;
   `SUPABASE_SERVICE_ROLE_KEY`, `USDA_API_KEY`, `GOOGLE_CLIENT_SECRET` (and `APPLE_PRIVATE_KEY_PATH`)
   stay server-side. `gtinUpc` is a **result** field on Branded Foods only, not a search parameter;
   barcode matching is an exact canonical GTIN-14 comparison, preserving the original scanned
   form alongside the 14-digit canonical form (leading-zero padded). No backend/account work is
   performed here; this remains local-beta documentation only.

9. **Apple's custom-build-script rule, stated exactly (§2.1/§2.3).** A4 (accessed 2026-11-17)
   says: "Files you create with a custom build script aren't available to other custom build
   scripts, and Xcode Cloud deletes any files a custom build script creates. As a result,
   downloadable Xcode Cloud build artifacts don't include files you create with custom build
   scripts." It also says custom scripts "run in a temporary build environment where your source
   code may not be available", that resources a script needs must be placed in the `ci_scripts`
   directory, and that a **symbolic link** in `ci_scripts` is detected and made available "in a
   subsequent phase of the running action". The text does **not** state whether files written
   into the source tree are present in the built `.app`. Both earlier over-claims are therefore
   withdrawn: neither "definitely available to the build" nor "definitely removed from the
   `.app`". The **first Cloud archive is the proof**; no extra build phase is assumed; and any
   `ci_pre_xcodebuild.sh` variant must **fully regenerate** rather than consume
   `ci_post_clone.sh` output.

10. **Baseline evidence (§1.1/§6).** Corrected inline: the current record is
    `docs/verification/ios-testflight/v6/V6-DEVICE-RUN.md` — **16 checks, all PASS**, iPhone 18
    Pro simulator, unsigned, `com.example.bloom`; it verifies **F1** (16 px field input, no
    focus zoom), **F2** (five distinct dock AX frames) and **F3** (wordmark clear of the status
    area / Dynamic Island). `docs/verification/ios-testflight/STAGE2-DEVICE-RUN.md` is the
    **historical v5** record (17 checks + the unsigned-archive rehearsal) and still carries the
    v5 top-safe-area defect — historical only. **P1** (numeric Keyboard: root/header clipping)
    and **P2** (Saved/Meals invisible with a recent selection mismatch) are open, sourced from
    the primary ticket's findings, not from the v6 record; further reports may follow. All v6
    pass claims are **provisional** until the source settles (the v6 manifest records
    `gitWorkingTreeDirty: true`).

11. **`Package.resolved` location is documented, not open (§2.2).** A5 (accessed 2026-11-17)
    states the file "resides at `$filename.xcodeproj/project.workspace/xcshareddata/swiftpm/
    Package.resolved`" and must be committed and not gitignored. This repo's path is
    `native/ios/App/App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved` —
    an exact match. The earlier "unverified location / add a workspace-level lock" caveat is
    withdrawn. Only the **commit** remains pending (no git mutation here).

12. **Node >= 22 in CI has a documented mechanism (§2.3).** A5: the build environment "doesn't
    include third-party tools or dependencies. However, it includes [Homebrew], an open source
    package manager you can use to install additional software", and "To install a tool with
    Homebrew" the documented route is an executable `ci_post_clone.sh` in the `ci_scripts`
    directory next to the project/workspace; `sudo` is unavailable. The plan now installs a
    pinned supported major, puts it on `PATH`, and fails if `node --version` is below 22 —
    instead of relying on the image's contents or on reading the first build log. The specific
    formula/major choice is an implementation decision, not an Apple requirement.

13. **Eventual commit scope (§4.1).** Added an explicit commit list: root app + root
    `package-lock.json`; the native project, config, manifests and locks
    (`native/package.json`, `native/package-lock.json`, `native/capacitor.config.ts`,
    `native/scripts/`, `native/ios/App/App.xcodeproj/` incl. `Package.resolved`,
    `native/ios/App/App/`, `native/ios/App/CapApp-SPM/Package.swift`, `native/ios/App/ci_scripts/`);
    the **shared scheme**; `supabase/`; `docs/`; `tests/`. Excluded: generated output
    (`node_modules/`, root `dist/`, `native/web/`, `native/artifacts/` incl. the generated
    bundle manifest, `native/ios/App/App/public/`), `Pods/`, build products, `xcuserdata/`, and
    signing material/secrets. **No commit is performed by this worker.**

14. **Final smoke runs on the settled source (§6 row 8).** New runs must use **new run paths**
    and leave existing history immutable; the old 17-check v5 matrix is not required, and a
    clean HEAD is not implied (untracked source is the current state).

15. **Small corrections.** (a) `Package.resolved` is **not yet committed** — stated everywhere
    it appears. (b) No `xcuserdata` file was observed in this tree, so the document no longer
    claims the local scheme file lives there. (c) The **62 pgTAP assertions belong to the
    meal-reminders suite only**; the tenant-isolation suite is a separate file. (d) Team
    verification is "sign in to an **existing** Apple account with the required role" — no new
    credentials are created or requested. (e) The `§7` unverified list was renumbered: two items
    remain (archive asset presence; compute hours) and two are explicitly **withdrawn** with
    their citations.
