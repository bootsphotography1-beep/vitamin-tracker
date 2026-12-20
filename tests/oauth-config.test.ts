import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MIKE_AUTH_PLUGIN_NAME,
  NATIVE_OAUTH_CALLBACK_SCHEME,
  NATIVE_OAUTH_REDIRECT_URL,
} from "../src/lib/nativeAuth";
import { WEB_OAUTH_CALLBACK_PATH } from "../src/lib/webOAuth";
import * as supabaseAuthModule from "../src/lib/supabaseAuth";
import {
  consumeAuthCallbackFromUrl,
  webOAuthUrl,
} from "../src/lib/supabaseAuth";

/* Static contract tests for the OAuth configuration: the iOS `mike` URL scheme,
 * the Sign in with Apple entitlement in both build configurations, the MikeAuth
 * plugin registration, the local Supabase redirect allowlist, and the web OAuth
 * code contracts (PKCE callback path, PKCE-only URL builder, email hash legacy).
 * No network, no simulators — these read the committed files only. */

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

afterEach(() => {
  vi.unstubAllEnvs();
});

const infoPlist = read("native/ios/App/App/Info.plist");
const appEntitlements = read("native/ios/App/App/App.entitlements");
const pbxproj = read("native/ios/App/App.xcodeproj/project.pbxproj");
const authPluginSwift = read("native/ios/App/App/MikeAuthPlugin.swift");
const supabaseConfig = read("supabase/config.toml");

/** Config text with full-line comments removed, so only active settings remain. */
const activeConfig = supabaseConfig
  .split(/\r?\n/)
  .filter((line) => !line.trimStart().startsWith("#"))
  .join("\n");

function configSection(name: string): string {
  const match = activeConfig.match(new RegExp(`\\[${name}\\]([\\s\\S]*?)(?=\\n\\[|$)`));
  if (!match) throw new Error(`Missing [${name}] section in supabase/config.toml`);
  return match[1];
}

describe("Info.plist registers the mike URL scheme", () => {
  it("declares mike under CFBundleURLSchemes", () => {
    expect(infoPlist).toMatch(
      /<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>mike<\/string>\s*<\/array>/,
    );
  });

  it("matches the scheme and redirect URL the web contract uses", () => {
    expect(NATIVE_OAUTH_CALLBACK_SCHEME).toBe("mike");
    expect(NATIVE_OAUTH_REDIRECT_URL).toBe("mike://auth-callback");
    expect(NATIVE_OAUTH_REDIRECT_URL.startsWith(`${NATIVE_OAUTH_CALLBACK_SCHEME}://`)).toBe(true);
  });
});

describe("Sign in with Apple entitlement in Debug and Release", () => {
  it("requests the applesignin entitlement with the Default value", () => {
    expect(appEntitlements).toMatch(
      /<key>com\.apple\.developer\.applesignin<\/key>\s*<array>\s*<string>Default<\/string>\s*<\/array>/,
    );
  });

  it("applies App.entitlements to both the Debug and Release app configurations", () => {
    const blocks = [
      ...pbxproj.matchAll(
        /\t\t[0-9A-F]+ \/\* (Debug|Release) \*\/ = \{\r?\n\t\t\tisa = XCBuildConfiguration;([\s\S]*?)\r?\n\t\t\};/g,
      ),
    ];
    const appBlocks = blocks.filter((b) => b[2].includes("INFOPLIST_FILE = App/Info.plist"));
    expect(appBlocks.map((b) => b[1]).sort()).toEqual(["Debug", "Release"]);
    for (const block of appBlocks) {
      expect(block[2]).toContain("CODE_SIGN_ENTITLEMENTS = App/App.entitlements");
    }
  });
});

