import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Mike — Capacitor iOS configuration.
 *
 * IDENTITY
 * --------
 * `appId` is `com.bootsphotography.Mike`, the bundle identifier set in the
 * Xcode project (`native/ios/App/App.xcodeproj/project.pbxproj`, in both the
 * Debug and Release build configurations). The value here and the value in
 * the Xcode project are the same string, character for character, including
 * the capital "M" in "Mike".
 */
const config: CapacitorConfig = {
  appId: "com.bootsphotography.Mike",
  appName: "Mike",

  // Directory of the compiled web assets, relative to this native/ folder.
  //   native/web/          -> the real, generated bundle (stage 2)
  //   native/web-placeholder/ -> the committed stage-1 placeholder source
  // The Capacitor iOS project loads THIS directory only. Nothing else.
  webDir: "web",

  // Production posture: no live-reload server, no remote URL, no cleartext.
  server: {
    // Deliberately unset: `url` would load a remote website instead of the
    // bundled offline assets. NOT set on purpose.
    // url: undefined,
    // Default (and explicit) [] means every external URL is opened in the
    // external browser rather than navigated inside the WebView, so the
    // NIH/USDA/ecfr source links in the Education screen leave the app
    // instead of replacing the local bundle.
    allowNavigation: [],
    // Default false: no cleartext HTTP anywhere in the WebView.
    cleartext: false,
    // Default scheme for the bundled content; leave as the Capacitor default.
    iosScheme: "capacitor",
  },

  // Logs in debug builds only; never in a release build (nothing is logged
  // on device in production).
  loggingBehavior: "debug",

  // v6 (F1): pinch zoom is deliberately NOT disabled. A nutrition diary is a
  // document the user may want to enlarge, and the platform's own zoom must
  // stay available. Editable fields are 16px in CSS, so focus still does not
  // trigger the auto-zoom jump.
  zoomEnabled: true,

  // v6 (F3): safe-area insets are applied once, in CSS. Telling the iOS
  // wrapper not to add its own scroll-view inset keeps the wordmark below the
  // status area without a double offset inside the WebView.
  ios: {
    contentInset: "never",
  },

  // No plugins are installed. In particular there is NO camera, NO barcode,
  // NO push-notification, NO HealthKit and NO login/auth plugin, so there
  // is no native bridge surface and no corresponding usage description.
  plugins: {},
};

export default config;
