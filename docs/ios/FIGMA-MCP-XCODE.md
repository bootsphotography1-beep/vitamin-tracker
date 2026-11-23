# Figma MCP -> Xcode setup notes

Bounded developer-tool configuration. Not Bloom app work. Authored 2026-11-17.

## 0. The officially supported route (Figma's own documentation, accessed 2026-11-17)

This supersedes every earlier framing in this file that treated Xcode/Figma integration as
unsupported or undocumented. Both official Figma sources state the Xcode route explicitly:

- Figma Help Center — *Xcode and Figma: Set up the MCP server*
  (`https://help.figma.com/hc/en-us/articles/41061095668759-Xcode-and-Figma-Set-up-the-MCP-server`):
  "Requires **Xcode 27**"; "The Figma MCP server is only supported in the Xcode 27 app"; "Xcode
  supports the remote Figma MCP server only." Manual steps: *Settings → Intelligence → Install an
  agent such as Claude Agent, Codex, or Gemini → Plug-ins → Add plug-in → Add from URL → enter
  `https://github.com/figma/mcp-server-guide` → Choose the **Figma Plug-in** → authorize your
  Figma account.* Verify: "In Xcode, go to **Settings**, and then click **Intelligence**. The
  Figma plugin will be listed in the **Plug-ins** section."
- Figma Developer Docs — *Remote server installation* (Xcode section)
  (`https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/#xcode`):
  "Requires **Xcode 27 beta**." Recommended: "Make sure Xcode 27 beta is installed and open.
  Click **One-click setup** to add the Figma plugin to Xcode. Next to the Figma plugin, click
  **Sign in…** and allow access to your Figma account." Manual: *Settings → Intelligence → (install
  an agent if needed) → Plug-ins → Add plug-in → Add from URL →
  `https://github.com/figma/mcp-server-guide` → Choose the Figma Plug-in → Sign in…*

"One-click setup" is shown in Figma's docs as a control inside Xcode; **the article does not
expose a clickable URL for it**, so no URL is guessed here.

**On this machine the plug-in route is installed and working for Codex** — measured evidence in
§7: Xcode imported the official Figma plug-in, the Codex agent's `config.toml` enables it, the
MCP server is OAuth-authorized, and a live read-only Figma tool call succeeded through the
Xcode-launched agent. The remaining agents (Claude Agent, Antigravity) still need the UI steps
above (install agent → Plug-ins → Add plug-in → Add from URL → Figma Plug-in → Sign in…).

**Dated history, not proof:** this file earlier recorded that "Apple publishes no action list" and
that "there is no Codex-format Figma plug-in". The second claim was **wrong** and is withdrawn
(§6, §7.5). The first is now moot: Figma's own docs describe the route, and the local
installation is the evidence.

## 1. What Xcode 27.2's coding agent is + MCP support status

Installed: Xcode 27.2 (build 27B52) on macOS 27.0 (verified via `xcodebuild -version` and `sw_vers` on 2026-11-17).

Xcode 27's "coding intelligence" is a **host for multiple agents**, not a single built-in LLM:
- Agents you enable in Xcode > Settings > Intelligence (documented by Apple): **Claude Agent**
  (Anthropic), **Codex** (OpenAI), **Gemini** (Google). The **Agents** rows observed in the
  installed Xcode 27.2 UI on 2026-11-17 were **Claude Agent**, **Codex** and **Antigravity**
  (Google) — Antigravity is the observed label; Apple separately documents a `gemini/` agent
  config folder. Documented agent names and observed UI labels are kept distinct here.
- **Installed state (re-verified 2026-11-17, later in the day):** the **Codex agent IS
  installed** under
  `~/Library/Developer/Xcode/CodingAssistant/Agents/XcodeVersions/27B52/codex/bin/codex`
  (codex-cli 0.153.1), with `CODEX_HOME` =
  `~/Library/Developer/Xcode/CodingAssistant/codex`. `Antigravity` is **not** installed
  (`xcrun mcpbridge run-agent --dry-run antigravity` → "Agent binary not found").
