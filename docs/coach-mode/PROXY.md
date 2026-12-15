# Coach Haiku proxy — contract for parent integration

Status: scaffold contract only. No API key, no real model service, no
deployment, and no endpoint URL live in this change. The client is disabled
by default. The parent owns endpoint/deployment wiring, the server-side
model adapter, UI draft preservation, and running the test suite.

Files in this change:

- `src/lib/coach/haiku.ts` — on-device typed client (fail closed).
- `services/coach/contract.ts` — independently validated, stateless server
  proxy contract with injectable model call, entitlement check, and rate
  limiter.
- `tests/coach-haiku.test.ts` — client, proxy validation, handler, and
  rate-limiter tests. No network, key, or real service is used.

## Privacy boundary (exhaustive)

The only personal data that may leave the device, and the only personal
data the proxy accepts, is a numeric nutrition snapshot plus a fixed
generic intent:

| Field | Type | Validation bound |
|---|---|---|
| `caloriesKcal`, `caloriesTargetKcal` | number | 0–10000 |
| `proteinG`, `carbsG`, `fatG` | number | 0–2000 |
| `proteinTargetG`, `carbsTargetG`, `fatTargetG` | number | 0–2000 |
| `bodyWeightKg` | number | 10–500 |
| `micros.fiberG` | number | 0–200 |
| `micros.vitaminCmg`, `micros.calciumMg`, `micros.potassiumMg`, `micros.vitaminDmcg`, `micros.folateMcg`, `micros.vitaminB12mcg` | number | 0–10000 (potassium 0–20000) |
| `micros.ironMg`, `micros.zincMg` | number | 0–500 |
| `micros.magnesiumMg` | number | 0–5000 |

Bounds are sanity caps for fail-closed validation only. They are not
targets, advice, or medical claims, and no code here emits analytics.

Never sent, in either direction of this contract: raw user input or
transcripts, unrestricted text, identifiers, audio, workouts, or
medication-related data or flags. The client payload has no field that can
carry them, and the proxy rejects any payload that tries. Error results
carry only a status, a code, and a generic message — never input values,
error bodies, or model error details.

## Freeform chat and Quick Log: fail closed by design

Freeform Coach chat messages and Quick Log lines cannot be represented
safely under the allowlist above (raw text is outside it, even truncated),
and this change adds no rules-based chat or parser substitute. Therefore:

- `CoachHaikuClient.sendFreeformMessage(draft)` always rejects with code
  `freeform-not-allowlisted`. The draft is discarded unread; it is never
  sent or logged.
- `CoachHaikuClient.submitQuickLogLine(line)` always rejects with code
  `quick-log-not-representable`. Nothing is sent and nothing is partially
  logged.
- Any proxy payload shaped like freeform text or Quick Log lines fails
  server validation (`400 invalid-payload`) before the model call.

The UI (parent-owned) keeps the user's draft on the device when these
codes surface, shows a retry/manual-entry path, and logs nothing partially.
Representing freeform input safely would need a new product decision
widening the SPEC §9 allowlist; it must not be smuggled into this schema.

## Client API (`src/lib/coach/haiku.ts`)

```ts
export const COACH_HAIKU_INTENTS = [
  "general-nutrition",
  "protein-focus",
  "meal-balance",
  "micros-focus",
] as const;
export type CoachHaikuIntent = (typeof COACH_HAIKU_INTENTS)[number];

export const COACH_HAIKU_MICRO_KEYS = [
  "fiberG", "vitaminCmg", "ironMg", "calciumMg", "potassiumMg",
  "magnesiumMg", "zincMg", "vitaminDmcg", "folateMcg", "vitaminB12mcg",
] as const;
export type CoachHaikuMicroKey = (typeof COACH_HAIKU_MICRO_KEYS)[number];

export interface CoachNutritionSnapshot {
  caloriesKcal?: number;
  caloriesTargetKcal?: number;
  proteinG?: number;
  carbsG?: number;
  fatG?: number;
  proteinTargetG?: number;
  carbsTargetG?: number;
  fatTargetG?: number;
  bodyWeightKg?: number;
  micros?: Partial<Record<CoachHaikuMicroKey, number>>;
}

export interface CoachHaikuRequest {
  version: 1;
  intent: CoachHaikuIntent;
  nutrition: CoachNutritionSnapshot;
}

export interface ValidatedCoachReply {
  version: 1;
  intent: CoachHaikuIntent;
  message: string;
}
export type CoachHaikuResponse = ValidatedCoachReply;

export type CoachHaikuErrorCode =
  | "disabled"
  | "invalid-request"
  | "freeform-not-allowlisted"
  | "quick-log-not-representable"
  | "invalid-response"
  | "entitlement-required"
  | "rate-limited"
  | "proxy-rejected"
  | "request-failed";

export class CoachHaikuError extends Error {
  readonly code: CoachHaikuErrorCode;
}
```

