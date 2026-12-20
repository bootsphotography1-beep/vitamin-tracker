import type { Scope } from "../env";
import { documentShell, escapeHtml, mikeMascotSvg, safeHref } from "./html";

const SCOPE_COPY: Record<Scope, string> = {
  "diary:write": "Log food to your Mike diary",
  "diary:read": "See today's food and your targets",
  "workout:read": "See the workout summary you choose to share",
  "workout:write": "Suggest workouts for you to review in Mike",
};

export interface ConsentPageProps {
  clientName: string;
  scopes: Scope[];
  csrf: string;
  state: string;
  providers: { apple: string; google: string };
  /** Sign-in options to show. Omitted means all three. */
  methods?: Array<"apple" | "google" | "email">;
  emailStartAction: string;
  emailVerifyAction: string;
  email?: string;
  step: "choose" | "code" | "approve";
  userEmail?: string;
  error?: string;
}

/** Render the consent flow page for the given step. Returns a full HTML document. */
export function renderConsentPage(p: ConsentPageProps): string {
  const client = escapeHtml(p.clientName);
  const csrf = escapeHtml(p.csrf);
  const state = escapeHtml(p.state);
  const alert = p.error ? `<p class="alert" role="alert">${escapeHtml(p.error)}</p>\n` : "";

  let body: string;
  switch (p.step) {
    case "code": {
      const sentTo = p.email ? ` to ${escapeHtml(p.email)}` : "";
      body = `${mikeMascotSvg()}
<h1>Check your email</h1>
<p class="lede">Enter the code we sent${sentTo}.</p>
${alert}<form class="stack" method="post" action="${escapeHtml(p.emailVerifyAction)}">
<input type="hidden" name="csrf" value="${csrf}">
<input type="hidden" name="state" value="${state}">
<input type="hidden" name="email" value="${escapeHtml(p.email ?? "")}">
<label class="sr-only" for="code">Sign-in code</label>
<input id="code" class="field field-code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,10}" minlength="6" maxlength="10" placeholder="Code" required autofocus>
<button class="btn btn-primary" type="submit">Verify</button>
</form>`;
      break;
    }
    case "approve": {
      const scopeItems = p.scopes
        .filter((s): s is Scope => s in SCOPE_COPY)
        .map(s => s.startsWith("workout:")
          ? `<li><label><input form="grant" type="checkbox" name="scope" value="${s}"> ${escapeHtml(SCOPE_COPY[s])}</label></li>`
          : `<li>${escapeHtml(SCOPE_COPY[s])}</li>`)
        .join("\n");
      const who = p.userEmail ? `<p class="who">Signed in as ${escapeHtml(p.userEmail)}</p>\n` : "";
      body = `${mikeMascotSvg()}
<h1>Allow ${client}?</h1>
${who}${alert}<div class="card">
<ul class="scopes">
${scopeItems}
</ul>
</div>
<form id="grant" class="row" method="post">
<input type="hidden" name="csrf" value="${csrf}">
<input type="hidden" name="state" value="${state}">
<button class="btn btn-ghost" type="submit" name="decision" value="deny">Cancel</button>
<button class="btn btn-primary" type="submit" name="decision" value="approve">Allow</button>
</form>`;
      break;
    }
    case "choose":
    default: {
      const on = new Set(p.methods ?? ["apple", "google", "email"]);
      const emailOn = on.has("email");
      const buttons = [
        on.has("apple") ? `<a class="btn btn-apple" href="${safeHref(p.providers.apple)}">Continue with Apple</a>` : "",
        on.has("google") ? `<a class="btn btn-google" href="${safeHref(p.providers.google)}">Continue with Google</a>` : "",
      ].filter(Boolean);
      const providerButtons = buttons.length ? `<div class="stack">
${buttons.join("\n")}
</div>
` : "";
      body = `${mikeMascotSvg()}
<h1>Connect ${client} to Mike</h1>
<p class="lede">Sign in to Mike to continue.</p>
${alert}${providerButtons}${providerButtons && emailOn ? `<div class="divider">or</div>
` : ""}${emailOn ? `<form class="stack" method="post" action="${escapeHtml(p.emailStartAction)}">
<input type="hidden" name="csrf" value="${csrf}">
<input type="hidden" name="state" value="${state}">
<label class="sr-only" for="email">Email</label>
<input id="email" class="field" name="email" type="email" inputmode="email" autocomplete="email" autocapitalize="none" spellcheck="false" placeholder="you@example.com" value="${escapeHtml(p.email ?? "")}" required>
<button class="btn btn-primary" type="submit">Continue with email</button>
</form>` : ""}`;
      break;
    }
  }

  return documentShell({ title: `Connect ${p.clientName} to Mike`, body });
}

/** Shown after the user allows or the agent is connected. */
export function renderDonePage(p: { clientName: string }): string {
  const body = `${mikeMascotSvg()}
<h1>You're connected</h1>
<p class="lede">${escapeHtml(p.clientName)} can now log food to Mike. You can close this page.</p>
<p class="meta">To disconnect, remove Mike from your AI app’s connectors.</p>`;
  return documentShell({ title: "Connected to Mike", body });
}

/** Generic error page. The message is escaped, so it is safe to pass raw error text. */
export function renderErrorPage(p: { message: string }): string {
  const body = `${mikeMascotSvg()}
<h1>Something went wrong</h1>
<p class="lede">${escapeHtml(p.message)}</p>
<p class="meta">Go back to your agent and try again.</p>`;
  return documentShell({ title: "Mike: something went wrong", body });
}
