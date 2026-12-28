import { handle } from "./handler.ts";

Deno.serve(request => handle(request, {
  secret: Deno.env.get("REVENUECAT_WEBHOOK_SECRET"),
  key: Deno.env.get("POSTHOG_PROJECT_TOKEN"),
  host: Deno.env.get("POSTHOG_INGEST_HOST"),
  products: (Deno.env.get("REVENUECAT_PRODUCT_IDS") ?? "").split(",").map(id => id.trim()).filter(Boolean),
}));
