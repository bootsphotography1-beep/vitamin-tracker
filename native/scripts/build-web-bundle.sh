#!/usr/bin/env bash
#
# Bloom — deterministic web-bundle build/copy for the Capacitor iOS shell.
#
# Modes:
#   placeholder  Stage 1 only. Copies native/web-placeholder/ into native/web/ so the
#                scaffold is runnable before the real v5 bundle exists.
#   bundle       Stage 2. Builds the SETTLED root web app into native/web/ with relative
#                asset URLs, then writes a provenance manifest.
#   verify       Re-hashes native/web/ and compares it against the last manifest.
#
# ROOT-SAFETY CONTRACT (why this cannot mutate the repository root)
# ------------------------------------------------------------------
#  * The build runs through the root's ALREADY-INSTALLED vite binary
#    (node_modules/.bin/vite). Nothing is installed; no root manifest is touched.
#  * The output directory is native/web/ — inside this scaffold, never the root's dist/.
#    The root's dist/ is not written, not emptied and not read.
#  * --base=./ overrides the base URL on the command line only. The root's
#    vite.config.ts and index.html are READ, never written, so the relative-asset
#    fix does not leak back into the web app's own build.
#  * Only git READ commands are used (rev-parse / status / diff) to record the
#    source state. No git state is created, changed or cleaned.
#
set -eu

MODE="${1:-}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
NATIVE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
REPO_ROOT="$(cd "${NATIVE_DIR}/.." && pwd)"

WEB_OUT="${NATIVE_DIR}/web"
PLACEHOLDER_DIR="${NATIVE_DIR}/web-placeholder"
ARTIFACTS_DIR="${NATIVE_DIR}/artifacts"
MANIFEST="${ARTIFACTS_DIR}/bundle-manifest.json"
VITE_BIN="${REPO_ROOT}/node_modules/.bin/vite"

log() { printf '[build-web-bundle] %s\n' "$*"; }
die() { printf '[build-web-bundle] ERROR: %s\n' "$*" >&2; exit 1; }

sha_of() { shasum -a 256 "$1" 2>/dev/null | cut -d' ' -f1; }

# Hash every file under a directory. Output lines: "<sha256>  <path relative to dir>".
hash_tree() {
  dir="$1"
  [ -d "$dir" ] || { echo ""; return 0; }
  ( cd "$dir" && find . -type f ! -name '.DS_Store' | LC_ALL=C sort | while IFS= read -r f; do
      h=$(shasum -a 256 "$f" | cut -d' ' -f1)
      printf '%s  %s\n' "$h" "${f#./}"
    done )
}

tree_hash_of() { # directory -> single sha256 over the sorted hash list
  hash_tree "$1" | shasum -a 256 | cut -d' ' -f1
}

