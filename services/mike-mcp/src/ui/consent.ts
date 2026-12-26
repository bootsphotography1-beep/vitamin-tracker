import type { Scope } from "../env";
import { APPLE_MARK, connectionPair, documentShell, escapeHtml, GOOGLE_MARK, mikeMascotSvg, safeHref } from "./html";

/** Titles match the permission rows on the app's "Connect an agent" page. */
const SCOPE_COPY: Record<Scope, { title: string; sub: string }> = {
  "diary:write": { title: "Log food", sub: "Add meals to your diary and remove ones it added" },
  "diary:read": { title: "Read your diary", sub: "See the food you’ve logged and your targets" },
  "profile:read": { title: "Read your profile", sub: "Age, height, weight, goal and diet, for coaching" },
  "workout:read": { title: "Read your workouts", sub: "Only what you save to your account or share in Mike" },
  "workout:live": { title: "Read and edit your active workout", sub: "Changes appear immediately while workout saving is on" },
  "workout:write": { title: "Suggest workouts", sub: "You review each one before it is saved" },
};

export interface ConsentPageProps {
  clientName: string;
  scopes: Scope[];
  csrf: string;
  state: string;
  providers: { apple: string; google: string };
  /** Sign-in options to show. Omitted means all three. */
  methods?: Array<"apple" | "google" | "email">;
  /** Where Allow and Cancel post. Always explicit: this page is served from several addresses, /callback among them. */
  approveAction: string;
  /** Where the person goes next, e.g. "claude.ai". */
  returnTo: string;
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
      body = `${connectionPair()}
<h1>Check your email</h1>
<p class="lede">Enter the code we sent${sentTo}.</p>
${alert}<form class="stack" method="post" action="${escapeHtml(p.emailVerifyAction)}">
<input type="hidden" name="csrf" value="${csrf}">
<input type="hidden" name="state" value="${state}">
<input type="hidden" name="email" value="${escapeHtml(p.email ?? "")}">
<label class="label" for="code">Sign-in code</label>
<input id="code" class="field field-code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,10}" minlength="6" maxlength="10" required autofocus>
<button class="btn btn-primary" type="submit">Verify code</button>
</form>`;
      break;
    }
    case "approve": {
      const scopeItems = p.scopes
        .filter((s): s is Scope => s in SCOPE_COPY)
        .map((s) => {
          const text = `<span class="perm-text"><b>${SCOPE_COPY[s].title}</b><span>${SCOPE_COPY[s].sub}</span></span>`;
          return !s.startsWith("diary:")
            ? `<li><label class="perm">${text}<input class="switch" role="switch" form="grant" type="checkbox" name="scope" value="${s}"></label></li>`
            : `<li class="perm">${text}<span class="perm-on">Included</span></li>`;
        })
        .join("\n");
      const who = p.userEmail ? `<p class="lede">Signed in to Mike as ${escapeHtml(p.userEmail)}</p>\n` : "";
      body = `${connectionPair()}
<h1>Allow ${client}?</h1>
${who}${alert}<div class="card">
<ul class="perms">
${scopeItems}
</ul>
</div>
<form id="grant" class="row" method="post" action="${escapeHtml(p.approveAction)}">
<input type="hidden" name="csrf" value="${csrf}">
<input type="hidden" name="state" value="${state}">
<button class="btn btn-quiet" type="submit" name="decision" value="deny">Cancel</button>
<button class="btn btn-primary" type="submit" name="decision" value="approve">Allow</button>
</form>
<p class="meta">Next you go back to <b>${escapeHtml(p.returnTo)}</b>. You can disconnect at any time in the Mike app, under Connect an agent.</p>`;
      break;
    }
    case "choose":
    default: {
      const on = new Set(p.methods ?? ["apple", "google", "email"]);
      const emailOn = on.has("email");
      const buttons = [
        on.has("apple") ? `<a class="btn btn-primary" href="${safeHref(p.providers.apple)}">${APPLE_MARK}Continue with Apple</a>` : "",
        on.has("google") ? `<a class="btn btn-google" href="${safeHref(p.providers.google)}">${GOOGLE_MARK}Continue with Google</a>` : "",
      ].filter(Boolean);
      const providerButtons = buttons.length ? `<div class="stack">
${buttons.join("\n")}
</div>
` : "";
      body = `${connectionPair()}
<h1>Connect ${client} to&nbsp;Mike</h1>
<p class="lede">Sign in with the account you use in the Mike app.</p>
${alert}${providerButtons}${providerButtons && emailOn ? `<div class="divider">or</div>
` : ""}${emailOn ? `<form class="stack" method="post" action="${escapeHtml(p.emailStartAction)}">
<input type="hidden" name="csrf" value="${csrf}">
<input type="hidden" name="state" value="${state}">
<label class="label" for="email">Email</label>
<input id="email" class="field" name="email" type="email" inputmode="email" autocomplete="email" autocapitalize="none" spellcheck="false" placeholder="you@example.com" value="${escapeHtml(p.email ?? "")}" required>
<button class="btn btn-primary" type="submit">Continue with email</button>
</form>` : ""}`;
      break;
    }
  }

  return documentShell({ title: `Connect ${p.clientName} to Mike`, body });
}

/** Shown to someone who comes back to an approval that already went through. */
export function renderDonePage(): string {
  const body = `${connectionPair()}
<h1>You’re connected</h1>
<p class="lede">Your AI app can now use Mike. Go back to it to carry on. You can close this page.</p>
<p class="meta">You can disconnect at any time in the Mike app, under Connect an agent.</p>`;
  return documentShell({ title: "Connected to Mike", body });
}

/** Generic error page. The message is escaped, so it is safe to pass raw error text. */
export function renderErrorPage(p: { title?: string; message: string }): string {
  const title = p.title ?? "That didn’t work";
  const body = `${mikeMascotSvg()}
<h1>${escapeHtml(title)}</h1>
<p class="lede">${escapeHtml(p.message)}</p>
<a class="btn btn-quiet" href="/">See setup steps</a>`;
  return documentShell({ title: `Mike: ${title}`, body });
}
