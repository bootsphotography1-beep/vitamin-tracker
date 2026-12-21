import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

// A dynamic import.meta.env read can inline *every* VITE_ value, even keys
// the application never reads. Only these public client settings may ship.
const publicSettings = new Set([
  "VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY", "VITE_SUPABASE_PUBLISHABLE_KEY",
  "VITE_AGENT_MCP_URL", "VITE_LLM_GATEWAY_URL", "VITE_RECIPE_AI_URL", "VITE_RECIPE_AI_ALLOW_GUEST",
  "VITE_POSTHOG_KEY", "VITE_POSTHOG_HOST", "VITE_REVENUECAT_IOS_API_KEY",
  "VITE_BARCODE_LOOKUP_URL", "VITE_BARCODE_VERIFIED_URL", "VITE_USDA_BARCODE_URL",
  "VITE_AMAZON_ASSOCIATE_TAG", "VITE_AMAZON_SCALE_URLS", "VITE_BLOOD_BUDDY_SUGGESTIONS",
  "VITE_FOOD_VERIFY_ENABLED", "VITE_FOOD_VERIFY_PROVIDERS", "VITE_FOOD_VERIFY_BARCODE_REQUIRES_CONSENT",
  "VITE_MIKE_PERF_MARKS",
]);

function publicJwt(token: string): boolean {
  try {
    return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).role === "anon";
  } catch { return false; }
}

export function restrictClientEnv(env: Record<string, unknown>, validateKeys = true) {
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith("VITE_")) continue;
    if (!publicSettings.has(name)) {
      throw new Error("Unexpected client setting. Build blocked.");
    }
    if (!validateKeys || typeof value !== "string" || !value) continue;
    if ((name.startsWith("VITE_SUPABASE_") && name.endsWith("_KEY") && !value.startsWith("sb_publishable_") && !publicJwt(value))
      || (name === "VITE_REVENUECAT_IOS_API_KEY" && !/^(appl|test)_/.test(value))
      || (name === "VITE_POSTHOG_KEY" && !value.startsWith("phc_"))) {
      throw new Error("Expected a public SDK key for " + name);
    }
  }
}

// USDA and some other providers issue opaque keys with no unique prefix.
// Compare actual server bindings too. Never print a matched value or snippet.
export function auditClientBundle(dir: string, env: NodeJS.ProcessEnv) {
  const secrets = Object.entries(env).flatMap(([name, value]) =>
    /(?:API_KEY|SERVICE_ROLE_KEY|SECRET|PRIVATE_KEY|ACCESS_TOKEN)$/i.test(name)
      && !publicSettings.has(name) && value && value.length >= 12 ? [value] : []);
  let count = 0;
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const bytes = readFileSync(join(entry.parentPath, entry.name));
    const text = bytes.toString("latin1");
    if (secrets.some(value => bytes.includes(value))
      || /AIza[\w-]{35}|\bsk[-_][\w-]{24,}|sb_secret_[\w-]{16,}|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/.test(text)
      || /[?&](?:api_key|key|access_token)=[\w-]{16,}/i.test(text)
      || [...text.matchAll(/eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g)].some(([token]) => !publicJwt(token))) {
      throw new Error("Possible secret in client output. Build blocked. No matched values printed.");
    }
    count++;
  }
  return count;
}

export function clientBundleGuard(): Plugin {
  return {
    name: "mike-public-client-only",
    // Vite constructs its define plugin before configResolved. Restrict
    // discovery first and reject prefix collisions in the resolved config.
    config() { return { envPrefix: [...publicSettings] }; },
    configResolved(config) { restrictClientEnv(config.env, config.command === "build"); },
    writeBundle(options) {
      if (!options.dir) throw new Error("Missing client output directory");
      const count = auditClientBundle(options.dir, process.env);
      console.info(`Client secret scan passed for ${count} files`);
    },
  };
}