Functions and factory:

```ts
export function buildCoachHaikuRequest(
  intent: CoachHaikuIntent,
  nutrition: CoachNutritionSnapshot,
): CoachHaikuRequest;

export function validateCoachHaikuRequest(input: unknown): CoachHaikuRequest;
// Throws CoachHaikuError("invalid-request") on any allowlist violation.
// Unknown fields reject the whole request; nothing is stripped and sent.

export function validateCoachReply(
  input: unknown,
  expectedIntent: CoachHaikuIntent,
): ValidatedCoachReply;
// Throws CoachHaikuError("invalid-response") unless the reply has the exact
// shape, the expected intent, a bounded (<=600 chars) plain message, and
// passes the Coach copy bans from src/lib/coach/copy.ts.

export interface CoachHaikuClientOptions {
  enabled?: boolean;   // default false; must be explicitly true
  endpoint?: string;   // proxy URL supplied by the parent/deployment
  fetchFn?: CoachHaikuFetchFn;
  timeoutMs?: number;  // default 15000
}

export interface CoachHaikuClient {
  readonly enabled: boolean;
  requestGuidance(request: CoachHaikuRequest): Promise<ValidatedCoachReply>;
  sendFreeformMessage(draft: unknown): Promise<never>;
  submitQuickLogLine(line: unknown): Promise<never>;
}

export function createCoachHaikuClient(
  options?: CoachHaikuClientOptions,
): CoachHaikuClient;
```

Client behavior:

- Disabled by default. `enabled` is true only when `enabled === true`, a
  non-empty endpoint, a fetch function, and a positive finite timeout are
  all present. Otherwise requests reject with `disabled` and no network
  call is made.
- `requestGuidance` re-validates the request field-by-field, POSTs only the
  validated allowlisted JSON body to the proxy, and never reads or echoes
  error bodies. Status mapping: 401/403 → `entitlement-required`, 429 →
  `rate-limited`, other non-OK → `proxy-rejected`, transport failure →
  `request-failed`, unreadable/invalid reply → `invalid-response`.
- The client accepts no API key or model credential and sends no headers
  beyond `content-type: application/json`. Transport authentication and
  entitlement binding are deployment concerns (see below); the payload
  itself carries no identity.

Parent integration sketch (UI wiring is parent-owned):

```ts
const client = createCoachHaikuClient({
  enabled: true,
  endpoint: PROXY_URL_FROM_DEPLOYMENT_CONFIG,
});

const request = buildCoachHaikuRequest("protein-focus", snapshot);
const reply = await client.requestGuidance(request);
// reply.message is validated and safe to hand to the UI.

// Freeform / Quick Log today:
// await client.sendFreeformMessage(draft);
//   -> rejects "freeform-not-allowlisted"; keep `draft` in UI state.
// await client.submitQuickLogLine(line);
//   -> rejects "quick-log-not-representable"; keep `line`, log nothing.
```

## Server contract (`services/coach/contract.ts`)

