// @vitest-environment node
/**
 * Negative coverage: OAuth tokens, app-local nutrition links and arbitrary
 * sensitive query/hash must NEVER reach a third-party SDK through deep link
 * forwarding.
 *
 * SceneDelegate.swift once passed every incoming URL (cold and warm
 * URLContexts and NSUserActivity webpageURLs) straight to
 * `Superwall.handleDeepLink`. That leaked `mike://auth-callback?code=…`
 * (OAuth authorization codes and tokens in query/hash), `mike://log?meal=…`,
 * `mike://gaps?note=…` and any arbitrary URL into a third-party SDK. The
 * Build 162 audit first narrowed it with a `shouldForwardToSuperwall` guard;
 * Build 162 then removed Superwall entirely (RevenueCat replaces it and takes
 * no deep links). These tests statically verify the Swift source so that no
 * incoming URL is handed to any SDK again.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
const scene = readFileSync(join(ROOT, "native/ios/App/App/SceneDelegate.swift"), "utf8");
const authPlugin = readFileSync(join(ROOT, "native/ios/App/App/MikeAuthPlugin.swift"), "utf8");

// ---------------------------------------------------------------------------
// Sentinel values that must never appear in any Superwall-bound URL
// ---------------------------------------------------------------------------

const OAUTH_CODE_SENTINEL = "oauth-code-secret-7f3a9";
const OAUTH_TOKEN_SENTINEL = "access-token-secret-42";
const MEAL_SENTINEL = "breakfast";
const NOTE_SENTINEL = "n0123456789abcdef";
const HEALTH_SENTINEL = "glp1-diet-vegan";
const ARBITRARY_HOST = "evil.example.com";

describe("SceneDelegate.swift — no deep link reaches a third-party SDK", () => {
  // =================================================================
  // 1. Superwall is gone and nothing replaced its deep link forwarding
  // =================================================================

  it("does not import SuperwallKit or call Superwall at all", () => {
    expect(scene).not.toMatch(/import\s+SuperwallKit/);
    expect(scene).not.toMatch(/Superwall\./);
    expect(scene).not.toContain("shouldForwardToSuperwall");
  });

  it("no incoming URL is handed to any SDK deep link handler", () => {
    // RevenueCat takes no deep links; no SDK gets the URL contexts or web activities.
    expect(scene).not.toMatch(/\bhandleDeepLink\(/);
    expect(scene).not.toMatch(/Purchases\.shared/);
  });

  it("cold-start urlContexts go only to the app's own handler", () => {
    const cold = scene.match(/for context in connectionOptions\.urlContexts \{([\s\S]*?)\n        \}/);
    expect(cold, "cold urlContexts loop").not.toBeNull();
    expect(cold![1].trim()).toBe("handleURL(context.url)");
  });

  it("warm-start openURLContexts go only to the app's own handler and the Capacitor proxy", () => {
    const warm = scene.match(/func scene\(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>\) \{([\s\S]*?)\n    \}/);
    expect(warm, "warm openURLContexts").not.toBeNull();
    expect(warm![1]).toContain("handleURL(context.url)");
    expect(warm![1]).toContain("SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)");
    expect(warm![1]).not.toMatch(/Superwall|Purchases|RevenueCat|PostHog/);
  });

  it("warm-start continue userActivity goes only to the Capacitor proxy", () => {
    const body = scene.match(/func scene\(_ scene: UIScene, continue userActivity: NSUserActivity\) \{([\s\S]*?)\n    \}/);
    expect(body, "continue userActivity").not.toBeNull();
    expect(body![1].trim()).toBe("SceneDelegateProxy.shared.scene(scene, continue: userActivity)");
  });

  // =================================================================
  // 3. mike:// links (auth callback, app routes) stay inside the app
  // =================================================================

  it("mike:// URLs are only parsed by handleURL", () => {
    expect(scene).toContain('components.scheme == "mike"');
    const handleURLBody = scene.match(/private func handleURL\(_ url: URL\) \{[\s\S]*?\n    \}/);
    expect(handleURLBody).not.toBeNull();
    expect(handleURLBody![0]).not.toMatch(/Superwall|Purchases|RevenueCat|PostHog|trackEvent/);
  });

  // =================================================================
  // 4. handleURL (app-local routes) is unchanged and separate
  // =================================================================

  it("handleURL still processes mike:// app routes independently", () => {
    expect(scene).toContain("private func handleURL(_ url: URL)");
    expect(scene).toContain('components.scheme == "mike"');
    expect(scene).toContain('case "today", "macros", "micros":');
    expect(scene).toContain('case "train":');
    expect(scene).toContain('case "log":');
    expect(scene).toContain('case "gaps":');
  });

  it("handleURL does not call any third-party SDK", () => {
    const handleURLBody = scene.match(
      /private func handleURL\(_ url: URL\) \{[\s\S]*?\n    \}/,
    );
    expect(handleURLBody).not.toBeNull();
    expect(handleURLBody![0]).not.toMatch(/Superwall|Purchases|RevenueCat/);
  });

  // =================================================================
  // 5. ASWebAuthenticationSession remains the sole OAuth consumer
  // =================================================================

  it("ASWebAuthenticationSession is still used in MikeAuthPlugin for OAuth callback", () => {
    expect(authPlugin).toContain("ASWebAuthenticationSession");
    expect(authPlugin).toContain("callbackURLScheme");
  });

  it("SceneDelegate does not create a global token listener", () => {
    // No NotificationCenter observer for auth tokens, no global URL handler
    // that intercepts auth-callback outside ASWebAuthenticationSession.
    // The string "auth-callback" may appear in doc comments explaining what
    // is NOT forwarded, but there must be no code that processes it.
    expect(scene).not.toMatch(/NotificationCenter.*auth/i);
    expect(scene).not.toMatch(/addObserver.*token/i);
    // No case or condition that matches the auth-callback host in code.
    expect(scene).not.toMatch(/case "auth-callback"/);
    expect(scene).not.toMatch(/host == "auth-callback"/);
  });

  it("SceneDelegate does not reference OAuth code or token params", () => {
    expect(scene).not.toContain("access_token");
    expect(scene).not.toContain("refresh_token");
    expect(scene).not.toContain("id_token");
  });

  // =================================================================
  // 6. Sensitive sentinels never appear in SceneDelegate
  // =================================================================

  it("no OAuth code, token, meal, note or health sentinel is hard-coded", () => {
    for (const sentinel of [OAUTH_CODE_SENTINEL, OAUTH_TOKEN_SENTINEL, NOTE_SENTINEL, HEALTH_SENTINEL, ARBITRARY_HOST]) {
      expect(scene).not.toContain(sentinel);
    }
    expect(scene).not.toContain(`meal=${MEAL_SENTINEL}`);
  });

  // =================================================================
  // 7. Widget, gaps, meal and Capacitor navigation are preserved
  // =================================================================

  it("preserves WidgetKit timeline reload on background", () => {
    expect(scene).toContain("import WidgetKit");
    expect(scene).toContain("WidgetCenter.shared.reloadAllTimelines()");
  });

  it("preserves meal deep link queue and dispatch", () => {
    expect(scene).toContain("pendingMealDeepLinks");
    expect(scene).toContain("flushPendingDeepLinks");
    expect(scene).toContain("dispatchDeepLink");
  });

  it("preserves gaps deep link with opaque note id", () => {
    expect(scene).toContain("MikeNotificationsPlugin.isOpaqueNoteID(note)");
    expect(scene).toContain("route: 'gaps', note");
  });

  it("preserves Capacitor bridge plugin registrations", () => {
    expect(scene).toContain("bridge?.registerPluginInstance(MikeRevenueCatPlugin())");
    expect(scene).not.toContain("MikeSuperwallPlugin");
    expect(scene).toContain("bridge?.registerPluginInstance(MikeAuthPlugin())");
  });

  it("preserves SceneDelegateProxy forwarding", () => {
    expect(scene).toContain("SceneDelegateProxy.shared.scene");
  });
});