case "$MODE" in
  placeholder)
    [ -d "$PLACEHOLDER_DIR" ] || die "missing $PLACEHOLDER_DIR"
    log "staging the stage-1 placeholder into $WEB_OUT"
    rm -rf "$WEB_OUT"
    mkdir -p "$WEB_OUT"
    cp -R "$PLACEHOLDER_DIR/." "$WEB_OUT/"
    log "placeholder staged (no manifest written for a placeholder bundle)"
    ;;

  bundle)
    [ -x "$VITE_BIN" ] || die "root vite binary not found at $VITE_BIN (run npm ci in the repo root first)"
    [ -f "$REPO_ROOT/index.html" ] || die "no root index.html — is this the Bloom repo root?"
    [ -x "${REPO_ROOT}/node_modules/.bin/tsc" ] || die "root tsc not found (run npm ci in the repo root first)"
    log "step 1/3: typecheck (tsc --noEmit) — mirrors the root 'build' script; writes nothing"
    (
      cd "$REPO_ROOT"
      "${REPO_ROOT}/node_modules/.bin/tsc" --noEmit -p tsconfig.json
    )
    log "typecheck OK"
    log "step 2/3: building the web app: vite build --base=./ --outDir native/web --emptyOutDir"
    log "the root's dist/ is NOT touched: output goes to $WEB_OUT"
    (
      cd "$REPO_ROOT"
      "$VITE_BIN" build --base=./ --outDir "$WEB_OUT" --emptyOutDir
    )
    [ -f "$WEB_OUT/index.html" ] || die "build produced no $WEB_OUT/index.html"

    if grep -q 'src="/' "$WEB_OUT/index.html" || grep -q 'href="/' "$WEB_OUT/index.html"; then
      die "bundle still contains absolute asset paths — the --base=./ override did not take effect"
    fi
    log "asset-path check passed (no absolute /asset references in index.html)"

    src_head="not-a-git-repository"; src_branch="unknown"; src_dirty="false"; src_diff=""
    if git -C "$REPO_ROOT" rev-parse --git-dir >/dev/null 2>&1; then
      src_head="$(git -C "$REPO_ROOT" rev-parse HEAD 2>/dev/null || echo unknown)"
      src_branch="$(git -C "$REPO_ROOT" rev-parse --abbrev-ref HEAD 2>/dev/null || echo unknown)"
      src_status="$(git -C "$REPO_ROOT" status --porcelain=v1 2>/dev/null || true)"
      [ -n "$src_status" ] && src_dirty="true"
      src_diff="$(git -C "$REPO_ROOT" diff --stat 2>/dev/null || true)"
    fi

    mkdir -p "$ARTIFACTS_DIR"
    HASHES="$(mktemp)"
    hash_tree "$WEB_OUT" > "$HASHES"
    FILE_COUNT="$(wc -l < "$HASHES" | tr -d ' ')"
    TREE_SHA="$(shasum -a 256 "$HASHES" | cut -d' ' -f1)"

    {
      printf '{\n'
      printf '  "kind": "bloom.native.bundle-manifest/1",\n'
      printf '  "bundleKind": "vite-build",\n'
      printf '  "generatedAt": "%s",\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
      printf '  "source": {\n'
      printf '    "repoRoot": "%s",\n' "$REPO_ROOT"
      printf '    "gitHead": "%s",\n' "$src_head"
      printf '    "gitBranch": "%s",\n' "$src_branch"
      printf '    "gitWorkingTreeDirty": %s,\n' "$src_dirty"
      printf '    "gitTrackedDiffStat": "%s",\n' "$(printf '%s' "$src_diff" | tr '\n' ';' | sed 's/"/\\"/g')"
      printf '    "trackedInputs": {\n'
      printf '      "index.html": "%s",\n' "$(sha_of "$REPO_ROOT/index.html")"
      printf '      "vite.config.ts": "%s",\n' "$(sha_of "$REPO_ROOT/vite.config.ts")"
      printf '      "package.json": "%s",\n' "$(sha_of "$REPO_ROOT/package.json")"
      printf '      "package-lock.json": "%s",\n' "$(sha_of "$REPO_ROOT/package-lock.json")"
      printf '      "srcTreeSha256": "%s",\n' "$(tree_hash_of "$REPO_ROOT/src")"
      printf '      "publicTreeSha256": "%s"\n' "$(tree_hash_of "$REPO_ROOT/public")"
      printf '    },\n'
      printf '    "trackedInputFileCounts": { "src": %s, "public": %s }\n' \
        "$(find "$REPO_ROOT/src" -type f ! -name '.DS_Store' | wc -l | tr -d ' ')" \
        "$(find "$REPO_ROOT/public" -type f ! -name '.DS_Store' | wc -l | tr -d ' ')"
      printf '  },\n'
      printf '  "output": {\n'
      printf '    "webDir": "%s",\n' "$WEB_OUT"
      printf '    "base": "./",\n'
      printf '    "fileCount": %s,\n' "$FILE_COUNT"
      printf '    "treeSha256": "%s",\n' "$TREE_SHA"
      printf '    "files": [\n'
      awk '{ gsub(/"/, "\\\"", $2); printf "      { \"sha256\": \"%s\", \"path\": \"%s\" }", $1, $2; if (NR < n) printf ",\n"; else printf "\n" }' n="$FILE_COUNT" "$HASHES"
      printf '    ]\n'
      printf '  }\n'
      printf '}\n'
    } > "$MANIFEST"
    rm -f "$HASHES"
    log "bundle ready: $WEB_OUT ($FILE_COUNT files, treeSha256=$TREE_SHA)"
    log "manifest written: $MANIFEST"
    ;;

  verify)
    [ -f "$MANIFEST" ] || die "no manifest at $MANIFEST — run 'bundle' first"
    [ -d "$WEB_OUT" ] || die "no bundle at $WEB_OUT"
    TMP="$(mktemp)"
    hash_tree "$WEB_OUT" > "$TMP"
    EXPECTED="$(grep '"treeSha256"' "$MANIFEST" | head -1 | sed 's/.*: "//; s/".*//')"
    ACTUAL="$(shasum -a 256 "$TMP" | cut -d' ' -f1)"
    rm -f "$TMP"
    if [ "$EXPECTED" = "$ACTUAL" ]; then
      log "OK: native/web matches the recorded manifest (treeSha256=$ACTUAL)"
    else
      die "MISMATCH: manifest treeSha256=$EXPECTED but native/web is $ACTUAL"
    fi
    ;;

  *)
    die "usage: $0 {placeholder|bundle|verify}"
    ;;
esac
