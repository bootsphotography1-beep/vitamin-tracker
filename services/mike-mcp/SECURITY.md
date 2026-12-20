# Security policy

## Reporting a vulnerability

Please do not open a public GitHub issue for security problems.

Email **security@example.com** <!-- TODO: placeholder, replace with the real security address before publishing --> with:

- a description of the issue and its impact;
- steps to reproduce, or a proof of concept;
- the affected endpoint or file, if you know it.

Please give us a reasonable time to fix the issue before you disclose it publicly. We will acknowledge your report, keep you updated, and credit you in the fix if you want us to.

## Scope

In scope:

- the OAuth 2.1 flow (authorisation, PKCE, token issuing and revocation, dynamic client registration);
- the consent pages in `src/ui/`;
- the MCP tools and how they check scopes and user identity;
- anything that could let one person read or change another person's diary, shared workout summary or pending workout;
- the workout exchange endpoint (`/api/grants/:id/workout`) and its scope checks, encryption and revocation cleanup.

Out of scope:

- denial-of-service reports without a concrete, practical attack;
- issues in third-party MCP clients (Claude, ChatGPT, Cursor and others), which should go to their own vendors;
- missing security headers on pages that do not handle credentials.

## Handling secrets

Never include real tokens, client secrets, Supabase keys or user data in an issue, a pull request or a report. If you accidentally exposed one, tell us in the report so we can rotate it.
