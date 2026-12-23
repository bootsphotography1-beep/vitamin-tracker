# Mike MCP: ChatGPT on iOS, and the Cloudflare 403 (audit, 2026-12-23)

Scope: `services/mike-mcp` (the Worker at `https://mike-mcp.bootsphotography1.workers.dev`). Nothing was deployed and no
Cloudflare or ChatGPT setting was changed.

## Short answer

| Symptom | Cause | Confidence |
| --- | --- | --- |
| iOS says "Only available on desktop app" | ChatGPT treats this **plugin** as Desktop only. The likely reason is how the plugin was packaged, not the server. | Likely, not proven |
| 403 on direct connection checks | Cloudflare's Browser Integrity Check on `workers.dev` blocks some default library user agents (`error code: 1010`) before the Worker runs. | Confirmed |
| Generic cloud-plug icon | The server advertised no icon, and the plugin most likely has no logo. | Server side confirmed, plugin side likely |

## 1. "Only available on desktop app"

### What OpenAI documents

- "Plugins marked Desktop only require the ChatGPT desktop app" and "They aren't available on mobile."
  ([Plugins](https://learn.chatgpt.com/docs/plugins))
- "Some imported plugins receive this label because of how their tools are configured."
  ([Plugins in ChatGPT](https://help.openai.com/en/articles/20001256-plugins-in-chatgpt))
- "A remote MCP server alone doesn't make a plugin web-compatible."
  ([Model Context Protocol](https://learn.chatgpt.com/docs/extend/mcp))
- A plugin with a local (stdio) MCP server, or with `requires_local_executor: true` under `extensions.com.openai`, is
  marked Desktop only. ([Submit desktop-only plugins](https://developers.openai.com/plugins/deploy/desktop-only))
- To the question "Can I connect custom MCP servers on mobile?" the help center answers "No - web only." Custom servers are
  added from Plugins on ChatGPT web, and Developer mode is no longer needed first.
  ([Connecting custom MCP servers](https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt))

### What others report (not OpenAI statements)

- A workspace plugin labelled Desktop only worked on web and mobile once the same remote endpoint was added by hand as a
  custom MCP server ([community thread](https://community.openai.com/t/remote-mcp-plugin-is-desktop-only-while-direct-mcp-works-on-web-mobile-how-can-we-deploy-it-workspace-wide/1404606),
  read only through a search summary: the page refused the fetch).
- An uploaded package whose `mcp.json` carried an auth block was accepted but marked `requires_local_executor`
  ([bouch-plugins#12](https://github.com/paulieb89/bouch-plugins/issues/12)).

The first report and the help center's "web only" do not quite agree: adding a server is web only, but the report says one
already added is usable on mobile. Only a test on the phone settles it.

### Reading of the screenshot (inference)

The plugin page shows version `0.1.0`, "Capabilities: Interactive", a starter prompt ("Connect to my Mike diary.") and a
description that says "Connect to the existing Mike diary server". None of that text is in this repo. It looks like a
generated plugin package (a manifest that wraps the server URL), not a custom server added on chatgpt.com. No copy of that
package was found on this PC, so its contents could not be checked.

"By fin bots" is the developer name from the plugin or the OpenAI account. The server does not set it.

## 2. The 403

Probed on 2026-12-23, unauthenticated, read-only:

| User-Agent | `/mcp` | `/.well-known/oauth-authorization-server` |
| --- | --- | --- |
| curl, browser-like ChatGPT-User, `openai-mcp/1.0.0`, `OAI-SearchBot`, `GPTBot`, node, undici, python-requests, aiohttp, Go, Java, empty | 401 (correct challenge) | 200 |
| `Python-urllib/3.x`, `libwww-perl/6.0` | **403, `error code: 1010`** | **403** |

- The 403 is Cloudflare's, not the Worker's. The Worker has no user-agent or bot logic. Its only 403s are a forged or
  expired approval form on `/authorize` and the OAuth library's `insufficient_scope`.
- Cloudflare documents this: Browser Integrity Check runs on every `workers.dev` request, **cannot be turned off** there,
  no rule in your own zone affects it, and blocked requests never reach the Worker's logs
  ([workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/),
  [error 1010](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1010/)).
- ChatGPT's real user agent for server-side calls was not observed. The strings tried above passed, so there is no evidence
  that BIC is what affects ChatGPT, and it cannot explain the Desktop only label.
- `https://chatgpt.com/plugins/plugins_6b2bbee86b448191b3927aa3adf2d3e6` answered 200 to a plain curl GET (the signed-out
  page shell), so no 403 was reproduced there.

## 3. Server audit

Already correct on the live Worker:

- `401` with `WWW-Authenticate: Bearer ... resource_metadata=".../.well-known/oauth-protected-resource/mcp"` on GET, HEAD
  and POST `/mcp`; CORS preflight `204`, exposing `WWW-Authenticate`.
- Protected-resource metadata at both the root and the `/mcp` address; authorization-server metadata with PKCE `S256`,
  `registration_endpoint` (dynamic client registration) and `iss` in responses
  ([what ChatGPT expects](https://developers.openai.com/plugins/build/auth)).
- Streamable HTTP at `/mcp`. `/sse` answers 410.
- No widget or `ui://` resources, so no UI component forces desktop.
- Tools are free; nothing is behind a paywall.

Fixed in the repo (needs a deploy):

1. `serverInfo` now carries `title`, `description`, `websiteUrl` and `icons` (PNG and SVG). Whether ChatGPT reads
   `serverInfo.icons` is not documented, so also set the logo in the plugin.
2. New `public/icon-512.png` (the app's face) and `public/favicon.ico` (was 404); `server.json` lists the icon.
3. Every tool now sets `readOnlyHint`, `destructiveHint` and `openWorldHint` explicitly, as
   [plugin review requires](https://developers.openai.com/plugins/plugin-guidelines.md) (read-only tools lacked
   `destructiveHint`).
4. `/.well-known/openai-apps-challenge` serves `OPENAI_APPS_CHALLENGE` when set, for domain verification at
   [submission](https://developers.openai.com/plugins/deploy/submission).
5. The setup page's ChatGPT steps no longer tell people to turn on Developer mode.

Not changed, optional later: Client ID Metadata Documents (OpenAI prefers them; dynamic registration works) and per-tool
`securitySchemes`.

Still stale, outside this audit's files: the in-app ChatGPT steps in `src/components/firstmeal/FirstMealConnectAgent.tsx`
still say Developer mode and "Create app".

## 4. Checklist: ChatGPT

1. Open <https://chatgpt.com> in a **web browser** (not the iOS app), then **Plugins**, **+**, **Add custom MCP server**
   ([steps](https://developers.openai.com/api/docs/guides/developer-mode)). Menu availability depends on the plan: the help
   center names Business and Enterprise/Edu for full MCP with write tools.
2. Name `Mike`, URL `https://mike-mcp.bootsphotography1.workers.dev/mcp`, authentication **OAuth**, accept the warning,
   **Create as a plugin**. If it offers a logo, upload `services/mike-mcp/public/icon-512.png`.
3. Sign in to Mike, allow the permissions, ask it something on the web.
4. Force-quit and reopen ChatGPT on the iPhone, open the new plugin. Expected: no desktop banner.
5. Once the new one works, remove the old "Mike" plugin so the two are not confused.
6. Do not rebuild it with a local bridge (`mcp-remote`, any stdio command) or `requires_local_executor`: those are Desktop
   only. If you still have the old package, look in its `mcp.json` / `.mcp.json` and `plugin.json` for them.

If it still says desktop on the phone, the remaining route is a **public directory submission**. It needs:

- a verified individual or business identity (this also sets the publisher name);
- a published privacy policy, plus website and terms links;
- a square logo of at least 48 x 48;
- a demo account with a login and password, no extra steps. **Blocker today:** the consent page offers only Apple and
  Google (`SIGNIN_METHODS`), so reviewers cannot be given one;
- the domain token: `npx wrangler secret put OPENAI_APPS_CHALLENGE` in `services/mike-mcp`.

## 5. Checklist: Cloudflare

**On the current `workers.dev` address there is nothing to change.** WAF rules, Bot Fight Mode and Browser Integrity Check
settings in your zones do not apply to it. A client that gets error 1010 only needs to send its own `User-Agent`.

Only if such a client must work unchanged, move the Worker to your own domain. Read-only check of `bootsphotography.com`
(Free plan): **Bot Fight Mode on**, **Browser Integrity Check on**, security level medium, AI bot blocking off, no custom
WAF or configuration rules. So, in this order:

1. Workers & Pages, `mike-mcp`, Settings, Domains & Routes, add a Custom Domain such as `mcp.bootsphotography.com`.
2. Security, Settings: turn **Bot Fight Mode off**. On the Free plan no WAF rule can skip it, and it can challenge
   server-to-server MCP and OAuth calls. This is zone-wide (also `www`, `pay`, `postiz`).
3. Rules, Configuration Rules: **Browser Integrity Check off** when
   `(http.host eq "mcp.bootsphotography.com" and (http.request.uri.path eq "/mcp" or http.request.uri.path in {"/token" "/register"} or starts_with(http.request.uri.path, "/.well-known/")))`.
4. If Security Events still show blocks, add a WAF custom rule with the same expression, action **Skip** (remaining custom
   rules, managed rules, Security Level).
5. Repo and Supabase: set `PUBLIC_BASE_URL` to the new origin; update the URL in `server.json`, `public/index.html`, the
   README and the app's Mike link; add `https://<new host>/callback` to Supabase Auth's redirect URLs; keep
   `"workers_dev"` explicit in `wrangler.jsonc`. The issuer changes, so **everyone connected must reconnect**.

## 6. Retest after deploy

Deploy from `services/mike-mcp` with `npx wrangler deploy` (not done here), then:

```bash
B=https://mike-mcp.bootsphotography1.workers.dev
curl -sI $B/mcp                                   # 401 with resource_metadata
curl -s  $B/.well-known/oauth-protected-resource  # resource = $B/mcp
curl -sI $B/icon-512.png                          # 200 image/png
curl -sI $B/favicon.ico                           # 200
curl -sI $B/.well-known/openai-apps-challenge     # 404 until the token is set
```

Then in ChatGPT: refresh the plugin's metadata (or add it again), check the icon and name, run one read and one write on
web, and repeat on the iPhone.
