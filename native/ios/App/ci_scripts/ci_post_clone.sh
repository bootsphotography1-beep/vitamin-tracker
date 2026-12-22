#!/bin/sh
# Bloom iOS — Xcode Cloud post-clone build script.
# Location: native/ios/App/ci_scripts/ci_post_clone.sh (sibling of App.xcodeproj).
# Runs with ci_scripts/ as the working directory. Must not depend on CWD.
set -eu

# --- 0. Locate repository root ---
if [ -n "${CI_PRIMARY_REPOSITORY_PATH:-}" ]; then
  REPO_ROOT="$CI_PRIMARY_REPOSITORY_PATH"
else
  SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
  REPO_ROOT="$(cd "$SCRIPT_DIR/../../../.." && pwd)"
fi
cd "$REPO_ROOT"
echo "[ci_post_clone] repo root: $REPO_ROOT"

# --- 1. Node >= 24 via portable official distribution (no global install, no sudo) ---
# Pin a concrete supported major. The portable tarball is downloaded to a disposable
# directory, verified against its official SHA-256, and unpacked locally. The same
# bootstrap is used for CI and local clean-equivalent proof.
NODE_VERSION="24.22.3"
NODE_ARCH="darwin-arm64"
NODE_TARBALL="node-v${NODE_VERSION}-${NODE_ARCH}.tar.gz"
NODE_URL="https://nodejs.org/dist/v${NODE_VERSION}/${NODE_TARBALL}"
NODE_SHA_URL="https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt"
NODE_DIR="${REPO_ROOT}/.ci-node-${NODE_VERSION}"

if [ ! -x "${NODE_DIR}/bin/node" ]; then
  echo "[ci_post_clone] downloading Node ${NODE_VERSION} (${NODE_ARCH})..."
  TMPDIR_NODE="$(mktemp -d)"
  cd "$TMPDIR_NODE"
  curl -fsSL "$NODE_URL" -o "$NODE_TARBALL"
  curl -fsSL "$NODE_SHA_URL" -o SHASUMS256.txt
  EXPECTED_SHA="$(grep "  ${NODE_TARBALL}\$" SHASUMS256.txt | cut -d' ' -f1)"
  ACTUAL_SHA="$(shasum -a 256 "$NODE_TARBALL" | cut -d' ' -f1)"
  if [ -z "$EXPECTED_SHA" ]; then
    echo "[ci_post_clone] FATAL: could not find SHA-256 for ${NODE_TARBALL} in official SHASUMS256.txt" >&2
    rm -rf "$TMPDIR_NODE"
    exit 1
  fi
  if [ "$EXPECTED_SHA" != "$ACTUAL_SHA" ]; then
    echo "[ci_post_clone] FATAL: Node tarball SHA-256 mismatch" >&2
    echo "  expected: $EXPECTED_SHA" >&2
    echo "  actual:   $ACTUAL_SHA" >&2
    rm -rf "$TMPDIR_NODE"
    exit 1
  fi
  echo "[ci_post_clone] Node tarball SHA-256 verified: $ACTUAL_SHA"
  mkdir -p "$NODE_DIR"
  tar -xzf "$NODE_TARBALL" -C "$NODE_DIR" --strip-components=1
  rm -rf "$TMPDIR_NODE"
  cd "$REPO_ROOT"
fi

export PATH="${NODE_DIR}/bin:${PATH}"
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 24 ]; then
  echo "[ci_post_clone] FATAL: node major $NODE_MAJOR < 24" >&2
  exit 1
fi
echo "[ci_post_clone] node $(node --version) (pinned ${NODE_VERSION}, verified SHA-256)"

# --- 2. Root web app dependencies ---
cd "$REPO_ROOT"
npm ci

# --- 3. Native dependencies ---
cd "$REPO_ROOT/native"
npm ci

