# Contributing to mike-mcp

Thanks for helping. This is the MCP connector that lets people log food through their own AI agent. Because it handles sign-in and personal food diaries, we keep changes small, tested and privacy-first.

## Getting set up

```bash
cd services/mike-mcp
npm install
npx wrangler dev
```

Then connect the [MCP Inspector](https://github.com/modelcontextprotocol/inspector) to `http://localhost:8787/mcp` to try the tools by hand.

## Running the tests

```bash
# from the repository root
npx vitest run --config services/mike-mcp/src/ui/vitest.config.ts
```

The UI modules are plain TypeScript and run under Node. Add tests next to the code you change (`*.test.ts`).

## Ground rules

- **Never commit secrets.** No tokens, client secrets, Supabase keys or `.dev.vars` files. Use `wrangler secret put` for real values.
- **Never log personal data.** Do not log emails, food diaries or OAuth tokens, even at debug level.
- **Keep the agent's photo out of Mike.** Mike receives food names and grams only.
- **Keep the consent screen honest.** Scope copy must match what the scope actually allows.
- **Escape everything you render.** Use `escapeHtml` for any value placed into HTML.
- **No new dependencies without a reason.** Say why in the pull request.

## Pull requests

1. Open an issue first for anything larger than a small fix.
2. Keep each pull request focused on one change.
3. Describe what changed and how you tested it.
4. Make sure the UI tests pass.
5. Do not include unrelated formatting changes.

## Reporting security problems

Please do not open a public issue. See [SECURITY.md](./SECURITY.md).

## Licence

By contributing you agree that your contribution is licensed under the [MIT licence](./LICENSE).
