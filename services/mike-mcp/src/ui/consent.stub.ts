/**
 * LOCAL STUB. The UI agent's real `consent.ts` replaces this file with the same exported interface.
 * Deliberately plain: enough HTML for tests and `wrangler dev` smoke runs, nothing designed.
 */
export interface ConsentParams {
  clientName: string;
  scopes: Array<"diary:read" | "diary:write">;
  csrf: string;
  state: string;
  providers: { apple: string; google: string };
  emailStartAction: string;
  emailVerifyAction: string;
  email?: string;
  step: "choose" | "code" | "approve";
  userEmail?: string;
  error?: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

export function renderConsentPage(p: ConsentParams): string {
  const hidden = `<input type="hidden" name="csrf" value="${esc(p.csrf)}"><input type="hidden" name="state" value="${esc(p.state)}">`;
  let body = "";
  if (p.step === "choose") {
    body = `<a href="${esc(p.providers.apple)}">Continue with Apple</a> <a href="${esc(p.providers.google)}">Continue with Google</a>
<form method="post" action="${esc(p.emailStartAction)}">${hidden}<input name="email" type="email" value="${esc(p.email ?? "")}"><button>Email me a code</button></form>`;
  } else if (p.step === "code") {
    body = `<form method="post" action="${esc(p.emailVerifyAction)}">${hidden}<input type="hidden" name="email" value="${esc(p.email ?? "")}"><input name="code" inputmode="numeric"><button>Verify</button></form>`;
  } else {
    body = `<p>Signed in as ${esc(p.userEmail ?? "")}</p><form method="post" action="/authorize">${hidden}<button name="decision" value="approve">Allow</button><button name="decision" value="deny">Cancel</button></form>`;
  }
  return `<!doctype html><meta charset="utf-8"><title>Connect ${esc(p.clientName)} to Mike</title><h1>${esc(p.clientName)} wants to use Mike</h1><p>${p.scopes.map(esc).join(", ")}</p>${p.error ? `<p role="alert">${esc(p.error)}</p>` : ""}${body}`;
}

export function renderDonePage(p: { clientName: string }): string {
  return `<!doctype html><meta charset="utf-8"><title>Connected</title><p>${esc(p.clientName)} is connected to Mike. You can close this tab.</p>`;
}

export function renderErrorPage(p: { message: string }): string {
  return `<!doctype html><meta charset="utf-8"><title>Something went wrong</title><p role="alert">${esc(p.message)}</p>`;
}
