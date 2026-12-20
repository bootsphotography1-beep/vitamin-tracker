// @vitest-environment node
/**
 * Negative coverage: OAuth tokens, app-local nutrition links and arbitrary
 * sensitive query/hash must NEVER reach Superwall through deep link forwarding.
 *
 * SceneDelegate.swift previously passed every incoming URL — cold and warm
 * URLContexts and NSUserActivity webpageURLs — straight to
 * `Superwall.handleDeepLink`. That leaked `mike://auth-callback?code=…`
 * (OAuth authorization codes and tokens in query/hash), `mike://log?meal=…`,
 * `mike://gaps?note=…` and any arbitrary URL into a third-party SDK.
 *
 * The fix adds a `shouldForwardToSuperwall` guard that only accepts
 * Superwall's own hosted app-link URLs
 * (`https://<subdomain>.superwall.app/app-link/...`). These tests enforce
 * that regression stays fixed by statically verifying the Swift source.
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

describe("SceneDelegate.swift — Superwall deep link guard", () => {
  // =================================================================
  // 1. The guard function exists and is restrictive
  // =================================================================

  it("defines a shouldForwardToSuperwall guard", () => {
    expect(scene).toContain("private func shouldForwardToSuperwall(_ url: URL) -> Bool");
  });

  it("guard only accepts https scheme", () => {
    const guardMatch = scene.match(
      /private func shouldForwardToSuperwall[\s\S]*?components\.scheme == "https"/,
    );
    expect(guardMatch, "guard must require https scheme").not.toBeNull();
  });

  it("guard only accepts superwall.app hosts (apex or subdomain)", () => {
    const guardMatch = scene.match(
      /private func shouldForwardToSuperwall[\s\S]*?host == "superwall\.app" \|\| host\.hasSuffix\("\.superwall\.app"\)/,
    );
    expect(guardMatch, "guard must restrict host to superwall.app").not.toBeNull();
  });

  it("guard only accepts /app-link/ path prefix", () => {
    const guardMatch = scene.match(
      /private func shouldForwardToSuperwall[\s\S]*?components\.path\.hasPrefix\("\/app-link\/"\)/,
    );
    expect(guardMatch, "guard must require /app-link/ path").not.toBeNull();
  });

  it("guard rejects URLs with user, password or port components", () => {
    const guardMatch = scene.match(
      /private func shouldForwardToSuperwall[\s\S]*?components\.user == nil[\s\S]*?components\.password == nil[\s\S]*?components\.port == nil/,
    );
    expect(guardMatch, "guard must reject user/password/port").not.toBeNull();
  });

  // =================================================================
  // 2. All four Superwall.handleDeepLink call sites are guarded
  // =================================================================

  it("cold-start urlContexts forward is guarded", () => {
    // In willConnectTo: for context in connectionOptions.urlContexts { ... }
    const coldUrlMatch = scene.match(
      /for context in connectionOptions\.urlContexts \{[\s\S]*?if shouldForwardToSuperwall\(context\.url\) \{[\s\S]*?Superwall\.handleDeepLink\(context\.url\)/,
    );
    expect(coldUrlMatch, "cold urlContexts must be guarded").not.toBeNull();
  });

  it("cold-start userActivities forward is guarded", () => {
    const coldActivityMatch = scene.match(
      /for userActivity in connectionOptions\.userActivities[\s\S]*?if let webpageURL = userActivity\.webpageURL, shouldForwardToSuperwall\(webpageURL\) \{[\s\S]*?Superwall\.handleDeepLink\(webpageURL\)/,
    );
    expect(coldActivityMatch, "cold userActivities must be guarded").not.toBeNull();
  });

  it("warm-start openURLContexts forward is guarded", () => {
    const warmUrlMatch = scene.match(
      /func scene\(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>\) \{[\s\S]*?if shouldForwardToSuperwall\(context\.url\) \{[\s\S]*?Superwall\.handleDeepLink\(context\.url\)/,
    );
    expect(warmUrlMatch, "warm openURLContexts must be guarded").not.toBeNull();
  });

  it("warm-start continue userActivity forward is guarded", () => {
    const warmActivityMatch = scene.match(
      /func scene\(_ scene: UIScene, continue userActivity: NSUserActivity\) \{[\s\S]*?shouldForwardToSuperwall\(webpageURL\)[\s\S]*?Superwall\.handleDeepLink\(webpageURL\)/,
    );
    expect(warmActivityMatch, "warm continue userActivity must be guarded").not.toBeNull();
  });

  it("no unguarded Superwall.handleDeepLink call remains", () => {
    // Every Superwall.handleDeepLink must appear inside an `if shouldForwardToSuperwall` block.
    // Count total calls and guarded calls — they must match.
    const totalCalls = (scene.match(/Superwall\.handleDeepLink\(/g) ?? []).length;
    const guardedCalls = (scene.match(/if shouldForwardToSuperwall[^{]*\{[^}]*Superwall\.handleDeepLink\(/g) ?? []).length;
    // The multi-line guard in `continue userActivity` uses a comma condition,
    // so also count that pattern.
    const commaGuardedCalls = (scene.match(/shouldForwardToSuperwall\(webpageURL\) \{[\s\S]*?Superwall\.handleDeepLink\(/g) ?? []).length;
    expect(totalCalls).toBeGreaterThan(0);
    expect(guardedCalls + commaGuardedCalls).toBe(totalCalls);
  });

  // =================================================================
  // 3. The guard rejects mike:// scheme entirely (auth callback, app routes)
  // =================================================================

  it("guard rejects mike:// scheme — shouldForwardToSuperwall requires https", () => {
    // The guard's first condition is `components.scheme == "https"`,
    // which means any `mike://` URL (scheme "mike") fails the guard.
    const guardBody = scene.match(
      /private func shouldForwardToSuperwall[\s\S]*?\n    \}/,
    );
    expect(guardBody).not.toBeNull();
    expect(guardBody![0]).toContain('components.scheme == "https"');
    // There is no branch that accepts "mike" scheme.
    expect(guardBody![0]).not.toContain('"mike"');
  });

  it("guard does not special-case auth-callback host", () => {
    const guardBody = scene.match(
      /private func shouldForwardToSuperwall[\s\S]*?\n    \}/,
    );
    expect(guardBody).not.toBeNull();
    expect(guardBody![0]).not.toContain("auth-callback");
  });

  it("guard does not special-case app route hosts (today, log, gaps)", () => {
    const guardBody = scene.match(
      /private func shouldForwardToSuperwall[\s\S]*?\n    \}/,
    );
    expect(guardBody).not.toBeNull();
    expect(guardBody![0]).not.toContain('"today"');
    expect(guardBody![0]).not.toContain('"log"');
    expect(guardBody![0]).not.toContain('"gaps"');
  });

  // =================================================================
  // 4. handleURL (app-local routes) is unchanged and separate
  // =================================================================

  it("handleURL still processes mike:// app routes independently", () => {
    expect(scene).toContain("private func handleURL(_ url: URL)");
    expect(scene).toContain('components.scheme == "mike"');
    expect(scene).toContain('case "today":');
    expect(scene).toContain('case "log":');
    expect(scene).toContain('case "gaps":');
  });

  it("handleURL does not call Superwall", () => {
    const handleURLBody = scene.match(
      /private func handleURL\(_ url: URL\) \{[\s\S]*?\n    \}/,
    );
    expect(handleURLBody).not.toBeNull();
    expect(handleURLBody![0]).not.toContain("Superwall");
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
  // 6. Sensitive sentinels never appear near Superwall calls
  // =================================================================

  it("no OAuth code sentinel near any Superwall call", () => {
    const superwallLines = scene
      .split("\n")
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => line.includes("Superwall.handleDeepLink"));
    for (const { index } of superwallLines) {
      const context = scene.split("\n").slice(Math.max(0, index - 5), index + 1).join("\n");
      expect(context).not.toContain(OAUTH_CODE_SENTINEL);
      expect(context).not.toContain(OAUTH_TOKEN_SENTINEL);
      expect(context).not.toContain("code=");
      expect(context).not.toContain("access_token");
    }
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
    expect(scene).toContain("bridge?.registerPluginInstance(MikeSuperwallPlugin())");
    expect(scene).toContain("bridge?.registerPluginInstance(MikeAuthPlugin())");
  });

  it("preserves SceneDelegateProxy forwarding", () => {
    expect(scene).toContain("SceneDelegateProxy.shared.scene");
  });
});