describe("MikeAuth plugin registration", () => {
  it("compiles MikeAuthPlugin.swift into the app target Sources phase", () => {
    const occurrences = pbxproj.split("MikeAuthPlugin.swift in Sources").length - 1;
    // Once in the PBXBuildFile entry, once in the Sources build phase.
    expect(occurrences).toBeGreaterThanOrEqual(2);
  });

  it("bridges the plugin under the jsName the web contract looks up", () => {
    expect(authPluginSwift).toContain("CAPBridgedPlugin");
    const jsName = authPluginSwift.match(/jsName = "([^"]+)"/)?.[1];
    expect(jsName).toBe(MIKE_AUTH_PLUGIN_NAME);
    expect(MIKE_AUTH_PLUGIN_NAME).toBe("MikeAuth");
    expect(authPluginSwift).toContain('CAPPluginMethod(name: "signInWithApple"');
    expect(authPluginSwift).toContain('CAPPluginMethod(name: "startWebAuth"');
  });

  it("only accepts the mike callback scheme for web auth", () => {
    expect(authPluginSwift).toContain('callbackScheme == "mike"');
  });
});

describe("web OAuth code contracts", () => {
  it("pins the PKCE callback path to /auth/callback", () => {
    expect(WEB_OAUTH_CALLBACK_PATH).toBe("/auth/callback");
  });

  it("exports webOAuthUrl as the web sign-in entry point", () => {
    expect(typeof webOAuthUrl).toBe("function");
  });

  it("only the PKCE builder works: webOAuthUrl builds an S256 authorize URL and refuses an empty challenge", () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://lunogrxfxqgvblyarchc.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_testkey123456");

    const url = webOAuthUrl("google", "test-challenge-123");
    expect(url).not.toBeNull();
    const parsed = new URL(url!);
    expect(parsed.origin).toBe("https://lunogrxfxqgvblyarchc.supabase.co");
    expect(parsed.pathname).toBe("/auth/v1/authorize");
    expect(parsed.searchParams.get("provider")).toBe("google");
    expect(parsed.searchParams.get("redirect_to")).toBe(
      `${window.location.origin}${WEB_OAUTH_CALLBACK_PATH}`,
    );
    expect(parsed.searchParams.get("code_challenge")).toBe("test-challenge-123");
    expect(parsed.searchParams.get("code_challenge_method")).toBe("s256");
    expect(parsed.searchParams.get("prompt")).toBe("select_account");

    // An empty or whitespace-only challenge must never produce a URL.
    expect(webOAuthUrl("apple", "")).toBeNull();
    expect(webOAuthUrl("apple", "   ")).toBeNull();
  });

  it("no longer exports the removed implicit-flow oauthUrl stub", () => {
    expect("oauthUrl" in supabaseAuthModule).toBe(false);
  });

  it("keeps the email hash-legacy callback consumer exported", () => {
    // Email confirmation links still arrive as #access_token=... in the URL
    // fragment; this consumer must remain available for that flow.
    expect(typeof consumeAuthCallbackFromUrl).toBe("function");
  });
});

describe("supabase/config.toml redirect allowlist", () => {
  it("allows the web PKCE callback, the native mike:// return, and keeps site_url on Vite", () => {
    const array = activeConfig.match(/additional_redirect_urls = \[([\s\S]*?)\]/);
    expect(array).not.toBeNull();
    const urls = [...array![1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);

    // The web OAuth PKCE flow redirects to <origin>/auth/callback — the config
    // must allow the path the code actually uses, on both dev origins.
    expect(urls).toContain(`http://localhost:5173${WEB_OAUTH_CALLBACK_PATH}`);
    expect(urls).toContain(`http://127.0.0.1:5173${WEB_OAUTH_CALLBACK_PATH}`);

    // The native iOS Google PKCE flow returns to mike://auth-callback.
    expect(urls).toContain(NATIVE_OAUTH_REDIRECT_URL);

    expect(activeConfig).toContain('site_url = "http://localhost:5173"');
  });

  it.each(["auth.external.apple", "auth.external.google"])(
    "keeps [%s] disabled with the local provider return path configured",
    (section) => {
      const body = configSection(section);
      expect(body).toContain("enabled = false");
      expect(body).toContain('redirect_uri = "http://localhost:54321/auth/v1/callback"');
    },
  );
});
