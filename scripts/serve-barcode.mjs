#!/usr/bin/env node
/**
 * Run the headless barcode HTTP route locally.
 *
 *   USDA_API_KEY=<your-data-gov-key> node scripts/serve-barcode.mjs
 *   PORT=8787 node scripts/serve-barcode.mjs            # PORT defaults to 8787
 *
 * A no-key trial is possible with the PUBLIC, rate-limited USDA DEMO_KEY:
 *   USDA_API_KEY=DEMO_KEY node scripts/serve-barcode.mjs
 *
 * The key is read from the SERVER environment only. It is never logged, never
 * returned by the route, and never written into a client `VITE_*` variable.
 * The repo's own Vite is used solely to execute the TypeScript route module;
 * no dependency is added and no app UI is started.
 *
 * Endpoints:
 *   GET /health                         -> { ok, configured }  (no key value)
 *   GET /barcode?code=<digits>[&format=] -> { status, foods? }
 */
import { createServer as createHttpServer } from "node:http";
import { createServer as createViteServer } from "vite";

const PORT = Number.parseInt(process.env.PORT ?? "8787", 10);
const port = Number.isFinite(PORT) && PORT > 0 && PORT < 65536 ? PORT : 8787;
const host = process.env.BARCODE_HOST ?? "127.0.0.1";

const vite = await createViteServer({
  configFile: false,
  appType: "custom",
  server: { middlewareMode: true, hmr: false },
});

let handleBarcodeRequest;
try {
  ({ handleBarcodeRequest } = await vite.ssrLoadModule("/backend/food-data/barcode-http.ts"));
} catch (error) {
  // Log only a short reason. Never log the environment or the request.
  process.stderr.write(`could not load barcode route: ${error?.message ?? error}\n`);
  await vite.close();
  process.exit(1);
}

function toWebRequest(req) {
  const host = req.headers.host ?? "localhost";
  const url = `http://${host}${req.url ?? "/"}`;
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) for (const v of value) headers.append(name, v);
    else if (typeof value === "string") headers.set(name, value);
  }
  return new Request(url, { method: req.method ?? "GET", headers });
}

const server = createHttpServer(async (req, res) => {
  try {
    const webRequest = toWebRequest(req);
    const webResponse = await handleBarcodeRequest(webRequest, process.env);
    res.writeHead(webResponse.status, Object.fromEntries(webResponse.headers.entries()));
    res.end(Buffer.from(await webResponse.arrayBuffer()));
  } catch (error) {
    // Generic error only — never echo the key, the environment or a stack.
    res.writeHead(500, {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
    });
    res.end(JSON.stringify({ status: "unavailable", message: "internal server error" }));
    void error;
  }
});

server.listen(port, host, () => {
  const configured = Boolean(process.env.USDA_API_KEY?.trim());
  process.stdout.write(`barcode route listening on http://localhost:${port} (USDA key configured: ${configured})\n`);
});

function shutdown() {
  server.close(async () => {
    await vite.close();
    process.exit(0);
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