```ts
export const COACH_PROXY_INTENTS = [
  "general-nutrition", "protein-focus", "meal-balance", "micros-focus",
] as const;
export type CoachProxyIntent = (typeof COACH_PROXY_INTENTS)[number];

export const COACH_PROXY_MICRO_KEYS = [ /* same fixed keys as client */ ] as const;
export type CoachProxyMicroKey = (typeof COACH_PROXY_MICRO_KEYS)[number];

export const COACH_PROXY_BANNED_WORDS = [ /* parity with copy.ts; tests assert */ ] as const;

export interface CoachProxyNutrition { /* same numeric fields as CoachNutritionSnapshot */ }
export interface CoachProxyRequest {
  version: 1;
  intent: CoachProxyIntent;
  nutrition: CoachProxyNutrition;
}
export interface CoachProxyReply {
  version: 1;
  intent: CoachProxyIntent;
  message: string;
}

export type HaikuCallFn = (request: CoachProxyRequest) => Promise<unknown>;

export interface CoachProxyRateLimiter {
  tryAcquire(): boolean;
}

export interface CoachProxyDeps {
  haikuCall: HaikuCallFn;
  checkEntitlement: () => boolean | Promise<boolean>;
  rateLimiter: CoachProxyRateLimiter;
}

export type CoachProxyErrorCode =
  | "invalid-payload"
  | "entitlement-required"
  | "rate-limited"
  | "invalid-model-response"
  | "model-failure"
  | "proxy-misconfigured";

export type CoachProxyResult =
  | { ok: true; status: 200; reply: CoachProxyReply }
  | { ok: false; status: 400 | 403 | 429 | 500 | 502;
      code: CoachProxyErrorCode; message: string };

export type CoachProxyRequestValidation =
  | { ok: true; request: CoachProxyRequest }
  | { ok: false; code: "invalid-payload" };

export function validateCoachProxyRequest(input: unknown): CoachProxyRequestValidation;
export function validateCoachProxyReply(
  input: unknown,
  expectedIntent: CoachProxyIntent,
): CoachProxyReply | null;

export function createFixedWindowRateLimiter(options: {
  limit: number;
  windowMs: number;
  now?: () => number;
}): CoachProxyRateLimiter;

export function handleCoachProxyRequest(
  input: unknown,
  deps: CoachProxyDeps,
): Promise<CoachProxyResult>;
```

Handler order (fail closed at every step): deps shape (`500
proxy-misconfigured`) → entitlement (`403 entitlement-required`; a throw
is also 403) → rate limit (`429 rate-limited`) → payload validation (`400
invalid-payload`) → injected Haiku call with only the validated request
(`502 model-failure` on throw) → model-output validation (`502
invalid-model-response`) → `200` with the validated reply. Rejected
requests never reach the model call.

Server constants deliberately duplicate the client allowlist rather than
importing it: the proxy must not trust client-side validation. The tests
assert parity of intents, micro keys, and banned words across
`haiku.ts`, `contract.ts`, and `copy.ts`.

## Deployment obligations (parent/server owner)

This change implements the contract only. Whoever mounts it must supply:

1. **A Haiku adapter** behind `HaikuCallFn`: server-only model credential
   from the deployment secret store (never in the app, bundle, or repo),
   a server-chosen Haiku model, a fixed system prompt carrying the SPEC
   §5.7 Coach copy bans (no medical claims, no dosing talk, no brand
   names), no write tools, and parsing of the model result into the
   `{ version, intent, message }` reply shape for validation. The adapter
   receives only the validated `CoachProxyRequest`.
2. **An entitlement check** behind `checkEntitlement`, bound by the
   deployment to its own authenticated session. The contract payload
   carries no identity and asks for none; if the deployment transport uses
   a credential, it stays in the transport layer, is verified server-side,
   and is never forwarded to the model or logged with payload content.
3. **A per-entitlement rate limiter** behind `tryAcquire`.
   `createFixedWindowRateLimiter` is an in-process reference limiter
   (counts only, stores no payloads, throws on invalid configuration, and
   fails closed if its clock goes backwards); multi-instance deployments
   should swap in a shared limiter with the same shape.
4. **No-content observability**: this module logs nothing. If the
   deployment logs, it may record event names and status codes only —
   never payloads, replies, or values.

## Failure handling summary

- Client disabled, invalid request, blocked freeform/Quick Log, network
  failure, HTTP failure, and invalid replies all fail closed with the
  codes above; drafts stay in parent-owned UI state; nothing is partially
  logged by this code.
- Proxy rejects unknown or out-of-range fields, missing entitlement, and
  over-limit requests before any model call, and rejects invalid model
  output before it can reach the client.