# --- 4. Build web bundle ---
# Public client configuration defaults for TestFlight builds (zero secrets:
# MIKE_AI_API_KEY lives exclusively in Supabase Edge Function secrets).
# Xcode Cloud Workflow Environment Variables always take precedence when set.
export VITE_SUPABASE_URL="${VITE_SUPABASE_URL:-https://lunogrxfxqgvblyarchc.supabase.co}"
export VITE_SUPABASE_ANON_KEY="${VITE_SUPABASE_ANON_KEY:-sb_publishable_O-ScUFmTRdFupy7AMjT8WA_ol5mUPzp}"
export VITE_RECIPE_AI_URL="${VITE_RECIPE_AI_URL:-https://lunogrxfxqgvblyarchc.supabase.co/functions/v1/mike-chat}"
export VITE_RECIPE_AI_ALLOW_GUEST="${VITE_RECIPE_AI_ALLOW_GUEST:-true}"
# Mike MCP server (owner, 2026-12-09: "MCP server should be on for this build"). Connecting your
# own AI is free for everyone (Fin, 2026-12-22): Settings, Quick Log and the last onboarding step offer it.
export VITE_AGENT_MCP_URL="${VITE_AGENT_MCP_URL:-https://mike-mcp.bootsphotography1.workers.dev}"
# PostHog project key is a public, write-only client token (it ships inside the app bundle).
export VITE_POSTHOG_KEY="${VITE_POSTHOG_KEY:-phc_wiD3P8JEPeozckDs6GgSA9MjNJi5v96PLUcPfynWGptM}"
export VITE_POSTHOG_HOST="${VITE_POSTHOG_HOST:-https://us.i.posthog.com}"

# --- 4a. RevenueCat public iOS SDK key (NEVER committed: no default here) ---
# Set the Xcode Cloud Workflow Environment Variable VITE_REVENUECAT_IOS_API_KEY (or
# REVENUECAT_IOS_API_KEY) to the `appl_…` public SDK key and mark it secret so it stays out
# of logs. The one value goes to both places the app reads it from:
#   - the web bundle, as VITE_REVENUECAT_IOS_API_KEY (src/lib/revenueCat.ts passes it to
#     the native plugin's configure() as a fallback);
#   - Info.plist `RevenueCatAPIKey` (AppDelegate configures RevenueCat from it at launch),
#     written into this CI checkout only (step 4c).
# Without it the app still builds and runs: purchases are unavailable and Premium comes from
# Supabase entitlements and the founding-member claim (src/state/PremiumContext.tsx).
RC_IOS_KEY="${VITE_REVENUECAT_IOS_API_KEY:-${REVENUECAT_IOS_API_KEY:-}}"
if [ -n "$RC_IOS_KEY" ]; then
  case "$RC_IOS_KEY" in
    appl_*|test_*) ;;
    *)
      echo "[ci_post_clone] FATAL: VITE_REVENUECAT_IOS_API_KEY must be a public SDK key (appl_… or test_…)" >&2
      exit 1
      ;;
  esac
fi
export VITE_REVENUECAT_IOS_API_KEY="$RC_IOS_KEY"

npm run bundle:build

# --- 4c. Write the same key into Info.plist (value never printed) ---
INFO_PLIST="$REPO_ROOT/native/ios/App/App/Info.plist"
if [ -n "$RC_IOS_KEY" ]; then
  /usr/libexec/PlistBuddy -c "Set :RevenueCatAPIKey $RC_IOS_KEY" "$INFO_PLIST"
  echo "[ci_post_clone] RevenueCat iOS SDK key set for the web bundle and Info.plist (value not printed)"
else
  echo "[ci_post_clone] WARNING: VITE_REVENUECAT_IOS_API_KEY not set; this build cannot sell or restore purchases"
fi
unset RC_IOS_KEY

# --- 5. Verify web bundle (fail-closed) ---
npm run bundle:verify

# --- 6. Capacitor sync into iOS project ---
npx cap sync ios

# --- 7. Fail-closed: embedded index + every manifest-listed asset hash ---
EMBEDDED_DIR="$REPO_ROOT/native/ios/App/App/public"
MANIFEST="$REPO_ROOT/native/artifacts/bundle-manifest.json"
HELPER="$REPO_ROOT/native/ios/App/ci_scripts/verify-embedded-assets.mjs"

if [ ! -f "$EMBEDDED_DIR/index.html" ]; then
  echo "[ci_post_clone] FATAL: embedded index.html missing after cap sync" >&2
  exit 1
fi
if [ ! -s "$EMBEDDED_DIR/index.html" ]; then
  echo "[ci_post_clone] FATAL: embedded index.html is empty" >&2
  exit 1
fi

node "$HELPER" "$MANIFEST" "$EMBEDDED_DIR"
echo "[ci_post_clone] embedded asset verification passed"

# --- Cleanup: remove portable node after successful run (keep source clean) ---
# Note: kept for CI; in local proof the disposable copy is deleted entirely.
echo "[ci_post_clone] done"