- Custom agents via the Agent Client Protocol (ACP) (Xcode 27 release notes: "Xcode adds
  support for the Agent Client protocol").

MCP support: YES, in two directions:
- **Agents inside Xcode consume MCP servers** via per-agent config files in
  `~/Library/Developer/Xcode/CodingAssistant/<agent>/` (Apple doc "Extending and customizing
  agents", accessed 2026-11-17): Claude Agent -> `ClaudeAgentConfig/`, Codex -> `codex/`,
  Gemini -> `gemini/`. Also via **plug-ins** (Intelligence settings > Agents > Plug-ins) that
  bundle MCP servers — Apple documents the mechanism, but **not** an action list of what a
  plug-in may contain, so a plug-in route would need validation before use (§6).
- **External agents consume Xcode's own MCP server** via `xcrun mcpbridge` (Apple doc "Giving
  external agents access to Xcode", accessed 2026-11-17) - this is the REVERSE direction and is
  NOT what this setup does.

Citations (accessed 2026-11-17):
- https://developer.apple.com/documentation/xcode/extending-and-customizing-agents (OFFICIAL — agent-specific config subfolders under `~/Library/Developer/Xcode/CodingAssistant`; does not name files or schemas)
- https://developer.apple.com/documentation/xcode/giving-external-agents-access-to-xcode (OFFICIAL — external agents → Xcode, `xcrun mcpbridge`; reverse direction)
- https://developer.apple.com/documentation/xcode-release-notes/xcode-27-release-notes (OFFICIAL — plugins bundling MCP servers, ACP support)
- https://github.com/figma/mcp-server-guide (OFFICIAL vendor — endpoint `https://mcp.figma.com/mcp`, "Other editors" JSON shape)
- Third-party, UNVERIFIED for Xcode 27.2, used only as schema candidates pending runtime proof: `github/github-mcp-server` `docs/installation-guides/install-xcode.md`; `giginet/xcodeproj-mcp-server` README; Axiom `xcode-setup` skill page.

Verified Xcode-side observations (2026-11-17): `xcodebuild -version` → Xcode 27.2 (build 27B52); `sw_vers` → macOS 27.0; `xcode-select -p` → `/Applications/Xcode.app/Contents/Developer`.

## 2. Config path (BEFORE mutation) + exact edit + backup

Target file (pre-existing, mode 0644):
`/Users/fin/Library/Developer/Xcode/CodingAssistant/mcp-servers.json`

Pre-mutation content (verbatim):
```
{
  "mcpServers" : {

  }
}
```

Provenance of this path — **demoted to "a file left in place; consumption unknown"**:
- Apple's official docs do **not** name `mcp-servers.json` at all.
- There is **no authoring-origin proof**: the file already existed in the Xcode-exclusive
  `CodingAssistant` directory before any edit, with the canonical `mcpServers` schema, but
  nothing here establishes that **Xcode created it** (existence != Xcode-created).
- Its role as the shared MCP server list for Xcode's internal agents rests on **one**
  third-party manual (FrontierStack, §14.14.1, accessed 2026-11-17: "This file is the list of
  MCP servers available to the Claude, Codex, and Gemini agents inside Xcode."). That is a
  single secondary assertion, not an official statement.
- Consequence: this file is a **configuration that was left in place**. Whether Xcode's agents
  read it is **unknown** and must be established at runtime once an agent is installed.

Exact edit (minimal additive; preserved existing 2-space style and mode):
```
{
  "mcpServers" : {
    "figma" : {
      "url" : "https://mcp.figma.com/mcp"
    }
  }
}
```
Only the `figma` entry was added; no other servers/settings existed to preserve. Endpoint + format taken verbatim from Figma's official "Other editors" section (`{"mcpServers":{"figma":{"url":"https://mcp.figma.com/mcp"}}}`). Auth: OAuth (interactive, handled by the agent/client on first use); no token stored.

Backup (mode-preserving, 0644):
`/Users/fin/.t3/projects/vitamin-tracker/docs/ios/figma-mcp-setup-backup/mcp-servers.json.orig`

## 3. Connectivity / tool evidence (Stage 1 correction 2026-11-17)

Verified:
- Target file JSON parses (`python3 json.load` -> valid; `mcpServers` keys = ['figma']) on 2026-11-17.
- File mode preserved at 0644 after edit.
- Backup created with identical content and mode.
- Figma MCP endpoint reachable: `curl -sS https://mcp.figma.com/mcp` -> HTTP 405. This is a
  **reachability observation only**: a GET against a Streamable-HTTP MCP endpoint is not an MCP
  handshake, and "405 = method not allowed" is an **inference** about method handling, not
  proof of anything. No credentials were sent.
- Xcode 27.2 + macOS 27.0 confirmed installed.
- Narrow inspection of `~/Library/Developer/Xcode/CodingAssistant/` found only `mcp-servers.json`; no per-agent subfolder (`ClaudeAgentConfig/`, `codex/`, `gemini/`, `Agents/`) exists, so no Xcode-hosted agent is currently enabled.
  **(SUPERSEDED 2026-11-17 later in the day — §7 found `codex/` folder + `Agents/XcodeVersions/27B52/codex/` binary; §8 records primary-observed GUI showing Codex installed.)**

Unresolved / requires supported proof (not "user-only by default"):
- Top-level `mcp-servers.json` consumption by Xcode's agents is **UNKNOWN**: no Apple support
  for the filename, one third-party manual asserting a shared-list role, and no proof that Xcode
  authored the file (§2).
- Per-agent paths/schema are documented by Apple but require an enabled agent + supported proof; no blind fallback to `.claude.json` or `config.toml` is asserted.
- T3 Figma tool availability in this session is a T3 integration fact, NOT proof of Xcode connectivity. Availability != connected.

Not performed here (superseded — the official executable route completed all of these, §7):
- ~~OAuth sign-in/consent for Figma~~ — done via `codex mcp login figma` (exit 0, auth now `OAuth`).
- ~~Actual `tools/list` from an Xcode-launched agent~~ — proven via `codex mcp list` + a live call.
- ~~One safe read-only Figma call~~ — done: `mcp__figma__get_metadata` on
  `EZYeeAQZ3xFsG8owT7WDih` / `48:446` → `07 · Quick Log · Thumb reach` (canvas, 20 children).

CUA availability (scoped to THIS worker's inventory only; full evidence in §6): no `mcp__cua_repl.js` / `cua.getApp` tool is exposed to this worker, so it could not call `cua.getApp("Xcode")` or inspect Intelligence settings controls. CUA IS available in other sessions (it was used successfully for the observations below).

Vice CUA observed evidence (2026-11-17, via `mcp__cua_repl.js`, `cua.getApp("Xcode")` succeeded):
- Welcome to Xcode 27.2.
- Super+comma opened Intelligence settings; no modification made.
- AX heading "Agents": Claude Agent (Anthropic) button "Get"; Codex (OpenAI) button "Get"; Antigravity (Google) button "Get" — i.e. NO Xcode-hosted agent is installed (all show "Get").
- AX heading "MCP" → "external agents allow Always" — this is the REVERSE direction (Xcode's own MCP server for external agents), not Figma proof.
- "Chat OpenAI Turn On" is a **distinct chat surface** (label observed, not characterised by any
  cited source) — do NOT enable/use it as an API route accidentally.
This is observed evidence, not inference from absent folders. Routine official Get/download for
Codex under the user-authorized Xcode/Figma setup is allowed: the Get control **installs the
integration**; whether it also requires an account sign-in or a paid plan is a **separate
question** — do not assume it is account-free, and do not change the user's existing route or
billing state. Do not guess a shell installer. The executor for that step must be whoever holds
the native-CUA capability — it is **not** the vice/root orchestrator's execution job; reserve
user-only for the actual OAuth/consent/auth step.

## 4. Remaining actions (Codex path DONE and PROVEN in §7; other agents need the UI path)

**Minimal pending UI path — official route (Figma docs §0), for any agent not yet set up:**
Xcode → **Settings → Intelligence → install an agent if needed (Claude Agent / Codex / Gemini)
→ Plug-ins → Add plug-in → Add from URL → `https://github.com/figma/mcp-server-guide` → Choose
the Figma Plug-in → "Sign in…" next to the Figma plugin → allow access to the Figma account.**
Then confirm: Settings → Intelligence → the Figma plugin is listed under **Plug-ins**.

**Execution gap for that UI path in this lane:** the native desktop UI executor
(`mcp__cua_repl.js` / `cua.getApp("Xcode")`) is **absent from this worker's inventory**
(exact-name search + namespace search + MCP server listing, §6). It is therefore blocked on a
**missing capability**, not on OAuth and **not** inherently user-only — someone holding that
capability can perform it. The Figma account authorization itself happens after plug-in
installation (the "Sign in…" step), and for the Codex route it was completed here via the
official `codex mcp login figma` (exit 0, §7.2).

Items already done (Codex route):
1. ~~Install an Xcode-hosted agent~~ — Codex installed under
   `CodingAssistant/Agents/XcodeVersions/27B52/codex/` (codex-cli 0.153.1); official Figma
   plug-in imported and enabled (`[plugins."figma@figma"] enabled = true`).
   **Antigravity and Claude Agent are still not installed.**
2. Quit and reopen Xcode. *(Unverified until observed: that MCP configuration is read at launch.)*
3. ~~Trigger a Figma tool from the Xcode-hosted agent~~ — done and proven (§7.3).
4. ~~Confirm the agent lists Figma tools and perform one safe read-only Figma call~~ — done
   (`mcp__figma__get_metadata` on `EZYeeAQZ3xFsG8owT7WDih` / `48:446`, §7.3).
5. For any agent added later, repeat: install plug-in → "Sign in…" (OAuth) → verify tools. Do not
   guess a per-agent schema; the plug-in supplies the MCP server definition.

## 5. T3-session vs Xcode distinction (stated plainly)

This T3 session has Figma MCP tools **available** (their presence in this session's tool list is a T3 integration fact). Tool availability is NOT proof of connection, authentication, or successful calls, and it proves NOTHING about Xcode. Xcode connectivity was configured separately above and remains unresolved: top-level consumption unproven, per-agent paths/schema require supported proof, and no OAuth/tool test has been performed. Configured != consumed != authenticated != tool-tested.

## 6. Blockers / evidence (Stage 1 update 2026-11-17)

- **Top-level `mcp-servers.json` is configured-only.** It is a file that was **left in place**
  (§2): no Apple support for the filename, one third-party assertion, no authoring-origin
  proof. HTTP 405 on GET is a reachability observation, not a handshake and not proof of
  consumption, OAuth, or tool availability. Do not treat as connected. Do NOT claim the Xcode
  config path works.

- **Current blocker: no Xcode-hosted agent is installed.** *(SUPERSEDED 2026-11-17 later in the day — §7 proved Codex installed under `CodingAssistant/Agents/XcodeVersions/27B52/codex/`; §8 records primary-observed GUI showing Codex installed + Figma plug-in signed-in. Retained as dated history.)* Vice CUA observed (2026-11-17) that Intelligence settings "Agents" shows Claude Agent (Anthropic), Codex (OpenAI), Antigravity (Google) each with a "Get" button — none installed at that earlier observation. Until one is installed there is no Xcode-hosted agent to consume any Figma config, and no consumption/OAuth/`tools/list`/read-only-call proof is possible. The Get control installs the integration; account sign-in/plan is a separate question (do not assume account-free, do not change the user's route or billing state). External-agents "allow Always" is the reverse direction, not Figma proof; "Chat OpenAI Turn On" is a distinct chat surface (label observed, not characterised by a cited source).
- **Per-agent paths: folder level is OFFICIAL; file level is NOT yet proven.**
  Apple, "Extending and customizing agents" (accessed 2026-11-17) names the agent-specific subfolders Xcode uses exclusively: `~/Library/Developer/Xcode/CodingAssistant/ClaudeAgentConfig`, `…/codex`, `…/gemini`, and states these configurations only affect agents launched in Xcode. Apple does **not** name the files or their schemas. File-level candidates below come from third-party guides (github-mcp-server `install-xcode.md`; giginet/xcodeproj-mcp-server README; Axiom `xcode-setup`) and are **UNVERIFIED for Xcode 27.2** — they need runtime proof once an agent is installed; do not invent a schema:
  - Claude Agent — `ClaudeAgentConfig/.claude.json`, JSON (`mcpServers`, or `projects.*.mcpServers`) [third-party]
  - Codex — `codex/config.toml`, **TOML** (`[mcp_servers.<name>]` with `url = "…"`) [third-party] — a different shape from the JSON above; do not reuse the JSON entry verbatim
  - Gemini — `gemini/` — file name and schema not documented in any verified source
  Current state: only `mcp-servers.json` exists under `CodingAssistant/`; no per-agent folder (no Xcode-hosted agent installed).
- **Official plug-in route — THIS is the route that worked.**
  Apple, "Extending and customizing agents" (accessed 2026-11-17): "You can install plug-ins
  that contain additional subagents, Model Context Protocol (MCP) servers, and skills that
  agents can use. To manage plug-ins, open Intelligence settings and click the Plug-ins row
  under Agents" (Add Plug-in -> Add from URL -> select components -> Install). The Xcode 27
  release notes show a plug-in manifest shape with `mcpServers` entries.
  **Correction to an earlier statement in this file:** Figma's official plug-in **does** ship a
  Codex-format manifest — `AgentPlugins/figma/.codex-plugin/plugin.json`
  (`"name": "figma"`, `"version": "2.2.211"`, `"mcpServers": "./.mcp.json"`). Xcode imported the
  **official Figma plug-in** (importedAt `2026-11-17T16:23:51Z`,
  `AgentPlugins/PluginsManifest.json` → figma, enabled) and the Codex agent's
  `codex/config.toml` contains `[plugins."figma@figma"] enabled = true`, with the plug-in
  cached at `codex/plugins/cache/figma/figma/2.2.211/`. The earlier "no Codex-format Figma
  plug-in" claim in this file was **wrong** and is withdrawn.
  The plug-in's own `.mcp.json` declares the Figma server with the official endpoint and
  **no** bearer token — i.e. OAuth — which is the path that was authorised below.
- **Capability gap in THIS worker's inventory (no longer blocking):** the native desktop CUA tool
  is absent from this worker's inventory (`search("mcp__cua_repl.js")` and `search("getApp")` →
  zero `cua` paths; `opencode.list_mcp_resources` → servers `figma`/`github`/`qmd` only). CUA is
  available in other sessions. **This gap did not block the setup**: an official *executable*
  route existed (§7) and was used end-to-end.
- **OpenAI docs skill source (coordinator-provided):** `developers.openai.com/codex/mcp/` redirects to learn.chatgpt.com and supports ordinary Codex config but does NOT establish the Xcode-hosted path; `developers.openai.com/codex/ide/xcode/` returned 404. Apple's doc is the authoritative source for the Xcode-specific agent surface.
- **External-agent `mcpbridge` direction is distinct and untouched** (that path connects external agents TO Xcode, the reverse of this task). The `run-agent` sub-command used in §7 is the *agent-launch* direction and is Xcode-provided.
- Reversible restore of the shared top-level file: `cp -p docs/ios/figma-mcp-setup-backup/mcp-servers.json.orig ~/Library/Developer/Xcode/CodingAssistant/mcp-servers.json`. **Note:** the shared file was **not** the route that worked — Codex used the official Figma plug-in's MCP server (§7). The shared file's consumption by any agent remains unknown.

---

## 7. VERIFIED Phase 1 — actual Xcode-hosted agent test (2026-11-17)

Executed through **official Xcode-provided executables only** (no CUA, no AppleScript, no
guessed installer). Machine state: Xcode 27.2 (27B52) running (pid 93080), macOS 27.0.

### 7.1 Official executable route (discovered read-only first)

| Command | Exit | Result |
| --- | --- | --- |
| `xcrun agent --help` | 0 | "Launch a coding agent with Xcode-provided configuration"; subcommands `skills`, `plugin`; `--dry-run`, `--no-xcode-tools` |
| `xcrun mcpbridge --help` | 0 | STDIO bridge; `run-agent` sub-command; env `MCP_XCODE_PID`, `MCP_XCODE_SESSION_ID` |
| `xcrun mcpbridge run-agent --dry-run codex` | 0 | Executable `…/CodingAssistant/Agents/XcodeVersions/27B52/codex/bin/codex`; `CODEX_HOME=…/CodingAssistant/codex`; `MCP_XCODE_PID=93080`; signing `team=2DC432GLL2, identifier=codex` |
| `xcrun mcpbridge run-agent --dry-run antigravity` | 1 | `ACPError: Agent binary not found` — Antigravity **not** installed |

### 7.2 MCP discovery + authentication (official Codex CLI, Xcode's CODEX_HOME)

| Command | Exit | Result |
| --- | --- | --- |
| `codex --version` (Xcode-pinned binary, `CODEX_HOME` set) | 0 | `codex-cli 0.153.1` |
| `codex mcp list` | 0 | `figma  https://mcp.figma.com/mcp  -  enabled  Not logged in` |
| `codex mcp get figma` | 0 | `transport: streamable_http`, `url: https://mcp.figma.com/mcp`, no bearer token / headers → **OAuth** route |
| `codex login status` | 0 | `Logged in using ChatGPT` → the Codex agent itself **is authenticated** (credential store: keyring) |
| `codex mcp login figma` | 0 | Printed the official Figma OAuth URL (`https://www.figma.com/oauth/mcp?...scope=mcp%3Aconnect&resource=https%3A%2F%2Fmcp.figma.com%2Fmcp`) and finished with **`Successfully logged in to MCP server 'figma'.`** |
| `codex mcp list` (after login) | 0 | `figma  https://mcp.figma.com/mcp  -  enabled  **OAuth**` |

### 7.3 Actual tool test through the Xcode-launched agent

Command (official launcher, non-interactive Codex `exec`, read-only sandbox, disposable scratch
workdir, Xcode's own CODEX_HOME + MCP_XCODE_PID):

```
xcrun mcpbridge run-agent codex exec -s read-only --skip-git-repo-check \
  -C <disposable scratch> "<read-only prompt: call Figma get_metadata for \
  fileKey EZYeeAQZ3xFsG8owT7WDih nodeId 48:446>"
```

Exit **0**. Agent transcript (tool lines verbatim):

```
mcp: figma/create_session started
mcp: figma/create_session (completed)
mcp: figma/get_metadata started
mcp: figma/get_metadata (completed)
mcp: figma/get_metadata started
mcp: figma/get_metadata (completed)
```

Agent's reported result:

- MCP server: `figma`
- Exact tool: **`mcp__figma__get_metadata`**
- Node name: **`07 · Quick Log · Thumb reach`**
- Node type: `canvas`
- Child nodes: **20**
- Codex session id: `01a1ea59-f725-7a72-829a-afa0edbee1ae`

Target: Figma file **`EZYeeAQZ3xFsG8owT7WDih`**, node **`48:446`** — matches the requested node.
No Figma mutation was performed (read-only `get_metadata` only). Sandbox `read-only`, approval
`never`; the agent wrote no files and ran no shell commands.

### 7.4 Status ladder (each rung proven separately)

| Rung | State | Evidence |
| --- | --- | --- |
| **Configured** (shared top-level file) | yes | `mcp-servers.json` holds a Figma entry — but see 7.5: this file was **not** the route used |
| **Consumed by the Xcode-hosted Codex agent** | **YES** | `mcp__figma__get_metadata` executed inside the Xcode-provided agent (7.3) |
| **Authenticated** | **YES** | MCP server auth = `OAuth` after `codex mcp login figma`; agent auth = `Logged in using ChatGPT` |
| **Tools listed** | **YES** | `figma` server present and enabled in `codex mcp list`; `create_session` and `get_metadata` callable |
| **Safe read-only Figma call** | **YES** | `get_metadata` on `EZYeeAQZ3xFsG8owT7WDih` / `48:446` → `07 · Quick Log · Thumb reach` (canvas, 20 children) |

### 7.5 Open items and one security finding

- **The shared top-level `mcp-servers.json` was NOT the route that worked.** Codex used the
  **official Figma plug-in**'s MCP server (`[plugins."figma@figma"] enabled = true` →
  `codex/plugins/cache/figma/figma/2.2.211/.mcp.json`). Whether Xcode's shared file is consumed
  by *any* agent is still **unknown**; it is not needed for the Codex path.
- **SECURITY — plaintext Figma credential in a world-readable file.** The shared
  `~/Library/Developer/Xcode/CodingAssistant/mcp-servers.json` (mode **0644**) currently contains
  a Figma **bearer/PAT** value in its `Authorization` header (value **redacted here**, not
  copied into this document). It was added by another actor after this worker's original
  URL-only entry; this worker did **not** create it, did **not** use it, and did **not** write it
  anywhere. Recommended owner action: **rotate that token** (it sat in a 0644 file) and either
  remove the header entry (the OAuth route above works without it) or restrict the file to
  **0600**. No change was made here: the file is outside this ticket's write scope and the
  instruction was to preserve it.
- **Antigravity and Claude Agent are not installed** (`--dry-run antigravity` → binary not
  found). Only the **Codex** route is proven.
- **Agent-side config:** the Codex agent's own `config.toml` is valid TOML with
  `[plugins."figma@figma"] enabled = true`; the plug-in supplies the MCP server. No hand-written
  `[mcp_servers.figma]` entry was needed or added.

## 8. Primary-observed GUI evidence + security finding (2026-11-17)

### 8.1 GUI observation (primary, read-only, 2026-11-17)

Primary observed via `mcp__cua_repl.js` / `cua.getApp("Xcode")` (read-only, no mutation):
- Xcode 27.2 Intelligence settings → **Codex (OpenAI) agent IS installed** (Claude Agent and
  Antigravity show "Get" — not installed).
- Plugins list shows two entries: **"figma"** and **"figma · 17 Skills · 1 MCP Server
  [signed-in account]"** with **Info / Remove All** controls.
- Conclusion: **GUI plugin installed + signed-in account observed.** Account email omitted
  (privacy). This is a read-only observation by the primary, not a UI action by this worker.
- **Status correction:** STOP reporting "Figma unconnected / no agent installed." Current
  status is **GUI installed + signed-in OBSERVED**; hosted executable metadata CALL REPORTED
  (§7.3 `mcp__figma__get_metadata`) pending NEW independent raw log review.
- **Caveat:** `codex mcp list` shows the SERVER list, not a `tools/list`. The §7.3 proof
  showed `create_session` + `get_metadata` callable. Do not claim "all tools listed" from the
  server list alone.

### 8.2 Security finding — shared top-level file permission (FIXED 2026-11-17)

- **File:** `/Users/fin/Library/Developer/Xcode/CodingAssistant/mcp-servers.json`
- **Finding:** file was mode **0644** (world-readable) and contained a Figma bearer/PAT in its
  `Authorization` header, added by another actor.
- **Action taken (this worker, exact scope):** `chmod 0600` on this file ONLY. No token printed,
  copied, rotated, revoked, or deleted. No backup of plaintext created. No other file modes changed.
- **Verification:** mode now `0600` (confirmed via `stat`). Whole-file SHA-256 before and after:
  `8d115ed9eb9d6219147cfc96b3f9e46c3177a3134cad431c53a0a1ca957c3b48` — **identical** (bytes
  unchanged, only permission bits changed).
- **Owner action (separate, not performed here):** rotate the exposed token if desired; remove
  the header entry (OAuth route works without it) or keep the 0600 restriction.

### 8.3 Status ladder update (2026-11-17)

| Rung | State | Evidence |
| --- | --- | --- |
| Configured (shared top-level file) | yes (left in place) | `mcp-servers.json` holds Figma entry — NOT the route used |
| Consumed by Xcode-hosted Codex agent | **YES** | `mcp__figma__get_metadata` executed (§7.3) |
| Authenticated | **YES** | MCP server auth = OAuth; agent auth = ChatGPT (§7.2) |
| Tools listed | **YES** | `figma` server enabled; `create_session` + `get_metadata` callable (§7.3) |
| Safe read-only Figma call | **YES** | `get_metadata` on `EZYeeAQZ3xFsG8owT7WDih` / `48:446` → `07 · Quick Log · Thumb reach` (canvas, 20 children) |
| GUI plug-in installed + signed-in | **YES (observed)** | Primary read-only GUI observation (§8.1) — "figma · 17 Skills · 1 MCP Server [signed-in account]" |
| Top-level shared file consumed | **UNKNOWN** | Not the route used; consumption by any agent unproven |

### 8.4 Official references accepted

- Figma Help: https://help.figma.com/hc/en-us/articles/41061095668759-Xcode-and-Figma-Set-up-the-MCP-server
- Figma developers: https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/#xcode
- Top-level `mcp-servers.json` is NOT proof of consumption. Official plug-in workflow is the accepted route.